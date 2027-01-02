/**
 * FIX-140: Suspension and resume integration tests.
 *
 * Verifies the ctx.suspend() → suspended status → resume endpoint → flow
 * completion lifecycle for durable actions.
 */
import { defineFlow, handler, sequencer } from "@flow-state-dev/core";
import { collapseToCanonicalLog } from "@flow-state-dev/core/items";
import { buildReplayLog, parseBlockInstanceId } from "@flow-state-dev/core/internal";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { RuntimeItem } from "@flow-state-dev/core/internal";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import { continueRequest, createFlowRegistry, runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import { createCheckpointDurabilityProvider } from "../src/durability/checkpoint-durability-provider";
import type { DurabilityProvider } from "../src/durability/types";
import type { StoreRegistry } from "../src/stores/types";
import type { FlowInstance, SuspensionRecord } from "@flow-state-dev/core/types";
import type { ResumeContext } from "@flow-state-dev/core/types";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";

function createDurableStores() {
  const stores = createInMemoryStores();
  const provider = createCheckpointDurabilityProvider({
    checkpoints: stores.checkpoints,
    suspensions: stores.suspensions,
    leases: stores.leases
  });
  return { stores, provider };
}

describe("ctx.suspend() — initial suspension", () => {
  it("sets request status to suspended and creates a SuspensionRecord", async () => {
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.object({ amount: z.number() }),
      outputSchema: z.unknown(),
      execute: async (input, ctx) => {
        const decision = await ctx.suspend!({
          reason: "user_approval",
          message: `Approve transfer of $${input.amount}?`,
          data: { amount: input.amount }
        });
        return decision;
      }
    });

    const flow = defineFlow({
      kind: "suspend-test",
      actions: {
        transfer: {
          block: sequencer({ name: "transferSeq", durable: true })
            .step(approvalStep),
          inputSchema: z.object({ amount: z.number() })
        }
      }
    })();

    const { stores, provider } = createDurableStores();

    const result = await runAction({
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "transfer",
      input: { amount: 1000 },
      userId: "u1",
      sessionId: "s1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });

    expect(result.output).toBeUndefined();
    expect(result.error).toBeUndefined();

    const request = await stores.request.get(result.requestId!);
    expect(request?.status).toBe("suspended");

    const suspensions = await provider.listSuspended({ status: "pending" });
    expect(suspensions.length).toBe(1);
    expect(suspensions[0].reason).toBe("user_approval");
    expect(suspensions[0].requestId).toBe(result.requestId);

    const suspItem = result.items.find((i) => i.type === "suspension");
    expect(suspItem).toBeDefined();
  });

  it("emits a SuspensionItem in the response items", async () => {
    const step = handler({
      name: "waitForInput",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        return ctx.suspend!({
          reason: "user_input",
          message: "Please provide feedback",
          resumeSchema: { type: "object", properties: { feedback: { type: "string" } } }
        });
      }
    });

    const flow = defineFlow({
      kind: "suspend-item-test",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(step),
          inputSchema: z.any()
        }
      }
    })();

    const { stores, provider } = createDurableStores();

    const result = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });

    const suspItem = result.items.find((i) => i.type === "suspension") as any;
    expect(suspItem).toBeDefined();
    expect(suspItem.reason).toBe("user_input");
    expect(suspItem.message).toBe("Please provide feedback");
    expect(suspItem.resumeSchema).toBeDefined();
  });

  it("keeps a suspension's short title apart from its body, on the item and the record", async () => {
    const step = handler({
      name: "titledSuspension",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_input", title: "Deploy failed", message: "It failed twice.\n\n- Retry it?" })
    });
    const flow = defineFlow({
      kind: "suspend-title-test",
      actions: { ask: { block: sequencer({ name: "titledSeq", durable: true }).step(step), inputSchema: z.any() } }
    })();
    const { stores, provider } = createDurableStores();

    const result = await runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "ask", input: {}, userId: "u1", stores, runtimeConfig: { durabilityProvider: provider } });

    const suspItem = result.items.find((i) => i.type === "suspension") as any;
    expect(suspItem).toMatchObject({ title: "Deploy failed", message: "It failed twice.\n\n- Retry it?" });
    const [record] = await provider.listSuspended({ status: "pending" });
    expect(record).toMatchObject({ title: "Deploy failed", message: "It failed twice.\n\n- Retry it?" });
  });

  it("records the nested suspending block's identity so the ReplayLog can recover it (FIX-811)", async () => {
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });

    const flow = defineFlow({
      kind: "nested-suspend-identity",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(approvalStep),
          inputSchema: z.any()
        }
      }
    })();

    const { stores, provider } = createDurableStores();

    const result = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });

    // The suspending block is nested below the root sequencer, so the outer ctx
    // has no identity — the leaf id must come from the error stamp. It lands on
    // the suspension *item* (the ReplayLog's source), not the record, whose
    // `blockInstanceId` is the sequencer checkpoint key.
    const [suspension] = await provider.listSuspended({ status: "pending" });
    const suspItem = result.items.find((i) => i.type === "suspension") as any;
    const parsed = parseBlockInstanceId(suspItem.blockInstanceId);
    expect(parsed).toBeDefined();
    expect(parsed!.requestId).toBe(result.requestId);

    // The ReplayLog (built from the item log alone) recovers the pending
    // suspension keyed by the suspending block's logical path.
    const replayLog = buildReplayLog(result.items as RuntimeItem[]);
    const pending = replayLog.pendingSuspension();
    expect(pending).toBeDefined();
    expect(pending!.suspensionId).toBe(suspension.suspensionId);
    expect(pending!.blockLogicalId).toBe(`${parsed!.requestId}:${parsed!.path}`);
  });
});

describe("resume after suspension", () => {
  it("resumes and completes the flow when approved", async () => {
    let suspendCallCount = 0;

    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.object({ amount: z.number() }),
      outputSchema: z.unknown(),
      execute: async (input, ctx) => {
        suspendCallCount++;
        const decision = await ctx.suspend!({
          reason: "user_approval",
          message: `Approve $${input.amount}?`
        });
        return { approved: true, decision };
      }
    });

    const confirmStep = handler({
      name: "confirmStep",
      inputSchema: z.any(),
      outputSchema: z.string(),
      execute: async (input) => {
        return `Transfer confirmed: ${JSON.stringify(input)}`;
      }
    });

    const flow = defineFlow({
      kind: "resume-test",
      actions: {
        transfer: {
          block: sequencer({ name: "transferSeq", durable: true })
            .step(approvalStep)
            .step(confirmStep),
          inputSchema: z.object({ amount: z.number() })
        }
      }
    })();

    const { stores, provider } = createDurableStores();

    // Phase 1: initial run → suspends
    const initial = await runAction({
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "transfer",
      input: { amount: 500 },
      userId: "u1",
      sessionId: "s1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });

    expect(initial.output).toBeUndefined();
    const suspensions = await provider.listSuspended({ status: "pending" });
    expect(suspensions.length).toBe(1);
    const suspension = suspensions[0];

    // Update suspension to approved
    await provider.suspend({
      ...suspension,
      status: "approved",
      resolvedAt: Date.now(),
      resumeData: { note: "looks good" }
    });

    const resumeContext: ResumeContext = {
      suspensionId: suspension.suspensionId,
      action: "approve",
      data: { note: "looks good" }
    };

    // Phase 2: continue the same request with the resolution → completes
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({
      requestId: initial.requestId!,
      stores,
      flowRegistry: registry,
      resumeContext,
      runtimeConfig: { durabilityProvider: provider }
    });
    const resumed = await finished;

    expect(resumed.error).toBeUndefined();
    expect(resumed.output).toContain("Transfer confirmed");

    const resumedRequest = await stores.request.get(initial.requestId!);
    expect(resumedRequest?.status).toBe("completed");
  });

  it("throws SuspensionRejectedError when action is reject", async () => {
    const step = handler({
      name: "waitStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        return ctx.suspend!({
          reason: "user_approval",
          message: "Approve?"
        });
      }
    });

    const flow = defineFlow({
      kind: "reject-test",
      actions: {
        ask: {
          block: sequencer({ name: "rejectSeq", durable: true }).step(step),
          inputSchema: z.any()
        }
      }
    })();

    const { stores, provider } = createDurableStores();

    // Phase 1: suspend
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });

    const suspensions = await provider.listSuspended({ status: "pending" });
    const suspension = suspensions[0];

    await provider.suspend({
      ...suspension,
      status: "rejected",
      resolvedAt: Date.now()
    });

    // Phase 2: continue the same request with the rejection
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({
      requestId: initial.requestId!,
      stores,
      flowRegistry: registry,
      resumeContext: {
        suspensionId: suspension.suspensionId,
        action: "reject" as const
      },
      runtimeConfig: { durabilityProvider: provider }
    });
    const resumed = await finished;

    expect(resumed.error).toBeDefined();
    expect(resumed.error!.message).toContain("rejected");
  });
});

describe("suspension without durability provider", () => {
  it("fails with a clear error instead of creating an irrecoverable suspended state", async () => {
    const step = handler({
      name: "suspendStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        return ctx.suspend!({
          reason: "user_input",
          message: "Provide input"
        });
      }
    });

    const flow = defineFlow({
      kind: "no-provider-test",
      actions: {
        ask: {
          block: sequencer({ name: "seq", durable: true }).step(step),
          inputSchema: z.any()
        }
      }
    })();

    const stores = createInMemoryStores();

    const result = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: {}
    });

    const request = await stores.request.get(result.requestId!);
    expect(request?.status).toBe("failed");
  });
});

describe("same-request continuation (FIX-811)", () => {
  /** Register a flow under its kind so `continueRequest` can resolve it. */
  function registryFor(flow: FlowInstance) {
    const registry = createFlowRegistry();
    registry.register(flow as never);
    return registry;
  }

  /**
   * Resolve a pending suspension via the same-request continuation path:
   * mark the suspension resolved, then re-enter the SAME request id.
   */
  async function resolve(
    flow: FlowInstance,
    stores: StoreRegistry,
    provider: DurabilityProvider,
    requestId: string,
    suspension: SuspensionRecord,
    action: "approve" | "reject",
    data?: unknown
  ) {
    await provider.suspend({
      ...suspension,
      status: action === "approve" ? "approved" : "rejected",
      resolvedAt: Date.now(),
      resumeData: data
    });
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registryFor(flow),
      resumeContext: { suspensionId: suspension.suspensionId, action, data, resumedBy: "reviewer" },
      runtimeConfig: { durabilityProvider: provider }
    });
    return finished;
  }

  it("resumes the SAME request id with the full ordered item log and no orphan request", async () => {
    const preStep = handler({
      name: "preStep",
      inputSchema: z.object({ amount: z.number() }),
      outputSchema: z.object({ amount: z.number(), prepared: z.boolean() }),
      execute: async (input) => ({ amount: input.amount, prepared: true })
    });
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.object({ amount: z.number(), prepared: z.boolean() }),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const confirmStep = handler({
      name: "confirmStep",
      inputSchema: z.any(),
      outputSchema: z.string(),
      execute: async (input) => `confirmed:${JSON.stringify(input)}`
    });

    const flow = defineFlow({
      kind: "fix811-same-id",
      actions: {
        transfer: {
          block: sequencer({ name: "transferSeq", durable: true })
            .step(preStep)
            .step(approvalStep)
            .step(confirmStep),
          inputSchema: z.object({ amount: z.number() })
        }
      }
    })({ id: "fix811-same-id" });

    const { stores, provider } = createDurableStores();

    const initial = await runAction({
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "transfer",
      input: { amount: 500 },
      userId: "u1",
      sessionId: "s1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    const preSuspensionMax = Math.max(...(await stores.request.getEvents(requestId)).map((e) => e.sequence_number));

    const [suspension] = await provider.listSuspended({ status: "pending" });
    const finished = await resolve(
      flow,
      stores,
      provider,
      requestId,
      suspension,
      "approve",
      { note: "ok" }
    );
    const resumed = await finished;

    // Same request id — continuation re-entered, not a new request.
    expect(resumed.requestId).toBe(requestId);
    expect((await stores.request.get(requestId))?.status).toBe("completed");
    expect(resumed.output).toContain("confirmed");

    // The continuation's events climb on from the suspension's: a log that
    // ends in a terminal event (here `request.suspended`) is continued with no
    // gap. Only a log with none skips one number (FIX-2077).
    const postResume = (await stores.request.getEvents(requestId)).filter((e) => e.sequence_number > preSuspensionMax);
    expect(postResume[0]?.sequence_number).toBe(preSuspensionMax + 1);

    // No orphan: exactly one request record exists.
    const allRequests = await stores.request.list();
    expect(allRequests.length).toBe(1);

    // GET returns pre + suspension + suspension_resume + post, in order.
    const record = await stores.request.get(requestId);
    const types = (record!.items ?? []).map((i) => i.type);
    const suspIdx = types.indexOf("suspension");
    const resumeIdx = types.indexOf("suspension_resume");
    expect(suspIdx).toBeGreaterThanOrEqual(0);
    expect(resumeIdx).toBe(suspIdx + 1);
    // The pre-suspension block_trace exists and precedes the suspension.
    const preTraceIdx = (record!.items ?? []).findIndex(
      (i) => i.type === "block_trace" && (i as any).blockName === "preStep"
    );
    expect(preTraceIdx).toBeGreaterThanOrEqual(0);
    expect(preTraceIdx).toBeLessThan(suspIdx);

    // P2 (FIX-811): the returned ExecutionResult must carry the SAME full log
    // that was persisted — not just the post-resume tail the replay emitter
    // holds. A programmatic caller awaiting `finished` would otherwise see a
    // list that disagrees with `GET`.
    expect(resumed.items.map((i) => i.type)).toEqual(types);
    expect(resumed.items.some((i) => i.type === "suspension")).toBe(true);
    expect(resumed.items.some((i) => i.type === "suspension_resume")).toBe(true);

    // Item indices continue across the resume (FIX-811): re-entry items must not
    // restart at 0 and collide with the pre-suspension log, or a store that
    // orders items by index (e.g. SQLite `ORDER BY sequence ASC`) would surface
    // `suspension_resume` ahead of the original history. Assert all indices are
    // distinct and strictly increasing in persisted order.
    const indices = (record!.items ?? []).map((i) => i.itemIndex ?? -1);
    expect(new Set(indices).size).toBe(indices.length);
    for (let k = 1; k < indices.length; k++) {
      expect(indices[k]).toBeGreaterThan(indices[k - 1]);
    }
  });

  it("emits a suspension_resume item with resolution / resolvedBy / resumeData", async () => {
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-resume-item",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(approvalStep),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-resume-item" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    const [suspension] = await provider.listSuspended({ status: "pending" });

    const finished = await resolve(
      flow,
      stores,
      provider,
      requestId,
      suspension,
      "approve",
      { decision: "yes" }
    );
    await finished;

    const record = await stores.request.get(requestId);
    const resumeItem = (record!.items ?? []).find(
      (i) => i.type === "suspension_resume"
    ) as any;
    expect(resumeItem).toBeDefined();
    expect(resumeItem.resolution).toBe("approved");
    expect(resumeItem.resolvedBy).toBe("reviewer");
    expect(resumeItem.resumeData).toEqual({ decision: "yes" });
    expect(resumeItem.suspensionId).toBe(suspension.suspensionId);
  });

  it("replays a completed pre-suspension block instead of re-executing it", async () => {
    const preSpy = vi.fn(async (input: { value: number }) => ({ doubled: input.value * 2 }));
    const preStep = handler({
      name: "preStep",
      inputSchema: z.object({ value: z.number() }),
      outputSchema: z.object({ doubled: z.number() }),
      execute: preSpy
    });
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.object({ doubled: z.number() }),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const readerStep = handler({
      name: "readerStep",
      inputSchema: z.any(),
      outputSchema: z.object({ readDoubled: z.number() }),
      execute: async (_input, ctx) => {
        const pre = ctx.getBlockOutput!(preStep) as { doubled: number } | undefined;
        return { readDoubled: pre?.doubled ?? -1 };
      }
    });

    const flow = defineFlow({
      kind: "fix811-replay",
      actions: {
        run: {
          block: sequencer({ name: "runSeq", durable: true })
            .step(preStep)
            .step(approvalStep)
            .step(readerStep),
          inputSchema: z.object({ value: z.number() })
        }
      }
    })({ id: "fix811-replay" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: { value: 21 },
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    expect(preSpy).toHaveBeenCalledTimes(1);

    const [suspension] = await provider.listSuspended({ status: "pending" });
    const finished = await resolve(flow, stores, provider, requestId, suspension, "approve");
    const resumed = await finished;

    // preStep replayed from the log — its execute was NOT called a second time.
    expect(preSpy).toHaveBeenCalledTimes(1);
    // A later sibling read the replayed block's output via ctx.getBlockOutput.
    expect(resumed.output).toEqual({ readDoubled: 42 });
    expect((await stores.request.get(requestId))?.status).toBe("completed");
  });

  it("resumes two sequential gates one at a time (per-call matching, no shared flag)", async () => {
    const gateA = handler({
      name: "gateA",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Gate A?" })
    });
    const gateB = handler({
      name: "gateB",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Gate B?" })
    });
    const done = handler({
      name: "done",
      inputSchema: z.any(),
      outputSchema: z.string(),
      execute: async () => "both gates passed"
    });

    const flow = defineFlow({
      kind: "fix811-multigate",
      actions: {
        run: {
          block: sequencer({ name: "gatesSeq", durable: true })
            .step(gateA)
            .step(gateB)
            .step(done),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-multigate" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    // Resolve gate A → must re-suspend at gate B (still suspended).
    const [suspA] = await provider.listSuspended({ status: "pending" });
    await (await resolve(flow, stores, provider, requestId, suspA, "approve"));
    expect((await stores.request.get(requestId))?.status).toBe("suspended");

    const pendingAfterA = await provider.listSuspended({ status: "pending" });
    expect(pendingAfterA.length).toBe(1);
    expect(pendingAfterA[0].suspensionId).not.toBe(suspA.suspensionId);

    // Resolve gate B → completes.
    const finishedB = await resolve(flow, stores, provider, requestId, pendingAfterA[0], "approve");
    const resumed = await finishedB;
    expect(resumed.output).toBe("both gates passed");
    expect((await stores.request.get(requestId))?.status).toBe("completed");

    const record = await stores.request.get(requestId);
    const resumeItems = (record!.items ?? []).filter((i) => i.type === "suspension_resume");
    expect(resumeItems.length).toBe(2);
  });

  it("resolves only the gate it names when one block parks again with a new gate id (FIX-2082)", async () => {
    // A wait that waits again at its deadline parks twice from one block, on
    // two gates. The resolution of the first must not answer the second.
    const twice = handler({
      name: "twice",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        const first = await ctx.suspend!({ reason: "user_approval", message: "first?", suspensionId: "gate-1" });
        const second = await ctx.suspend!({ reason: "user_approval", message: "second?", suspensionId: "gate-2" });
        return { first, second };
      }
    });
    const flow = defineFlow({
      kind: "fix2082-same-block-gates",
      actions: { run: { block: sequencer({ name: "twiceSeq", durable: true }).step(twice), inputSchema: z.any() } }
    })({ id: "fix2082-same-block-gates" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
      sessionId: oneOffSessionId(),
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    const [first] = await provider.listSuspended({ status: "pending" });
    expect(first!.suspensionId).toBe("gate-1");
    await (await resolve(flow, stores, provider, requestId, first!, "approve", "one"));
    // Parked again, on the second gate: the first's answer did not answer it.
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    const [second] = await provider.listSuspended({ status: "pending" });
    expect(second!.suspensionId).toBe("gate-2");

    const resumed = await (await resolve(flow, stores, provider, requestId, second!, "approve", "two"));
    expect(resumed.output).toEqual({ first: "one", second: "two" });
  });

  it("answers each of one block's unnamed stops with its own resolution", async () => {
    // Two stops in one block with no ids: answering the first must not answer
    // the second, which parks until its own answer comes.
    const twice = handler({
      name: "twice",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        const first = await ctx.suspend!({ reason: "user_approval", message: "first?" });
        const second = await ctx.suspend!({ reason: "user_approval", message: "second?" });
        return { first, second };
      }
    });
    const flow = defineFlow({
      kind: "unnamed-same-block-gates",
      actions: { run: { block: sequencer({ name: "twiceSeq", durable: true }).step(twice), inputSchema: z.any() } }
    })({ id: "unnamed-same-block-gates" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
      sessionId: oneOffSessionId(),
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    const [first] = await provider.listSuspended({ status: "pending" });
    await (await resolve(flow, stores, provider, requestId, first!, "approve", "one"));
    // Parked again, on the second stop: the first's answer did not answer it.
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    const [second] = await provider.listSuspended({ status: "pending" });
    expect(second!.suspensionId).not.toBe(first!.suspensionId);
    expect(second!.message).toBe("second?");

    const resumed = await (await resolve(flow, stores, provider, requestId, second!, "approve", "two"));
    expect(resumed.output).toEqual({ first: "one", second: "two" });
  });

  it("continues an interrupted request under its own id, replaying completed blocks (FIX-811 crash recovery)", async () => {
    // Crash recovery re-enters the SAME id with NO resumeContext: completed
    // blocks replay from the durable log (not re-run), the in-flight block
    // re-runs. We materialize an interrupted state by suspending, then flipping
    // the record to `interrupted` (as the stale sweeper would after a crash),
    // and continue without resolving the gate.
    let preRuns = 0;
    const preStep = handler({
      name: "preStep",
      inputSchema: z.any(),
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async () => {
        preRuns += 1;
        return { ok: true };
      }
    });
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_i, ctx) => ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-crash",
      actions: {
        run: {
          block: sequencer({ name: "seq", durable: true }).step(preStep).step(gate),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-crash" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    expect(preRuns).toBe(1);
    expect((await stores.request.get(requestId))?.status).toBe("suspended");

    // Simulate a crash mid-flight: the record is now `interrupted`.
    const suspended = await stores.request.get(requestId);
    await stores.request.set(
      requestId,
      { ...suspended!, status: "interrupted", interruptedAt: Date.now() },
      "any"
    );

    // Continue under the same id — no resumeContext (crash recovery).
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registryFor(flow),
      runtimeConfig: { durabilityProvider: provider }
    });
    await finished;

    // preStep was injected from the log, not re-run; the gate re-ran (and
    // re-suspended, since there is no resolution). Same request id throughout.
    expect(preRuns).toBe(1);
    const after = await stores.request.get(requestId);
    expect(after?.status).toBe("suspended");
    expect((await stores.request.list()).length).toBe(1);
    // No `suspension_resume` — crash recovery resolves no gate.
    expect((after!.items ?? []).some((i) => i.type === "suspension_resume")).toBe(false);
  });

  it("ctx.runOnce dedups a side effect in the suspending block across resume (FIX-811)", async () => {
    // The suspending block re-runs on resume. A side effect it guards with
    // ctx.runOnce BEFORE suspending must NOT fire again: the in-process memo is
    // fresh on the re-entry, but runOnce's durable backstop is keyed by the
    // request id — which same-request continuation preserves — so the re-run
    // reads the stored result instead of re-executing fn(). This is the
    // supported way to soften the block-re-execution edge.
    let charges = 0;
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        await ctx.runOnce!("charge", async () => {
          charges += 1;
          return { charged: true };
        });
        return ctx.suspend!({ reason: "user_approval", message: "Approve?" });
      }
    });
    const flow = defineFlow({
      kind: "fix811-runonce",
      actions: {
        run: {
          block: sequencer({ name: "seq", durable: true }).step(gate),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-runonce" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    expect(charges).toBe(1);

    const [suspension] = await provider.listSuspended({ status: "pending" });
    const resumed = await (await resolve(flow, stores, provider, requestId, suspension, "approve"));
    expect((await stores.request.get(requestId))?.status).toBe("completed");
    expect(resumed.requestId).toBe(requestId);

    // The guarded side effect fired exactly once despite the gate re-running.
    expect(charges).toBe(1);
  });

  it("restores the root sequencer accumulator on crash-recovery continuation (FIX-811)", async () => {
    // A completed pre-step writes accumulator state into the checkpoint; on
    // crash recovery it is INJECTED from the log (its mutation does not re-run),
    // so the only way the re-run gate can observe `tally === 5` is the root
    // checkpoint being restored. Without the restore the accumulator restarts at 0.
    const stateSchema = z.object({ tally: z.number().default(0) });
    const bump = handler({
      name: "bump",
      inputSchema: z.any(),
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async (_input, ctx) => {
        ctx.sequencer!.patchState({ tally: (ctx.sequencer!.state as { tally: number }).tally + 5 });
        return { ok: true };
      }
    });
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({
          reason: "user_approval",
          message: "Approve?",
          data: { tally: (ctx.sequencer!.state as { tally: number }).tally }
        })
    });
    const flow = defineFlow({
      kind: "fix811-crash-state",
      actions: {
        run: {
          block: sequencer({ name: "stateSeq", durable: true, stateSchema }).step(bump).step(gate),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-crash-state" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    const [firstSusp] = await provider.listSuspended({ status: "pending" });
    expect((firstSusp.data as { tally: number }).tally).toBe(5);

    // Crash: flip to interrupted, then continue with no resumeContext.
    const rec = await stores.request.get(requestId);
    await stores.request.set(
      requestId,
      { ...rec!, status: "interrupted", interruptedAt: Date.now() },
      "any"
    );
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registryFor(flow),
      runtimeConfig: { durabilityProvider: provider }
    });
    await finished;

    // The re-run gate observed the restored accumulator, not a fresh 0.
    const pending = await provider.listSuspended({ status: "pending" });
    const reSuspension = pending.find((s) => s.suspensionId !== firstSusp.suspensionId);
    expect(reSuspension).toBeDefined();
    expect((reSuspension!.data as { tally: number }).tally).toBe(5);
  });

  it("does not re-emit the action userMessage on resume (FIX-811)", async () => {
    // `action.userMessage` echoes the initial caller input as a user-role
    // message at request start. It has runtime provenance (no logical owner),
    // so the canonical collapse can't dedup it — the runtime must not re-emit it
    // on the continuation, or the user sees their request twice.
    const gate = handler({
      name: "gate",
      inputSchema: z.object({ request: z.string() }),
      outputSchema: z.string(),
      execute: async (_input, ctx) => {
        await ctx.suspend!({ reason: "user_approval", message: "Approve?" });
        return "done";
      }
    });
    const flow = defineFlow({
      kind: "fix811-usermsg",
      actions: {
        ask: {
          block: sequencer({ name: "seq", durable: true }).step(gate),
          inputSchema: z.object({ request: z.string() }),
          userMessage: (input: { request: string }) => `Requesting approval: ${input.request}`
        }
      }
    })({ id: "fix811-usermsg" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: { request: "deploy" },
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    const userMsgs0 = (await stores.request.get(requestId))!.items!.filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "user"
    );
    expect(userMsgs0.length).toBe(1);

    const [suspension] = await provider.listSuspended({ status: "pending" });
    await (await resolve(flow, stores, provider, requestId, suspension, "approve"));
    expect((await stores.request.get(requestId))?.status).toBe("completed");

    // Still exactly one user message after resume — both in the physical log
    // (not re-emitted) and in the canonical view.
    const record = await stores.request.get(requestId);
    const userMsgs = (record!.items ?? []).filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "user"
    );
    expect(userMsgs.length).toBe(1);
    const canonicalUserMsgs = collapseToCanonicalLog(record!.items ?? []).filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "user"
    );
    expect(canonicalUserMsgs.length).toBe(1);
  });

  it("does not re-emit the action userMessage on crash-recovery continuation (FIX-811)", async () => {
    const gate = handler({
      name: "gate",
      inputSchema: z.object({ request: z.string() }),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-usermsg-crash",
      actions: {
        ask: {
          block: sequencer({ name: "seq", durable: true }).step(gate),
          inputSchema: z.object({ request: z.string() }),
          userMessage: (input: { request: string }) => `Requesting approval: ${input.request}`
        }
      }
    })({ id: "fix811-usermsg-crash" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: { request: "deploy" },
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    // Crash → interrupted, then continue with no resumeContext.
    const rec = await stores.request.get(requestId);
    await stores.request.set(
      requestId,
      { ...rec!, status: "interrupted", interruptedAt: Date.now() },
      "any"
    );
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registryFor(flow),
      runtimeConfig: { durabilityProvider: provider }
    });
    await finished;

    const userMsgs = (await stores.request.get(requestId))!.items!.filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "user"
    );
    expect(userMsgs.length).toBe(1);
  });

  it("canonical view shows a HITL block's pre-suspension emit once after resume (FIX-811)", async () => {
    // A gate that emits an approval message BEFORE it suspends. On resume the
    // gate re-runs and re-emits the message with a fresh id, so the physical log
    // carries two copies; the canonical view must show exactly one.
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_i, ctx) => {
        ctx.emit.message("Please approve");
        return ctx.suspend!({ reason: "user_approval", message: "Approve?" });
      }
    });
    const done = handler({
      name: "done",
      inputSchema: z.any(),
      outputSchema: z.string(),
      execute: async () => "done"
    });
    const flow = defineFlow({
      kind: "fix811-hitl-canonical",
      actions: {
        run: {
          block: sequencer({ name: "seq", durable: true }).step(gate).step(done),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-hitl-canonical" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    const [suspension] = await provider.listSuspended({ status: "pending" });
    await (await resolve(flow, stores, provider, requestId, suspension, "approve"));
    expect((await stores.request.get(requestId))?.status).toBe("completed");

    const record = await stores.request.get(requestId);
    const physicalMessages = (record!.items ?? []).filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "assistant"
    );
    // The physical log retains both runs' copies (forensics).
    expect(physicalMessages.length).toBe(2);

    // The canonical view collapses to one.
    const canonical = collapseToCanonicalLog(record!.items ?? []);
    const canonicalMessages = canonical.filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "assistant"
    );
    expect(canonicalMessages.length).toBe(1);
    // The suspension / suspension_resume audit pair survives the collapse.
    expect(canonical.filter((i) => i.type === "suspension").length).toBe(1);
    expect(canonical.filter((i) => i.type === "suspension_resume").length).toBe(1);
  });

  it("releases the resume lease after re-suspension so the next gate is resumable (FIX-811)", async () => {
    // Reproduces the route's lease lifecycle, which the helper-based tests skip:
    // the resume route acquires a lease on the request id BEFORE re-entering.
    // The lease is keyed on the request id itself and must be released on
    // re-suspension, or a re-suspension at gate B
    // strands it until its 60s TTL and the next approval 409s.
    const gateA = handler({
      name: "gateA",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => ctx.suspend!({ reason: "user_approval", message: "Gate A?" })
    });
    const gateB = handler({
      name: "gateB",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => ctx.suspend!({ reason: "user_approval", message: "Gate B?" })
    });
    const done = handler({
      name: "done",
      inputSchema: z.any(),
      outputSchema: z.string(),
      execute: async () => "both gates passed"
    });
    const flow = defineFlow({
      kind: "fix811-lease",
      actions: {
        run: {
          block: sequencer({ name: "leaseSeq", durable: true }).step(gateA).step(gateB).step(done),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-lease" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    // Resolve gate A exactly as the route does: take the lease first, mark the
    // suspension resolved, re-enter, then await settle.
    const [suspA] = await provider.listSuspended({ status: "pending" });
    const leaseA = await provider.acquireLease(requestId, {
      holder: "resume-test-A",
      durationMs: 60_000
    });
    expect(leaseA).not.toBeNull();
    await (await resolve(flow, stores, provider, requestId, suspA, "approve"));

    // Re-suspended at gate B, and the gate-A lease must be gone.
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    expect(await stores.leases.get(requestId)).toBeNull();

    // The next gate's lease therefore acquires cleanly (no spurious 409).
    const [suspB] = await provider.listSuspended({ status: "pending" });
    const leaseB = await provider.acquireLease(requestId, {
      holder: "resume-test-B",
      durationMs: 60_000
    });
    expect(leaseB).not.toBeNull();
    const resumed = await (await resolve(flow, stores, provider, requestId, suspB, "approve"));
    expect(resumed.output).toBe("both gates passed");

    // And it is released again on terminal completion.
    expect(await stores.leases.get(requestId)).toBeNull();
  });

  it("preserves accumulator state across a suspend/resume cycle on one request", async () => {
    const stateSchema = z.object({ tally: z.number().default(0) });
    // Mutate state in a pre-step (replayed, runs once), then suspend in a
    // separate step (re-runs on resume). This isolates the state-restore
    // assertion from the suspending step's documented re-execution.
    const bump = handler({
      name: "bump",
      inputSchema: z.any(),
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async (_input, ctx) => {
        ctx.sequencer!.patchState({ tally: (ctx.sequencer!.state as any).tally + 5 });
        return { ok: true };
      }
    });
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const report = handler({
      name: "report",
      inputSchema: z.any(),
      outputSchema: z.object({ tally: z.number() }),
      execute: async (_input, ctx) => ({ tally: (ctx.sequencer!.state as any).tally })
    });

    const flow = defineFlow({
      kind: "fix811-state",
      actions: {
        run: {
          block: sequencer({ name: "stateSeq", durable: true, stateSchema })
            .step(bump)
            .step(gate)
            .step(report),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-state" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    const [suspension] = await provider.listSuspended({ status: "pending" });
    const finished = await resolve(flow, stores, provider, requestId, suspension, "approve");
    const resumed = await finished;

    // The +5 mutation from before the suspension survived the re-entry.
    expect(resumed.output).toEqual({ tally: 5 });
  });

  it("leaves the record suspended when continuation fails before the in_progress transition", async () => {
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-ponr",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(approvalStep),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-ponr" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    const [suspension] = await provider.listSuspended({ status: "pending" });

    // Make flow-resolve fail BEFORE the point of no return: continueRequest
    // throws synchronously (returned promise rejects) for an unknown flow.
    const emptyRegistry = createFlowRegistry();
    await expect(
      continueRequest({
        requestId,
        stores,
        flowRegistry: emptyRegistry,
        resumeContext: { suspensionId: suspension.suspensionId, action: "approve" },
        runtimeConfig: { durabilityProvider: provider }
      })
    ).rejects.toThrow();

    // Record is untouched — still suspended and re-attemptable.
    expect((await stores.request.get(requestId))?.status).toBe("suspended");

    // A subsequent valid continuation succeeds.
    const finished = await resolve(flow, stores, provider, requestId, suspension, "approve");
    await finished;
    expect((await stores.request.get(requestId))?.status).toBe("completed");
  });

  it("releases the resume lease when continuation fails before the in_progress transition (FIX-811)", async () => {
    // The route acquires a lease then returns 202 BEFORE this detached run hits
    // its point of no return, so a pre-transition failure here never reaches the
    // route's catch — runAction's recovery path must release the lease, or the
    // next (now-valid) resume attempt 409s until the 60s TTL.
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-ponr-lease",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(approvalStep),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-ponr-lease" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    const [suspension] = await provider.listSuspended({ status: "pending" });

    const lease = await provider.acquireLease(requestId, {
      holder: "resume-test",
      durationMs: 60_000
    });
    expect(lease).not.toBeNull();
    await provider.suspend({ ...suspension, status: "approved", resolvedAt: Date.now() });

    // Force a pre-transition failure: the checkpoint restore throws.
    vi.spyOn(stores.checkpoints, "latest").mockRejectedValueOnce(new Error("checkpoint boom"));

    await expect(
      runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
        flow,
        actionName: "ask",
        input: {},
        userId: "u1",
        requestId,
        stores,
        replayMode: true,
        resumeContext: { suspensionId: suspension.suspensionId, action: "approve" },
        runtimeConfig: { durabilityProvider: provider }
      })
    ).rejects.toThrow(/checkpoint boom/);

    // Record stays suspended, the suspension is reverted to pending, AND the
    // lease is released so a retry acquires cleanly.
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    const reverted = await provider.loadSuspension(requestId, suspension.suspensionId);
    expect(reverted?.status).toBe("pending");
    expect(await stores.leases.get(requestId)).toBeNull();
  });

  it("releases the continuation lease when crash-recovery continuation fails before the in_progress transition (FIX-811)", async () => {
    // Crash recovery (`continue`, no resumeContext) acquires a lease exactly like
    // resume, then the run starts detached. A pre-transition failure here never
    // reaches the route's catch, and there is no suspension to revert — so the
    // recovery path must STILL release the lease, or the next continue 409s until
    // the 60s TTL. This is the gap the resume-only revert left.
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_i, ctx) => ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-crash-lease",
      actions: {
        run: {
          block: sequencer({ name: "seq", durable: true }).step(gate),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-crash-lease" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    // Simulate a crash mid-flight: flip the suspended record to interrupted.
    const suspended = await stores.request.get(requestId);
    await stores.request.set(
      requestId,
      { ...suspended!, status: "interrupted", interruptedAt: Date.now() },
      "any"
    );

    // Acquire the continuation lease as handleContinueRequest would.
    const lease = await stores.leases.acquire(requestId, {
      holder: "continue-test",
      durationMs: 60_000
    });
    expect(lease).not.toBeNull();

    // Force a pre-transition failure: the checkpoint restore throws.
    vi.spyOn(stores.checkpoints, "latest").mockRejectedValueOnce(new Error("checkpoint boom"));

    await expect(
      runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
        flow,
        actionName: "run",
        input: {},
        userId: "u1",
        requestId,
        stores,
        replayMode: true, // crash recovery: replayMode, NO resumeContext
        runtimeConfig: { durabilityProvider: provider }
      })
    ).rejects.toThrow(/checkpoint boom/);

    // Never crossed the point of no return, so the record stays interrupted —
    // and the lease is released so the next continue acquires cleanly.
    expect((await stores.request.get(requestId))?.status).toBe("interrupted");
    expect(await stores.leases.get(requestId)).toBeNull();
  });

  it("canonical view shows a re-run block's emit once after crash-recovery continuation (FIX-811)", async () => {
    // Crash recovery re-runs the interrupted in-flight block with NO
    // suspension_resume marker, so the resolved-suspension rule never fires for
    // it. A user-visible item the block emitted before the crash stays in the
    // physical log next to the re-emitted copy; the canonical view must still
    // collapse to one, keyed on the re-run's second block_trace (Rule 3).
    const gate = handler({
      name: "gate",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_i, ctx) => {
        ctx.emit.message("Working on it");
        return ctx.suspend!({ reason: "user_approval", message: "Approve?" });
      }
    });
    const flow = defineFlow({
      kind: "fix811-crash-canonical",
      actions: {
        run: {
          block: sequencer({ name: "seq", durable: true }).step(gate),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-crash-canonical" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    // Simulate a crash mid-flight.
    const suspended = await stores.request.get(requestId);
    await stores.request.set(
      requestId,
      { ...suspended!, status: "interrupted", interruptedAt: Date.now() },
      "any"
    );

    // Continue under the same id — no resumeContext. The gate re-runs, re-emits
    // "Working on it", and re-suspends (crash recovery resolves no gate).
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registryFor(flow),
      runtimeConfig: { durabilityProvider: provider }
    });
    await finished;

    const record = await stores.request.get(requestId);
    const physical = (record!.items ?? []).filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "assistant"
    );
    // Both runs' copies are retained physically (forensics).
    expect(physical.length).toBe(2);

    // The canonical view collapses to one despite no suspension_resume.
    const canonical = collapseToCanonicalLog(record!.items ?? []).filter(
      (i) => i.type === "message" && (i as { role?: string }).role === "assistant"
    );
    expect(canonical.length).toBe(1);
  });

  it("resolves a ctx.suspend() called directly from a bare root handler (Bug 1)", async () => {
    // The action block is a BARE handler (no sequencer wrapper), so the suspend
    // is reached from the ROOT scope where `parentChain.parent` is undefined.
    // Before the fix the resolving gate's callerLogicalId was undefined and
    // never matched `pendingBlockLogicalId`, so the root gate re-suspended
    // forever instead of returning the resume payload.
    const rootHandler = handler({
      name: "rootApproval",
      inputSchema: z.object({ amount: z.number() }),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => {
        const decision = await ctx.suspend!({
          reason: "user_approval",
          message: "Approve?"
        });
        return { approved: true, decision };
      }
    });

    const flow = defineFlow({
      kind: "fix811-root-suspend",
      actions: {
        transfer: {
          // Durable at the action level so ctx.suspend() is available without
          // a sequencer wrapper.
          block: rootHandler,
          durable: true
        }
      }
    })({ id: "fix811-root-suspend" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "transfer",
      input: { amount: 500 },
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    expect((await stores.request.get(requestId))?.status).toBe("suspended");

    const [suspension] = await provider.listSuspended({ status: "pending" });
    const finished = await resolve(
      flow,
      stores,
      provider,
      requestId,
      suspension,
      "approve",
      { note: "ok" }
    );
    const resumed = await finished;

    // The root gate resolved — record completed and the resume payload reached
    // the handler's output.
    expect((await stores.request.get(requestId))?.status).toBe("completed");
    expect(resumed.output).toEqual({ approved: true, decision: { note: "ok" } });
  });

  it("continues the prior event sequence without restarting at 1 (Bug 2)", async () => {
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-seq-continuity",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(approvalStep),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-seq-continuity" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;

    const preSuspendEvents = await stores.request.getEvents(requestId);
    const preSuspensionMax = preSuspendEvents.reduce(
      (m, e) => Math.max(m, e.sequence_number),
      0
    );
    expect(preSuspensionMax).toBeGreaterThan(0);

    const [suspension] = await provider.listSuspended({ status: "pending" });
    const finished = await resolve(flow, stores, provider, requestId, suspension, "approve");
    await finished;

    // Every post-resume event must continue strictly above the pre-suspension
    // max — no restart at sequence 1, no collision with the suspend-run events.
    const afterEvents = await stores.request.getEvents(requestId);
    const postResume = afterEvents.filter((e) => e.sequence_number > preSuspensionMax);
    expect(postResume.length).toBeGreaterThan(0);
    // The full log is strictly increasing with no duplicate sequence numbers.
    const seqs = afterEvents.map((e) => e.sequence_number);
    expect(new Set(seqs).size).toBe(seqs.length);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
    }
  });

  it("reverts to pending and deregisters on a pre-transition failure, then a retry completes (Bugs 3 & 4)", async () => {
    const approvalStep = handler({
      name: "approvalStep",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) =>
        ctx.suspend!({ reason: "user_approval", message: "Approve?" })
    });
    const flow = defineFlow({
      kind: "fix811-pretransition-revert",
      actions: {
        ask: {
          block: sequencer({ name: "askSeq", durable: true }).step(approvalStep),
          inputSchema: z.any()
        }
      }
    })({ id: "fix811-pretransition-revert" });

    const { stores, provider } = createDurableStores();
    const initial = await runAction({
    sessionId: oneOffSessionId(),
    orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "ask",
      input: {},
      userId: "u1",
      stores,
      runtimeConfig: { durabilityProvider: provider }
    });
    const requestId = initial.requestId!;
    const [suspension] = await provider.listSuspended({ status: "pending" });

    // Inject a PRE-TRANSITION failure: checkpoint restore (stores.checkpoints
    // .latest) runs before the suspended → in_progress transition. A throwing
    // double surfaces a failure that the detached runAction must recover from
    // by reverting the suspension and leaving the record suspended.
    let failNext = true;
    const throwingStores: StoreRegistry = {
      ...stores,
      checkpoints: {
        ...stores.checkpoints,
        latest: async (rid: string, bid: string) => {
          if (failNext) throw new Error("injected pre-transition failure");
          return stores.checkpoints.latest(rid, bid);
        }
      }
    };

    // Mark the suspension resolved (mirrors `resolve`).
    await provider.suspend({
      ...suspension,
      status: "approved",
      resolvedAt: Date.now(),
      resolvedBy: "reviewer",
      resumeData: { note: "ok" }
    });

    const { finished } = await continueRequest({
      requestId,
      stores: throwingStores,
      flowRegistry: registryFor(flow),
      resumeContext: {
        suspensionId: suspension.suspensionId,
        action: "approve",
        data: { note: "ok" },
        resumedBy: "reviewer"
      },
      runtimeConfig: { durabilityProvider: provider }
    });
    await expect(finished).rejects.toThrow(/injected pre-transition failure/);

    // (a) Suspension reverted to pending — retryable.
    const reloaded = await provider.loadSuspension(requestId, suspension.suspensionId);
    expect(reloaded?.status).toBe("pending");
    expect(reloaded?.resolvedAt).toBeUndefined();
    expect(reloaded?.resumeData).toBeUndefined();

    // (b) Request record still suspended — never crossed the point of no return.
    expect((await stores.request.get(requestId))?.status).toBe("suspended");

    // (c) Active-request entry deregistered — no leaked heartbeat (Bug 3).
    expect(await stores.activeRequests.get(requestId)).toBeUndefined();

    // (d) A subsequent valid continuation completes.
    failNext = false;
    const reloadedPending = await provider.loadSuspension(requestId, suspension.suspensionId);
    const retry = await resolve(
      flow,
      stores,
      provider,
      requestId,
      reloadedPending!,
      "approve",
      { note: "ok" }
    );
    await retry;
    expect((await stores.request.get(requestId))?.status).toBe("completed");
  });
});
