/**
 * Which provider failures move a call to the next account. Each error is built
 * as the AI SDK builds it from the provider's own HTTP answer.
 */
import { APICallError, RetryError } from "ai";
import { describe, expect, it } from "vitest";
import { moveOnFor } from "../../src/models/move-on";

function answered(statusCode: number, error: Record<string, unknown> = {}): APICallError {
  return new APICallError({
    message: String(error.message ?? "failed"),
    url: "https://provider.example",
    requestBodyValues: {},
    statusCode,
    responseBody: JSON.stringify({ error }),
  });
}

describe("moveOnFor", () => {
  // No provider says "out of budget" the same way. Missing one leaves a person stuck on a dead account.
  it.each([
    ["Vercel, OpenRouter and Anthropic", answered(402)],
    ["Anthropic's spend cap", answered(429, { type: "rate_limit_error", details: { error_code: "enforced_spend_limit_reached" } })],
    ["Anthropic, a limit you set", answered(400, { type: "invalid_request_error", message: "You have reached your specified API usage limits. You will regain access on 2027-01-01." })],
    ["Anthropic, a workspace limit", answered(400, { message: "You have reached your specified workspace API usage limits." })],
    ["Anthropic, no credit", answered(400, { message: "Your credit balance is too low to access the Anthropic API." })],
    ["OpenAI, no credit", answered(429, { code: "credit_balance_exhausted", type: "insufficient_quota" })],
    ["OpenAI, its own limit", answered(429, { code: "organization_usage_limit_exceeded" })],
    ["OpenAI, a project limit", answered(429, { code: "project_spend_limit_exceeded" })],
    ["OpenRouter, a key's limit", answered(403, { metadata: { limit_source: "openrouter_key_limit" } })],
    ["OpenRouter, a workspace budget", answered(403, { metadata: { limit_source: "openrouter_workspace_budget" } })],
  ])("reads a spent account: %s", (_name, error) => {
    expect(moveOnFor(error)).toMatchObject({ kind: "account", reason: expect.stringContaining("out of budget") });
  });

  // Another account must not answer what one refused.
  it.each([
    ["a bad request", answered(400, { message: "messages: field required" })],
    ["a policy block", answered(403, { metadata: { reasons: ["violence"] } })],
    ["no permission", answered(403, { code: "permission_denied" })],
    ["an address that isn't allowed", answered(401, { code: "ip_not_authorized" })],
    ["an address that isn't allowed, named in the type", answered(401, { type: "ip_not_authorized", code: null })],
    ["data that must stay in its region", answered(401, { message: "Attempted to access resource from outside project geography EU", type: null, code: null, param: null })],
    ["a request too large", answered(413)],
    ["a cancel", Object.assign(new Error("stopped"), { name: "AbortError" })],
    ["an error nobody knows", new Error("boom")],
  ])("stops at %s", (_name, error) => {
    expect(moveOnFor(error)).toBeUndefined();
  });

  it("tells a bad key, a missing model and a busy one apart", () => {
    expect(moveOnFor(answered(401, { code: "invalid_api_key" }))).toEqual({ kind: "account", reason: "key rejected (401)" });
    // Anthropic, OpenRouter, and an answer with no error body.
    expect(moveOnFor(answered(401, { type: "authentication_error", message: "invalid x-api-key" }))).toMatchObject({ kind: "account" });
    expect(moveOnFor(answered(401, { code: 401, message: "User not found." }))).toMatchObject({ kind: "account" });
    expect(moveOnFor(answered(401))).toMatchObject({ kind: "account" });
    expect(moveOnFor(answered(404))).toEqual({ kind: "model", reason: "model not found (404)" });
    expect(moveOnFor(answered(400, { message: "anthropic/x is not a valid model ID" }))).toMatchObject({ kind: "model" });
    expect(moveOnFor(answered(429, { type: "rate_limit_error" }))).toEqual({ kind: "busy", reason: "rate limited (429)" });
    expect(moveOnFor(answered(403, { metadata: { limit_source: "openrouter_guardrail_rate_limit" } }))).toBeUndefined();
    expect(moveOnFor(answered(503))).toEqual({ kind: "busy", reason: "unavailable (503)" });
    expect(moveOnFor(new TypeError("fetch failed"))).toEqual({ kind: "busy", reason: "could not connect" });
    expect(moveOnFor(new DOMException("First chunk timeout of 240000ms exceeded", "TimeoutError"))).toEqual({ kind: "account", reason: "no reply" });
  });

  it("reads through the SDK's and the adapter's wrappers", () => {
    const retried = new RetryError({ message: "gave up", reason: "maxRetriesExceeded", errors: [answered(429, { code: "credit_balance_exhausted" })] });
    const streamed = Object.assign(new Error("Model provider error", { cause: retried }), { name: "ModelStreamError" });
    expect(moveOnFor(streamed)).toMatchObject({ kind: "account" });
  });

  it("never repeats the provider's own words, which can quote a key", () => {
    expect(JSON.stringify(moveOnFor(answered(401, { code: "invalid_api_key", message: "Incorrect API key provided: sk-secret" })))).not.toContain("sk-secret");
  });
});
