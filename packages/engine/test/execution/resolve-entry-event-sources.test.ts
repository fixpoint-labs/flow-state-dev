/**
 * Unit tests for the engine's `resolveEntry` — the single seam that resolves
 * which `ActionCore` a dispatch runs. Its security-critical contract: the webhook
 * binding is reachable ONLY for a genuine webhook dispatch (`source ===
 * "webhook"`, set internally by the webhook adapter). For every other source
 * the caller-controlled `metadata.webhook` is inert, so a caller cannot pivot
 * the public action endpoint into a webhook handler (FIX-439).
 *
 * And the rule runs the other way too: **no fallback, for any type.** An event
 * dispatch whose coordinate matches nothing resolves nothing — it never reads
 * `flow.actions`, whatever name it carries. The `task` / `internal` half of
 * that rule is pinned in `entry-admission.test.ts`.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import type { ActionCore } from "@flow-state-dev/core/types";
import { resolveEntry } from "../../src/execution/resolve-entry";

const webhookHandler = handler({
  name: "record-payment",
  inputSchema: z.object({ id: z.string().optional() }),
  execute: () => undefined
});

const namedActionBlock = handler({
  name: "run-block",
  inputSchema: z.object({ value: z.string() }),
  execute: () => undefined
});

function flowWithWebhook() {
  return defineFlow({
    kind: "billing",
    actions: { run: { block: namedActionBlock } },
    webhooks: {
      stripe: { on: { "invoice.paid": { block: webhookHandler, input: () => ({}) } } }
    }
  })({ id: "billing" });
}

const WEBHOOK_META = { webhook: { provider: "stripe", eventType: "invoice.paid" } };

describe("resolveEntry", () => {
  it("resolves the webhook binding for a genuine webhook dispatch", () => {
    const flow = flowWithWebhook();
    const resolved = resolveEntry<ActionCore>(flow, "record-payment", "webhook", WEBHOOK_META);
    expect(resolved).toBe(flow.webhooks!.stripe.on!["invoice.paid"]);
    expect(resolved?.block).toBe(webhookHandler);
  });

  it("resolves a named action for a normal http dispatch", () => {
    const flow = flowWithWebhook();
    expect(resolveEntry<ActionCore>(flow, "run", "http", undefined)).toBe(flow.actions.run);
  });

  // The security lock: an http request must never reach a webhook handler, even
  // when it forges `metadata.webhook`. It resolves the named action instead.
  it("does NOT pivot into a webhook handler when source is not 'webhook'", () => {
    const flow = flowWithWebhook();
    // Forged metadata + a bogus action name (the pivot attack): no resolution.
    expect(resolveEntry<ActionCore>(flow, "record-payment", "http", WEBHOOK_META)).toBeUndefined();
    expect(resolveEntry<ActionCore>(flow, "anything", "http", WEBHOOK_META)).toBeUndefined();
    // Forged metadata + a real action name: resolves the named action, never the binding.
    expect(resolveEntry<ActionCore>(flow, "run", "http", WEBHOOK_META)).toBe(flow.actions.run);
  });

  it("ignores forged webhook metadata for an undefined source", () => {
    const flow = flowWithWebhook();
    expect(resolveEntry<ActionCore>(flow, "record-payment", undefined, WEBHOOK_META)).toBeUndefined();
  });

  // No fallback: a webhook dispatch whose coordinate matches no binding resolves
  // nothing, even when its provenance name collides with a public action's key.
  it("never falls back to the named action when the binding does not exist", () => {
    const flow = flowWithWebhook();
    const unknownProvider = { webhook: { provider: "paypal", eventType: "invoice.paid" } };
    expect(resolveEntry<ActionCore>(flow, "run", "webhook", unknownProvider)).toBeUndefined();
    const unknownEvent = { webhook: { provider: "stripe", eventType: "charge.created" } };
    expect(resolveEntry<ActionCore>(flow, "run", "webhook", unknownEvent)).toBeUndefined();
  });

  it("resolves nothing when eventType is null", () => {
    const flow = flowWithWebhook();
    const nullEvent = { webhook: { provider: "stripe", eventType: null } };
    expect(resolveEntry<ActionCore>(flow, "run", "webhook", nullEvent)).toBeUndefined();
  });

  it("resolves nothing for a webhook dispatch with no webhook metadata", () => {
    const flow = flowWithWebhook();
    expect(resolveEntry<ActionCore>(flow, "run", "webhook", undefined)).toBeUndefined();
  });

  it("returns undefined when nothing matches", () => {
    const flow = flowWithWebhook();
    expect(resolveEntry<ActionCore>(flow, "missing", "http", undefined)).toBeUndefined();
  });

  it("tolerates a flow with no webhooks config, resolving nothing for a webhook dispatch", () => {
    const plain = defineFlow({
      kind: "plain",
      actions: { run: { block: namedActionBlock } }
    })({ id: "plain" });
    expect(resolveEntry<ActionCore>(plain, "run", "webhook", WEBHOOK_META)).toBeUndefined();
    expect(resolveEntry<ActionCore>(plain, "run", "http", WEBHOOK_META)).toBe(plain.actions.run);
  });
});

// ---------------------------------------------------------------------------
// Scheduled event branch (FIX-838) — same coordinate-resolution and
// source-gate model as the webhook branch, namespaced under
// `metadata.schedule`.
// ---------------------------------------------------------------------------

const scheduleHandler = handler({
  name: "send-digest",
  inputSchema: z.object({ value: z.string().optional() }),
  execute: () => undefined
});

function flowWithEvents() {
  return defineFlow({
    kind: "support",
    actions: { run: { block: namedActionBlock } },
    schedules: { static: { daily: { cron: "0 9 * * *", block: scheduleHandler } } }
  })({ id: "support" });
}

const SCHEDULE_META = { schedule: { scheduleId: "daily" } };

describe("resolveEntry — scheduled branch", () => {
  it("resolves the static schedule binding for a genuine scheduled dispatch", () => {
    const flow = flowWithEvents();
    const resolved = resolveEntry<ActionCore>(flow, "send-digest", "scheduled", SCHEDULE_META);
    expect(resolved).toBe(flow.schedules!.static!.daily);
    expect(resolved?.block).toBe(scheduleHandler);
  });

  // The security lock: a caller-addressed request must never reach a schedule
  // handler, even when it forges `metadata.schedule`.
  it("does NOT pivot into a schedule handler when source is not 'scheduled'", () => {
    const flow = flowWithEvents();
    expect(resolveEntry<ActionCore>(flow, "send-digest", "http", SCHEDULE_META)).toBeUndefined();
    expect(resolveEntry<ActionCore>(flow, "run", "http", SCHEDULE_META)).toBe(flow.actions.run);
  });

  it("never falls back when the schedule id does not match a static binding", () => {
    const flow = flowWithEvents();
    const unknownId = { schedule: { scheduleId: "hourly" } };
    expect(resolveEntry<ActionCore>(flow, "run", "scheduled", unknownId)).toBeUndefined();
  });

  it("resolves nothing for a scheduled dispatch with no schedule metadata (dynamic path)", () => {
    const flow = flowWithEvents();
    // A dynamic schedule has no static coordinate; the carried core handles it
    // upstream, and coordinate resolution here correctly finds nothing — it
    // must not read `flow.actions` under a scheduled source.
    expect(resolveEntry<ActionCore>(flow, "run", "scheduled", undefined)).toBeUndefined();
  });
});
