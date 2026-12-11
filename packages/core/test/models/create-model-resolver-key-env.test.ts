/**
 * `keyEnv`: the environment a resolver reads provider and gateway keys from.
 *
 * A host that serves more than one principal builds one resolver per
 * principal over that principal's keys, and never writes them into the shared
 * `process.env`. So every key read must go through `keyEnv`: the direct
 * provider's, an env-detected gateway's, and a named gateway's. A read that
 * still went to `process.env` would send one principal's prompt under the
 * key the process happened to hold.
 *
 * The real `@ai-sdk/gateway` package serves the calls; `fetch` is stubbed to
 * record the bearer key each request carries and then refuse it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelResolver } from "../../src/models/createModelResolver";

const messages = [{ role: "user" as const, content: "hi" }];
let keysSeen: string[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  // The process holds a key of its own: a resolver given `keyEnv` must never send it.
  vi.stubEnv("AI_GATEWAY_API_KEY", "k-process");
  vi.stubEnv("OPENAI_API_KEY", "");
  keysSeen = [];
  globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
    keysSeen.push((new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
    return new Response(JSON.stringify({ error: { message: "refused by the test", type: "authentication_error" } }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
});

async function keyOf(run: () => Promise<unknown>): Promise<string | undefined> {
  const before = keysSeen.length;
  await run().catch(() => undefined);
  return keysSeen.slice(before)[0];
}

describe("createModelResolver keyEnv", () => {
  it("sends an env-detected gateway's key from keyEnv, not process.env", async () => {
    const resolver = createModelResolver({ keyEnv: { AI_GATEWAY_API_KEY: "k-alice" } });
    expect(await keyOf(() => resolver("anthropic/claude-sonnet-5-5").generate({ messages }))).toBe("k-alice");
  });

  it("sends a named gateway's key from keyEnv", async () => {
    const resolver = createModelResolver({ keyEnv: { AI_GATEWAY_API_KEY: "k-bob" } });
    expect(await keyOf(() => resolver("vercel:openai/gpt-6-luna").generate({ messages }))).toBe("k-bob");
  });

  it("finds no key where keyEnv holds none, whatever process.env holds", () => {
    const resolver = createModelResolver({ keyEnv: {} });
    expect(() => resolver("vercel:openai/gpt-6-luna")).toThrow(/AI_GATEWAY_API_KEY|key/i);
  });

  it("reads process.env when keyEnv is left out, as before", async () => {
    const resolver = createModelResolver();
    expect(await keyOf(() => resolver("anthropic/claude-sonnet-5-5").generate({ messages }))).toBe("k-process");
  });
});
