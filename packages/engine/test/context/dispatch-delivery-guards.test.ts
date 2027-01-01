/**
 * The guards on a delivery into an EXISTING session (the `id` policy), on the
 * shipped runtime path.
 *
 * Nothing here is injected. The sender's action runs through `runAction` under
 * the runtime's own config, the seam dispatches through the host `createFlowState`
 * wires, and the recipient's concurrency key is held by a real request posted
 * through the runtime's router — the same arbiter the seam's host shares.
 *
 * Three promises, each asserted on the promise rather than on a field:
 *
 * - **Acceptance means durable.** The moment the dispatcher returns, the
 *   delivery's request record exists and carries the recipient lineage the seam
 *   approved. Asserting "eventually persisted" would pass on a path that
 *   returns the id first and writes second — which is the defect.
 * - **A replaced recipient never runs the delivery.** The recipient deleted and
 *   recreated under the same id between acceptance and the run gets a new
 *   lineage; the run drops the delivery, deletes its row, and leaves the
 *   replacement's history untouched.
 * - **An external queue refuses the delivery by name**, before anything is
 *   enqueued, while a derived child is unaffected.
 */
import { describe, expect, it } from "vitest";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores, runAction } from "../../src";
import type { FlowStateRuntime } from "../../src/flowstate/types";
import type { FlowRunner } from "../../src/transports/runner";
import { dispatchTypeOf } from "../../src/execution/transport-sources";
import { hasUnreadableDispatchStamp, readDispatchStamp } from "../../src/execution/dispatch-metadata";

const USER_ID = "u_guard";

type Observed = { runs: { sessionId: string; input: unknown }[] };

/** A flow whose `hold` action parks on a promise the test releases. */
function guardedFlow(kind: string, observed: Observed) {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const work = handler({
    name: "work",
    inputSchema: z.object({ note: z.string() }),
    outputSchema: z.object({}),
    execute: async (input, ctx) => {
      observed.runs.push({ sessionId: ctx.session.identity.id, input });
      return {};
    }
  });

  const hold = handler({
    name: "hold",
    inputSchema: z.object({}).passthrough(),
    outputSchema: z.object({}),
    execute: async () => {
      await held;
      return {};
    }
  });

  const deliver = dispatcher({
    name: "deliver-work",
    type: "internal",
    action: "work",
    inputSchema: z.object({ to: z.string(), note: z.string() }),
    session: { id: (input) => input.to },
    payload: (input) => ({ note: input.note })
  });

  const spawn = dispatcher({
    name: "spawn-work",
    type: "internal",
    action: "work",
    inputSchema: z.object({ key: z.string(), note: z.string() }),
    session: { key: (input) => input.key },
    payload: (input) => ({ note: input.note })
  });

  const flow = defineFlow({
    kind,
    actions: {
      hold,
      deliver: { block: deliver },
      spawn: { block: spawn }
    },
    internal: { actions: { work: { block: work } } },
    // Session-keyed queue: a delivery into a session waits behind whatever
    // request holds that session's key.
    request: { concurrency: { policy: "queue", key: "session" } }
  })({ id: kind });

  return { flow, release: () => release() };
}

async function until(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 5));
}

async function boot(kind: string, options: { runner?: FlowRunner } = {}) {
  const observed: Observed = { runs: [] };
  const { flow, release } = guardedFlow(kind, observed);
  const state = createFlowState({
    flows: [flow],
    stores: { default: { primary: inMemoryStores() } },
    ...(options.runner !== undefined ? { runner: options.runner } : {})
  });
  const runtime = await state.getRuntime();
  const router = await state.getRouter();
  return { observed, flow, release, runtime, router, state };
}

function run(
  runtime: FlowStateRuntime,
  flow: FlowInstance,
  actionName: string,
  input: unknown,
  sessionId = "s_sender"
) {
  return runAction({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName,
    input,
    userId: USER_ID,
    sessionId,
    stores: runtime.stores,
    runtimeConfig: { ...runtime.runtimeConfig }
  });
}

async function seedSession(
  runtime: FlowStateRuntime,
  id: string,
  flowKind: string,
  lineageId: string
): Promise<void> {
  const ts = Date.now();
  await runtime.stores.session.set(
    id,
    {
      id,
      state: {},
      version: 0,
      createdAt: ts,
      updatedAt: ts,
      flowKind,
      userId: USER_ID,
      // The recipient sits in the same organization as the sending request, so
      // these tests exercise the delivery guards they are about rather than
      // stopping at the org boundary (which `org-boundary-routes.test.ts` covers).
      orgId: DEFAULT_ORG_ID,
      lineageId,
      journal: []
    },
    "any"
  );
}

async function drain(stream: ReadableStream<Uint8Array> | null): Promise<void> {
  if (stream === null) return;
  const reader = stream.getReader();
  while (true) {
    const { done } = await reader.read();
    if (done) break;
  }
}

/** Post the `hold` action through the router so its session key is held in the shared arbiter. */
function holdThroughRouter(
  router: Awaited<ReturnType<typeof boot>>["router"],
  kind: string,
  sessionId: string
): Promise<void> {
  return router
    .POST(
      new Request(`http://localhost/api/flows/${kind}/actions/hold`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ userId: USER_ID, sessionId, input: {} })
      }),
      { params: { path: [kind, "actions", "hold"] } }
    )
    .then((res) => drain(res.body));
}

type Handle = { sessionId: string; requestId: string; adopted: boolean };

describe("a delivery into an existing session", () => {
  it("has a durable record carrying the approved recipient lineage the moment acceptance resolves", async () => {
    const { observed, flow, release, runtime, router, state } = await boot("guard-accept");
    try {
      await seedSession(runtime, "s_r", "guard-accept", "lin_original");
      const holding = holdThroughRouter(router, "guard-accept", "s_r");
      await settle();

      const sent = await run(runtime, flow, "deliver", { to: "s_r", note: "for s_r" });
      expect(sent.error).toBeUndefined();
      const handle = sent.output as Handle;
      expect(handle.sessionId).toBe("s_r");

      // Read at the instant the sender's request completed — the delivery is
      // still queued behind `hold`, so nothing but acceptance can have written it.
      const record = await runtime.stores.request.get(handle.requestId);
      expect(record).toBeDefined();
      expect(readDispatchStamp(record?.source, record?.metadata)).toMatchObject({
        type: "internal",
        action: "work",
        from: { block: "deliver-work", sessionId: "s_sender" },
        recipientLineageId: "lin_original"
      });
      expect(observed.runs).toEqual([]);

      release();
      await holding;
      await until(() => observed.runs.length === 1, "the delivery to run");
      expect(observed.runs[0]).toEqual({ sessionId: "s_r", input: { note: "for s_r" } });

      // A delivery never becomes the recipient's auto-resume target.
      const recipient = await runtime.stores.session.get("s_r");
      expect(recipient?.latestRequestId).not.toBe(handle.requestId);
    } finally {
      release();
      await state.dispose();
    }
  });

  it("is dropped when the recipient was replaced between acceptance and the run, leaving no row and no handler run", async () => {
    const { observed, flow, release, runtime, router, state } = await boot("guard-drop");
    try {
      await seedSession(runtime, "s_r", "guard-drop", "lin_original");
      const holding = holdThroughRouter(router, "guard-drop", "s_r");
      await settle();

      const sent = await run(runtime, flow, "deliver", { to: "s_r", note: "for the old session" });
      expect(sent.error).toBeUndefined();
      const handle = sent.output as Handle;

      // Delete and recreate the recipient under the same id while the delivery
      // is still queued. The replacement gets a NEW lineage.
      await runtime.stores.session.delete("s_r");
      await seedSession(runtime, "s_r", "guard-drop", "lin_replacement");

      release();
      await holding;
      await settle();

      // THE PROMISE: the handler did not run against the replacement…
      expect(observed.runs).toEqual([]);
      // …and the acceptance-time writes are reconciled, so the replacement
      // exposes no request row for the dropped delivery.
      expect(await runtime.stores.request.get(handle.requestId)).toBeUndefined();
    } finally {
      release();
      await state.dispose();
    }
  });

  it("is dropped, not run, when its stamp is in an earlier release's shape", async () => {
    const { observed, flow, runtime, state } = await boot("guard-old-stamp");
    try {
      await seedSession(runtime, "s_r", "guard-old-stamp", "lin_original");
      // A delivery queued by an earlier release: its entry stored as `target`
      // and its sender named with no lineage, so its recipient guard is unreadable.
      const run = runAction({
        orgId: DEFAULT_ORG_ID,
        flow,
        actionName: "work" as never,
        input: { note: "queued before the upgrade" },
        userId: USER_ID,
        sessionId: "s_r",
        requestId: "req_old_stamp",
        source: "internal",
        metadata: {
          dispatch: { type: "internal", target: "work", from: { block: "deliver-work", sessionId: "s_sender" }, recipientLineageId: "lin_original" }
        },
        stores: runtime.stores,
        runtimeConfig: { ...runtime.runtimeConfig }
      });

      await expect(run).rejects.toThrow(/^unreadable_dispatch_stamp: /);
      expect(observed.runs).toEqual([]);
      expect(await runtime.stores.request.get("req_old_stamp")).toBeUndefined();
    } finally {
      await state.dispose();
    }
  });

  it("is refused by name under an external runner, while a derived child is not", async () => {
    const enqueued: unknown[] = [];
    // A runner with no `dispatchLocal` is external by the host's own test:
    // it cannot accept a live signal or emitter, so its work runs elsewhere.
    const external: FlowRunner = {
      dispatch: async (envelope) => {
        enqueued.push(envelope);
        return {
          requestId: envelope.requestId ?? "req_external",
          finished: Promise.resolve({ status: "completed" } as never)
        } as never;
      },
      close: async () => {}
    };
    const { observed, flow, runtime, state } = await boot("guard-external", { runner: external });
    try {
      await seedSession(runtime, "s_r", "guard-external", "lin_original");

      const sent = await run(runtime, flow, "deliver", { to: "s_r", note: "hi" });
      expect(sent.error?.message).toMatch(/external-flow-runner/);
      // The retired value is gone, not kept beside the new one.
      expect(sent.error?.message).not.toMatch(/external-dispatcher/);
      expect(enqueued).toEqual([]);
      expect(observed.runs).toEqual([]);

      // A derived child is the queue's to run: it goes through.
      const spawned = await run(runtime, flow, "spawn", { key: "doc-1", note: "hi" });
      expect(spawned.error).toBeUndefined();
      expect(enqueued).toHaveLength(1);
    } finally {
      await state.dispose();
    }
  });
});

describe("the stamp is trusted only under a seam-stamped source", () => {
  it("reads nothing off a forged metadata.dispatch on a caller-addressed request", () => {
    const forged = {
      dispatch: {
        type: "internal",
        action: "work",
        from: { block: "x", sessionId: "s", lineageId: "lin_sender" },
        recipientLineageId: "lin_victim"
      }
    };
    expect(readDispatchStamp("http", forged)).toBeUndefined();
    expect(readDispatchStamp("internal", forged)?.recipientLineageId).toBe("lin_victim");
  });

  it("reads a stamp in an earlier release's shape as none, so it is not a dispatched request", () => {
    const action = { type: "internal", action: "work", from: { block: "x", sessionId: "s", lineageId: "lin_s" } };
    expect(readDispatchStamp("internal", { dispatch: action })).toMatchObject({ action: "work" });
    // The entry stored as `target`, before it was renamed `action`.
    const target = { type: "internal", target: "work", from: { block: "x", sessionId: "s", lineageId: "lin_s" } };
    expect(readDispatchStamp("internal", { dispatch: target })).toBeUndefined();
    // A sender stamped with no incarnation.
    const noLineage = { type: "internal", action: "work", from: { block: "x", sessionId: "s" } };
    expect(readDispatchStamp("internal", { dispatch: noLineage })).toBeUndefined();
  });

  it("still reads a stamp stored before the sending request was recorded, and refuses a malformed one", () => {
    // Every dispatched request already in a store lacks `from.requestId`. Were
    // absence unreadable, an upgrade would refuse all of them by name.
    const from = { block: "x", sessionId: "s", lineageId: "lin_s" };
    const stamp = { type: "internal", action: "work", from };
    expect(readDispatchStamp("internal", { dispatch: stamp })?.from).toEqual(from);
    expect(hasUnreadableDispatchStamp("internal", { dispatch: stamp })).toBe(false);
    const malformed = { ...stamp, from: { ...from, requestId: 7 } };
    expect(readDispatchStamp("internal", { dispatch: malformed })).toBeUndefined();
  });

  it("types a dispatch by the door it came through, and a caller-facing door as public", () => {
    expect(dispatchTypeOf("task")).toBe("task");
    expect(dispatchTypeOf("internal")).toBe("internal");
    expect(dispatchTypeOf("webhook")).toBe("webhook");
    expect(dispatchTypeOf("scheduled")).toBe("schedule");
    // Every caller-facing transport — including one the framework has never
    // heard of — delivers `public`; nothing in a body can pick another type.
    expect(dispatchTypeOf("http")).toBe("public");
    expect(dispatchTypeOf("some-third-party-transport")).toBe("public");
    expect(dispatchTypeOf(undefined)).toBe("public");
  });
});

describe("a failed enqueue-time materialization gives a `reject` key back", () => {
  it("does not hold the entry's key after the record write failed", async () => {
    // Under `reject` the arbiter claims the key synchronously, before the
    // dispatched request's record and registry entry are written; a failure in
    // those writes used to skip the wrapper that releases it, so every later
    // dispatch on that key was refused until the process restarted.
    const runs: unknown[] = [];
    const work = handler({
      name: "work",
      inputSchema: z.object({ note: z.string() }),
      outputSchema: z.object({}),
      execute: async (input) => {
        runs.push(input);
        return {};
      }
    });
    const spawn = dispatcher({
      name: "spawn-work",
      type: "internal",
      action: "work",
      inputSchema: z.object({ key: z.string(), note: z.string() }),
      session: { key: (input) => input.key },
      payload: (input) => ({ note: input.note })
    });
    const kind = "guard-reject-lease";
    const flow = defineFlow({
      kind,
      actions: { spawn: { block: spawn } },
      internal: {
        actions: { work: { block: work, concurrency: { policy: "reject", key: "user" } } }
      }
    })({ id: kind });
    const state = createFlowState({
      flows: [flow],
      stores: { default: { primary: inMemoryStores() } }
    });
    const runtime = await state.getRuntime();
    try {
      // Fail the DISPATCHED record's write exactly once. The sender's own
      // record is written through the same store and must go through.
      const requestStore = runtime.stores.request;
      const realSet = requestStore.set.bind(requestStore);
      let failed = false;
      requestStore.set = (async (id, record, expected) => {
        if (!failed && (record as { source?: string }).source === "internal") {
          failed = true;
          throw new Error("request store unavailable");
        }
        return realSet(id, record, expected);
      }) as typeof requestStore.set;

      const send = (key: string, note: string) =>
        runAction({
    orgId: DEFAULT_ORG_ID,
          flow,
          actionName: "spawn",
          input: { key, note },
          userId: USER_ID,
          sessionId: "s_sender",
          stores: runtime.stores,
          runtimeConfig: { ...runtime.runtimeConfig }
        });

      const first = await send("k1", "first");
      expect(first.error).toBeDefined();
      expect(failed).toBe(true);
      expect(runs).toHaveLength(0);

      // Same user key. Before the fix this was refused as held by "first".
      const second = await send("k2", "second");
      expect(second.error).toBeUndefined();
      await until(() => runs.length === 1, "the second dispatch to run");
      expect(runs[0]).toEqual({ note: "second" });
    } finally {
      await state.dispose();
    }
  });
});
