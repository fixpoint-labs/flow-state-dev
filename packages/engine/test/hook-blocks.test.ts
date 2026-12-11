/**
 * A hook is placed as a block: `h.block` (the default placement) or
 * `h.handler()` (a placement that decides), with the sequencer's own verbs.
 *
 * Why it matters: a point is a block like any other, so it needs no second set
 * of placement verbs, and its fills sit under it in the trace, where they
 * resume by name. A hook with an `outputSchema` answers: every fill's output
 * is checked against it, and the default placement hands it on. Each check
 * reads what the fills wrote while they ran, or the stored trace items, never
 * the resolved list.
 */
import { DEFAULT_ORG_ID, defineFlow, defineHook, handler, router, sequencer, type HookSlotFill } from "@flow-state-dev/core";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { continueRequest, createFlowRegistry, runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import { createCheckpointDurabilityProvider } from "../src/durability/checkpoint-durability-provider";

const reviewed = defineHook({ name: "reviewed", inputSchema: z.object({ verdict: z.string() }) });
const allowed = defineHook({
  name: "allowed",
  inputSchema: z.object({ verdict: z.string() }),
  outputSchema: z.object({ allow: z.boolean().default(true), by: z.string().default("nobody") })
});

/** A fill that writes `label` and the verdict it was handed, from inside its own run. */
function recording(log: string[], label: string, output: unknown = { ignored: true }) {
  return handler({
    name: `fill-${label}`,
    inputSchema: z.any(),
    execute: (input: { verdict?: string }) => {
      log.push(`${label}:${input.verdict}`);
      return output;
    }
  });
}

/** A fill that writes `label` and throws. */
function throwing(log: string[], label: string) {
  return handler({
    name: `throws-${label}`,
    inputSchema: z.any(),
    execute: () => {
      log.push(`${label}:threw`);
      throw new Error(`${label} failed`);
    }
  });
}

const judge = handler({
  name: "judge",
  inputSchema: z.any(),
  outputSchema: z.object({ verdict: z.string() }),
  execute: () => ({ verdict: "ship" })
});

/** A step that writes what it was handed. */
function after(log: string[]) {
  return handler({ name: "after", inputSchema: z.any(), execute: (input) => { log.push(`after:${JSON.stringify(input)}`); return input; } });
}

type Built = ReturnType<ReturnType<typeof defineFlow>>;

/** A one-action flow whose action is `block`, with `fills` on its session config, as a kit hands them. */
function flowOf(kind: string, block: unknown, fills?: HookSlotFill[]): Built {
  return defineFlow({
    kind,
    ...(fills !== undefined ? { session: { [SESSION_HOOK_FILLS]: fills } } : {}),
    actions: { run: { inputSchema: z.any(), block } }
  } as never)();
}

type Warn = { message: string; context: Record<string, unknown> };
type Prov = { blockName: string; blockInstanceId: string; parentBlockInstanceId?: string };
type Node = Prov & { status?: string };

/** Run the flow's action and read its trace nodes off the stored items, as the DevTool reads them. */
async function run(flow: Built) {
  const warns: Warn[] = [];
  const logger = { warn: (message: string, context: Record<string, unknown>) => warns.push({ message, context }) };
  const stores = createInMemoryStores();
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName: "run",
    input: {},
    userId: "u1",
    sessionId: "s1",
    stores,
    runtimeConfig: { logger } as never
  });
  const record = await stores.request.get(result.requestId!);
  const nodes = new Map<string, Node>();
  for (const item of (record?.items ?? []) as Array<{ type: string; status?: string; provenance?: Prov }>) {
    const prov = item.provenance;
    if (prov === undefined) continue;
    const node = nodes.get(prov.blockInstanceId) ?? { ...prov };
    nodes.set(prov.blockInstanceId, node);
    if (item.type === "block_trace" && (item.status === "completed" || item.status === "failed")) node.status = item.status;
    if (item.type === "error") node.status = "failed";
  }
  const all = [...nodes.values()];
  const named = (name: string) => all.filter((node) => node.blockName === name);
  const parentOf = (node: Node | undefined) => all.find((other) => other.blockInstanceId === node?.parentBlockInstanceId)?.blockName;
  // An instance id is `<path>:<attempt>`.
  const pathOf = (node: Node | undefined) => node?.blockInstanceId.replace(/:\d+$/, "");
  return { ...result, status: result.error === undefined ? "completed" : "failed", warns, named, parentOf, pathOf };
}

describe("h.block, placed with the sequencer's verbs", () => {
  it("runs every fill the placing block lists, in that order, and .tap() hands the next step the value unchanged", async () => {
    for (const order of [["a", "b"], ["b", "a"]] as const) {
      const log: string[] = [];
      const block = sequencer({ name: "review", hooks: { reviewed: order.map((label) => recording(log, label)) } })
        .step(judge)
        .tap(reviewed.block)
        .step(after(log));

      const result = await run(flowOf(`tap-${order.join("")}`, block));

      expect(result.status).toBe("completed");
      expect(log).toEqual([`${order[0]}:ship`, `${order[1]}:ship`, `after:{"verdict":"ship"}`]);
    }
  });

  it("runs as side-chain work under .sideChain(), which .waitForSideChain() waits for", async () => {
    const log: string[] = [];
    const slow = handler({
      name: "fill-slow",
      inputSchema: z.any(),
      execute: async (input: { verdict: string }) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        log.push(`slow:${input.verdict}`);
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [slow] } })
      .step(judge)
      .sideChain(reviewed.block)
      .waitForSideChain()
      .step(after(log));

    const result = await run(flowOf("side-chain", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["slow:ship", `after:{"verdict":"ship"}`]);
  });

  it("puts each fill under the hook block in the trace, at fill[<fill name>][<n>]", async () => {
    const log: string[] = [];
    const once = recording(log, "once");
    const block = sequencer({ name: "review", hooks: { reviewed: [once, recording(log, "other")] } }).step(judge).tap(reviewed.block);

    const result = await run(flowOf("trace", block));

    expect(result.status).toBe("completed");
    const hookNode = result.named("reviewed")[0];
    expect(result.parentOf(hookNode)).toBe("review");
    for (const name of ["fill-once", "fill-other"]) {
      const fill = result.named(name)[0];
      expect(result.parentOf(fill)).toBe("reviewed");
      expect(result.pathOf(fill)).toBe(`${result.pathOf(hookNode)}/fill[${name}][0]`);
    }
  });

  it("gives one hook placed twice each placing block's own fills", async () => {
    const log: string[] = [];
    const inner = sequencer({ name: "inner", hooks: { reviewed: [recording(log, "inner")] } }).step(judge).tap(reviewed.block);
    const outer = sequencer({ name: "outer", hooks: { reviewed: [recording(log, "outer")] } }).step(inner).tap(reviewed.block);

    const result = await run(flowOf("placed-twice", outer));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["inner:ship", "outer:ship"]);
  });

  it("reaches a placement in a branch arm and in a rescue handler", async () => {
    const log: string[] = [];
    const failed = defineHook({ name: "failed", inputSchema: z.any() });
    const boom = handler({
      name: "boom",
      inputSchema: z.any(),
      // The block a rescue handler sits on places it, so that block fills it.
      hooks: { failed: [recording(log, "rescue")] },
      execute: () => {
        throw new Error("boom");
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [recording(log, "arm")] } })
      .step(judge)
      .branch({ arm: [(value) => value, () => true, reviewed.block] })
      .tap(boom.rescue([{ block: failed.block }]));

    const result = await run(flowOf("arms", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["arm:ship", "rescue:undefined"]);
  });
});

describe("a hook whose inputSchema transforms", () => {
  // The default block parses its input once, as any block does; its fills get
  // that value, never a second parse of it (which a non-idempotent transform refuses).
  const counted = defineHook({ name: "counted", inputSchema: z.string().transform(Number) });
  const writes = (log: unknown[], name: string) =>
    handler({ name, inputSchema: z.any(), execute: (input) => { log.push(input); return null; } });
  const feed = handler({ name: "feed", inputSchema: z.any(), execute: () => "42" });

  it("hands one fill the value parsed once", async () => {
    const log: unknown[] = [];
    const result = await run(flowOf("transform-one", sequencer({ name: "count", hooks: { counted: [writes(log, "one")] } }).step(feed).tap(counted.block)));

    expect(result.status).toBe("completed");
    expect(log).toEqual([42]);
  });

  it("hands several fills the value parsed once, so every fill runs", async () => {
    const log: unknown[] = [];
    const result = await run(
      flowOf("transform-several", sequencer({ name: "count", hooks: { counted: [writes(log, "a"), writes(log, "b")] } }).step(feed).tap(counted.block))
    );

    expect(result.status).toBe("completed");
    expect(log).toEqual([42, 42]);
    expect(result.warns).toEqual([]);
  });
});

describe("a hook with an outputSchema", () => {
  it("hands the next step its one fill's answer through .step(h.block)", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "gate", hooks: { allowed: [recording(log, "policy", { allow: false, by: "policy" })] } })
      .step(judge)
      .step(allowed.block)
      .step(after(log));

    const result = await run(flowOf("answers", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["policy:ship", `after:{"allow":false,"by":"policy"}`]);
  });

  it("refuses a fill that answers the wrong shape, naming the hook and the fill", async () => {
    const block = sequencer({ name: "gate", hooks: { allowed: [recording([], "wrong", { allow: "yes" })] } }).step(judge).step(allowed.block);

    const result = await run(flowOf("wrong-shape", block));

    expect(result.status).toBe("failed");
    expect(result.error?.message).toMatch(/fill "fill-wrong" of hook "allowed".*outputSchema refuses/i);
  });

  // (g) O2: a point nothing fills still answers, with its schema's defaults.
  it("hands the next step outputSchema.parse({}) when nothing fills the default block", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "gate" }).step(judge).step(allowed.block).step(after(log));

    const result = await run(flowOf("no-fills", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual([`after:{"allow":true,"by":"nobody"}`]);
  });

  // (h) A schema that can't parse {} has no empty value to hand on.
  it("refuses at build a default block with no fills whose outputSchema can't parse {}, naming the hook and the placement", () => {
    const strict = defineHook({ name: "strict", inputSchema: z.any(), outputSchema: z.object({ allow: z.boolean() }) });
    const block = sequencer({ name: "gate" }).step(judge).step(strict.block);

    expect(() => flowOf("strict-empty", block)).toThrow(/hook "strict".*placed by sequencer "gate".*\{\}/s);
    // Given a fill, the same placement needs no empty value.
    const filled = sequencer({ name: "gate", hooks: { strict: [recording([], "x", { allow: true })] } }).step(judge).step(strict.block);
    expect(() => flowOf("strict-filled", filled)).not.toThrow();
  });

  // (i) O1: the default block returns one value; a .handler() combines several.
  it("refuses at build two fills on its default block, naming both fillers", () => {
    const block = sequencer({ name: "gate", hooks: { allowed: [recording([], "first")] } }).step(judge).step(allowed.block);

    expect(() => flowOf("two-fills", block, [{ hook: allowed, block: recording([], "from-kit") }])).toThrow(
      /hook "allowed".*"fill-first".*"fill-from-kit"/s
    );
  });

  it("lets a .handler() combine two fills' answers into its own outputSchema", async () => {
    const log: string[] = [];
    const both = allowed.handler({
      name: "both-allow",
      outputSchema: z.object({ allow: z.boolean(), voters: z.array(z.string()) }),
      execute: async (input, _ctx, { fills, hook }) => {
        const answers = [];
        for (const fill of fills) answers.push(await hook(fill, input));
        return { allow: answers.every((answer) => answer.allow), voters: answers.map((answer) => answer.by) };
      }
    });
    const block = sequencer({
      name: "gate",
      hooks: { allowed: [recording(log, "a", { allow: true, by: "a" }), recording(log, "b", { allow: false, by: "b" })] }
    })
      .step(judge)
      .step(both)
      .step(after(log));

    const result = await run(flowOf("combines", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["a:ship", "b:ship", `after:{"allow":false,"voters":["a","b"]}`]);
  });
});

describe("a .handler() placement", () => {
  it("gets kit fills after its placing block's own, in order", async () => {
    const log: string[] = [];
    const each = reviewed.handler({
      name: "each",
      execute: async (input, _ctx, { fills, hook }) => {
        for (const fill of fills) await hook(fill, input);
        return input;
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [recording(log, "own")] } }).step(judge).tap(each);

    const result = await run(flowOf("kit-handler", block, [{ hook: reviewed, block: recording(log, "kit") }]));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["own:ship", "kit:ship"]);
  });

  it("puts a fill called twice at fill[<name>][0] and fill[<name>][1], both under the handler", async () => {
    const twice = recording([], "twice");
    const each = reviewed.handler({
      name: "each",
      execute: async (input, _ctx, { fills, hook }) => {
        for (const fill of fills) {
          await hook(fill, input);
          await hook(fill, input);
        }
        return input;
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [twice] } }).step(judge).tap(each);

    const result = await run(flowOf("twice", block));

    expect(result.status).toBe("completed");
    const placement = result.named("each")[0];
    const paths = result.named("fill-twice").map((node) => {
      expect(result.parentOf(node)).toBe("each");
      return result.pathOf(node);
    });
    expect(paths.sort()).toEqual([0, 1].map((n) => `${result.pathOf(placement)}/fill[fill-twice][${n}]`));
  });

  it("gives concurrent calls of one fill their own paths, counted before either awaits", async () => {
    const slow = handler({
      name: "fill-slow",
      inputSchema: z.any(),
      execute: async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return null;
      }
    });
    const both = reviewed.handler({
      name: "both",
      execute: async (input, _ctx, { fills, hook }) => {
        await Promise.all([hook(fills[0]!, input), hook(fills[0]!, input)]);
        return input;
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [slow] } }).step(judge).tap(both);

    const result = await run(flowOf("concurrent", block));

    expect(result.status).toBe("completed");
    const placement = result.named("both")[0];
    expect(result.named("fill-slow").map((node) => result.pathOf(node)).sort()).toEqual(
      [0, 1].map((n) => `${result.pathOf(placement)}/fill[fill-slow][${n}]`)
    );
  });

  it("takes its own input when it raises the point mid-work, and still checks each raised value against the hook's", async () => {
    const log: string[] = [];
    const raiser = reviewed.handler({
      name: "raiser",
      inputSchema: z.object({ verdicts: z.array(z.string()) }),
      outputSchema: z.number(),
      execute: async (input, _ctx, { fills, hook }) => {
        for (const verdict of input.verdicts) for (const fill of fills) await hook(fill, { verdict });
        return input.verdicts.length;
      }
    });
    const feed = handler({ name: "feed", inputSchema: z.any(), execute: () => ({ verdicts: ["one", "two"] }) });
    const block = sequencer({ name: "review", hooks: { reviewed: [recording(log, "fill")] } }).step(feed).step(raiser).step(after(log));

    const result = await run(flowOf("own-input", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["fill:one", "fill:two", "after:2"]);

    const wrong = reviewed.handler({
      name: "wrong",
      inputSchema: z.any(),
      outputSchema: z.object({}),
      execute: async (_input, _ctx, { fills, hook }) => {
        for (const fill of fills) await hook(fill, { verdict: 7 } as never);
        return {};
      }
    });
    const refused = await run(flowOf("wrong-value", sequencer({ name: "review", hooks: { reviewed: [recording([], "x")] } }).step(feed).step(wrong)));
    expect(refused.error?.message).toMatch(/Hook block "wrong" raised hook "reviewed" with a value its inputSchema refuses at "verdict"/);
  });

  it("refuses hook() with a block that is not one of its fills, by name", async () => {
    const stranger = recording([], "stranger");
    const each = reviewed.handler({
      name: "each",
      execute: async (input, _ctx, { hook }) => {
        await hook(stranger, input);
        return input;
      }
    });

    const result = await run(flowOf("stranger", sequencer({ name: "review" }).step(judge).tap(each)));

    expect(result.status).toBe("failed");
    expect(result.error?.message).toMatch(/"fill-stranger".*not one of hook "reviewed"'s fills/);
  });

  it("resumes by fill name: a fill the resumed run skips leaves no recorded output for a later one", async () => {
    const log: string[] = [];
    const first = recording(log, "first");
    const second = recording(log, "second");
    let resumed = false;
    const settle = reviewed.handler({
      name: "settle",
      execute: async (input, ctx, { fills, hook }) => {
        // The earlier call happens only before the suspension.
        await hook(resumed ? fills[1]! : fills[0]!, input);
        resumed = true;
        await ctx.suspend!({ reason: "user_approval", message: "go on?" });
        return input;
      }
    });
    const flow = flowOf("resume", sequencer({ name: "run", hooks: { reviewed: [first, second] } }).step(judge).step(settle));

    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const runtimeConfig = { durabilityProvider: provider };
    const initial = await runAction({ orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", sessionId: "s1", stores, runtimeConfig });
    const requestId = initial.requestId!;
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    const [suspension] = (await provider.listSuspended({ status: "pending" })).filter((s) => s.requestId === requestId);
    await provider.suspend({ ...suspension!, status: "approved", resolvedAt: Date.now(), resumeData: { ok: true } });
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registry,
      resumeContext: { suspensionId: suspension!.suspensionId, action: "approve", data: { ok: true }, resumedBy: "reviewer" },
      runtimeConfig
    });
    await finished;

    expect((await stores.request.get(requestId))?.status).toBe("completed");
    expect(log).toEqual(["first:ship", "second:ship"]);
  });
});

describe("a failed fill (D2)", () => {
  it("with several fills: one warn naming the hook, the fill and the placing block, a failed node, the next fill runs, the block succeeds", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "review", hooks: { reviewed: [throwing(log, "a"), recording(log, "b")] } })
      .step(judge)
      .tap(reviewed.block)
      .step(after(log));

    const result = await run(flowOf("two-one-throws", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["a:threw", "b:ship", `after:{"verdict":"ship"}`]);
    expect(result.warns.map((warn) => warn.context)).toEqual([
      expect.objectContaining({ point: "reviewed", fill: "throws-a", raisedBy: "review", error: expect.stringContaining("a failed") })
    ]);
    const failed = result.named("throws-a")[0];
    expect(failed?.status).toBe("failed");
    expect(result.parentOf(failed)).toBe("reviewed");
    expect(result.named("reviewed")[0]?.status).toBe("completed");
  });

  it("with one fill: logged, its node failed, and it fails the hook block", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "review", hooks: { reviewed: [throwing(log, "only")] } }).step(judge).tap(reviewed.block).step(after(log));

    const result = await run(flowOf("one-throws", block));

    expect(result.status).toBe("failed");
    expect(log).toEqual(["only:threw"]);
    expect(result.warns).toHaveLength(1);
    expect(result.named("throws-only")[0]?.status).toBe("failed");
    expect(result.named("reviewed")[0]?.status).toBe("failed");
  });

  it("with one fill, .rescue() on the step recovers the hook block", async () => {
    const log: string[] = [];
    const recovered = handler({ name: "recovered", inputSchema: z.any(), execute: () => ({ verdict: "recovered" }) });
    const block = sequencer({ name: "review", hooks: { reviewed: [throwing(log, "only")] } })
      .step(judge)
      .tap(reviewed.block.rescue([{ block: recovered }]))
      .step(after(log));

    const result = await run(flowOf("one-rescued", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["only:threw", `after:{"verdict":"ship"}`]);
    expect(result.named("throws-only")[0]?.status).toBe("failed");
  });

  it("in a .handler(), throws from hook() after one warn, so the handler decides", async () => {
    const log: string[] = [];
    const each = reviewed.handler({
      name: "each",
      execute: async (input, _ctx, { fills, hook }) => {
        for (const fill of fills) await hook(fill, input);
        return input;
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [throwing(log, "a"), recording(log, "b")] } }).step(judge).tap(each);

    const result = await run(flowOf("handler-throws", block));

    expect(result.status).toBe("failed");
    expect(log).toEqual(["a:threw"]);
    expect(result.warns).toHaveLength(1);
  });
});

describe("resolving placements as the flow is built", () => {
  it("refuses a fill for a hook the block places nowhere, naming both", () => {
    const block = sequencer({ name: "plain", hooks: { reviewed: [recording([], "a")] } }).step(judge);
    expect(() => flowOf("unplaced-fill", block)).toThrow(/block "plain" fills hook "reviewed", but "plain" places no "reviewed" hook block/);
  });

  it("refuses two different hooks with one name", () => {
    const twin = defineHook({ name: "reviewed", inputSchema: z.any() });
    const block = sequencer({ name: "both" }).step(judge).tap(reviewed.block).tap(twin.block);
    expect(() => flowOf("two-hooks-one-name", block)).toThrow(/two hooks are named "reviewed"/);
  });

  it("refuses one hook block object placed by two blocks, since fills are looked up per placement", () => {
    const shared = reviewed.block;
    const a = sequencer({ name: "a" }).step(judge).tap(shared);
    const b = sequencer({ name: "b" }).step(judge).tap(shared);
    expect(() => flowOf("shared", sequencer({ name: "root" }).step(a).step(b))).toThrow(/hook block "reviewed" \(hook "reviewed"\) is placed by both a sequencer "(a|b)" and a sequencer "(a|b)"/);
  });

  it("names a placement for .at() by the hook block's name", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "review" })
      .step(judge)
      .tap(reviewed.block.as({ name: "first-review" }))
      .tap(reviewed.block);

    const result = await run(flowOf("at", block, [{ hook: reviewed, at: "first-review", block: recording(log, "kit") }]));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["kit:ship"]);
  });

  it("refuses a placement no build walk saw when it runs, naming it, instead of running no fills", async () => {
    const settle = reviewed.handler({ name: "settle", execute: (input) => input });
    // An `.as()` copy is a block of its own; this one keeps the route's name,
    // so the router accepts it, but no build walk saw it.
    const pick = router({ name: "pick", inputSchema: z.any(), routes: [settle] as never, execute: () => settle.as({ description: "a copy" }) as never });

    const result = await run(flowOf("unreached", sequencer({ name: "root" }).step(judge).step(pick)));

    expect(result.status).toBe("failed");
    expect(result.error?.message).toMatch(/Hook block "settle" ran, but it was not reachable when flow "unreached" was built/);
  });

  it("runs no fills in a flow instance defineFlow did not build", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "review", hooks: { reviewed: [recording(log, "a")] } }).step(judge).tap(reviewed.block);
    const { hookFills: _resolved, ...built } = flowOf("not-defined", block) as { hookFills?: unknown };

    const result = await run(built as never);

    expect(result.status).toBe("completed");
    expect(log).toEqual([]);
  });
});

describe("the retired forms", () => {
  it("refuses a sequencer's .hook() by name, naming h.block", () => {
    expect(() => (sequencer({ name: "old" }).step(judge) as unknown as { hook(h: unknown): unknown }).hook(reviewed)).toThrow( // retired-name-refusal
      /\.hook\(\) was removed.*h\.block/
    );
  });

  it("refuses a handler's declares by name, naming h.handler()", () => {
    expect(() => handler({ name: "old", inputSchema: z.any(), declares: [reviewed], execute: () => ({}) } as never)).toThrow( // retired-name-refusal
      /declares was removed.*h\.handler\(\{ execute/
    );
  });

  it("refuses ctx.hook() by name, naming h.handler()", async () => { // retired-name-refusal
    const old = handler({
      name: "old",
      inputSchema: z.any(),
      execute: async (_input, ctx) => {
        await (ctx as unknown as { hook(h: unknown, v: unknown): Promise<void> }).hook(reviewed, { verdict: "x" }); // retired-name-refusal
        return {};
      }
    });

    const result = await run(flowOf("ctx-hook", old));

    expect(result.status).toBe("failed");
    expect(result.error?.message).toMatch(/ctx\.hook\(\) was removed.*h\.handler\(\{ execute/);
  });
});
