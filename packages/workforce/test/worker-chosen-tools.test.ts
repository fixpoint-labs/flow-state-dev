/**
 * What a worker with no `tools:` line can call: the tools of the capability
 * presets its own file picked. A written `tools:` line stays the whole grant.
 *
 * Graded on the tool list the MODEL was offered, read off a recording model
 * resolver with the real generator running. The settings a worker parsed to are
 * a neighbour of that claim, not the claim: the framework re-merges a block's
 * declarations, and a check on the map passed in has passed before while the
 * built worker disagreed.
 *
 * Every "offered nothing" assertion sits beside a check that the model was
 * reached at all, because an empty list is evidence only if something looked.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineCapability, handler } from "@flow-state-dev/core";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { executeBlock } from "@flow-state-dev/engine";
import { createTestContext } from "@flow-state-dev/testing";
import { AGENT_FLOW, defineAgentWorkerFlow } from "../src/agent-worker-flow";
import { mintWorkers, type HireOptions } from "../src/hire";
import type { WorkerManifest } from "../src/manifest";
import { RULE_TOOLS } from "../src/standing-rules/keys";
import { errorText } from "@flow-state-dev/core/helpers";

const OFFERED_ON_EVERY_USER_TURN = new Set<string>(Object.values(RULE_TOOLS));

/** A named tool that does nothing; the checks read whether it was OFFERED. */
function tool(name: string) {
  return handler({
    name,
    description: `The ${name} tool.`,
    inputSchema: z.object({}),
    outputSchema: z.object({ ok: z.boolean() }),
    execute: () => ({ ok: true })
  });
}

const lookup = tool("lookup");
const ledger = tool("ledger");
const ownBlock = tool("own-block");

const ping = tool("ping");
const dial = tool("dial");
const scan = tool("scan");

/** A capability whose one tool-bearing preset is ON by default for the worker flow. */
const radar = defineCapability({
  name: "radar",
  presets: {
    sweep: { context: ["SWEEP-7731"], tools: [scan] },
    quiet: { context: ["QUIET-2210"] },
    default: ["sweep"]
  }
});

/** A preset whose tools are a function, resolved per turn rather than listed. */
const phone = defineCapability({
  name: "phone",
  presets: {
    line: { context: ["LINE-3380"], tools: () => [dial] },
    default: []
  }
});

/** A preset carrying a CONTROL, which no `tools:` line governs. */
const dispatch = defineCapability({
  name: "dispatch",
  presets: {
    radio: { context: ["RADIO-5517"], controlTools: [ping] },
    default: []
  }
});

/** One tool-bearing preset, off by default: the shape a team's own capability has. */
const fieldwork = defineCapability({
  name: "fieldwork",
  presets: {
    survey: { context: ["SURVEY-1902"], tools: [lookup] },
    notes: { context: ["NOTES-4410"] },
    default: []
  }
});

function record(over: Partial<WorkerManifest> & { id: string }): WorkerManifest {
  return { declared: {}, body: "", ...over };
}

/** Hire a roster and address the workers by id — never by position. */
function hire(
  manifests: WorkerManifest[],
  flows: HireOptions["workerFlows"],
  workerBlocks?: HireOptions["workerBlocks"]
): (id: string) => FlowInstance {
  const workers = mintWorkers(manifests, { workerFlows: flows, ...(workerBlocks ? { workerBlocks } : {}) });
  return (id) => {
    const worker = workers.find((candidate) => candidate.id === id);
    if (!worker) throw new Error(`no worker "${id}" in [${workers.map((s) => s.id).join(", ")}]`);
    return worker;
  };
}

/**
 * Run one real turn and return the tool names the provider was offered.
 *
 * The real generator has to run for its tools slot to resolve at all, so the
 * model is a recording resolver rather than a mocked generator. `orgId` is
 * the organization a stored row's worker is pinned to.
 */
async function offered(worker: FlowInstance, orgId = "test-org"): Promise<string[]> {
  const seen: string[] = [];
  let generateCalls = 0;
  const recording = ((): GeneratorModel => ({
    modelId: "m",
    async generate(options: { tools?: Array<{ name: string }> }) {
      generateCalls += 1;
      // The rule tools ride every user's turn as a control; they have tests of their own (FIX-1945).
      seen.push(...(options.tools ?? [])
        .filter((t) => !OFFERED_ON_EVERY_USER_TURN.has(t.name))
        .map((t) => t.name));
      return { text: "done" };
    }
  })) as unknown as ModelResolver;
  recording.resolveId = (modelId: string) => modelId;

  const runtime = await createTestContext({
    flow: { ...worker, cardinality: "singleton" },
    orgId,
    org: { state: {} },
    sessionId: `session-${worker.id}`,
    sequencerName: worker.actions.respond!.block.name,
    declaredResources: worker.actions.respond!.block.declaredResources,
    modelResolver: recording
  });

  const result = await executeBlock({
    block: worker.actions.respond.block,
    input: { message: "go" },
    ctx: runtime.ctx
  });

  if (result.error) throw result.error;
  // The control every "offered nothing" below rests on.
  expect(generateCalls).toBeGreaterThan(0);
  return seen.sort();
}

describe("a worker with no `tools:` line can call what its file picked", () => {
  it("offers a picked preset's tools to a worker that wrote no `tools:` line (BR-4)", async () => {
    const worker = hire(
      [
        record({ id: "eng.surveyor", declared: { capabilities: { fieldwork: ["survey"] } } }),
        record({ id: "eng.ghost" })
      ],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork] }) }
    );

    expect(await offered(worker("eng.surveyor"))).toEqual(["lookup"]);
    // The sibling picked nothing, so it gains nothing.
    expect(await offered(worker("eng.ghost"))).toEqual([]);
  });
});

describe("a written `tools:` line is the whole grant", () => {
  // The case the flag exists for. The hire moves a name that resolved to the
  // worker's own folder out of `tools` and onto its own blocks, so a worker
  // listing ONLY its own blocks reaches the worker flow with an empty catalog list.
  // That list must still read as written, or the worker gains its presets'
  // tools because of where its one tool happened to live.
  it("gives a worker listing only its own block exactly that block, whatever it picked (BR-3)", async () => {
    const worker = hire(
      [
        record({
          id: "eng.builder",
          declared: { tools: ["own-block"], capabilities: { fieldwork: ["survey"] } }
        })
      ],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork] }) },
      { "eng.builder": { "own-block": ownBlock } }
    );

    expect(await offered(worker("eng.builder"))).toEqual(["own-block"]);
  });

  // An existing list-writer's reach does not change on upgrade: what it picked
  // is not added to what it listed.
  it("gives a worker that lists a catalog tool exactly that tool, whatever it picked (BR-33)", async () => {
    const worker = hire(
      [
        record({
          id: "eng.clerk",
          declared: { tools: ["ledger"], capabilities: { fieldwork: ["survey"] } }
        })
      ],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork], catalog: { ledger } }) }
    );

    expect(await offered(worker("eng.clerk"))).toEqual(["ledger"]);
  });

  it("gives a worker with `tools: []` no tool, whatever it picked (BR-5)", async () => {
    const worker = hire(
      [record({ id: "eng.mute", declared: { tools: [], capabilities: { fieldwork: ["survey"] } } })],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork] }) }
    );

    expect(await offered(worker("eng.mute"))).toEqual([]);
  });
});

describe("only what the worker's own file picked grants", () => {
  it("offers a picked preset's tools when the preset lists them as a function (BR-6)", async () => {
    const worker = hire(
      [record({ id: "eng.caller", declared: { capabilities: { phone: ["line"] } } })],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [phone] }) }
    );

    expect(await offered(worker("eng.caller"))).toEqual(["dial"]);
  });

  // The grant resolves a function-valued preset itself. The framework's own
  // capability path must not resolve it a second time only to drop the result
  // behind the fence: a resolver may be costly or have effects.
  it("resolves a function-valued picked preset once per tool resolution", async () => {
    let resolved = 0;
    const counted = defineCapability({
      name: "counted",
      presets: {
        line: {
          tools: () => {
            resolved += 1;
            return [dial];
          }
        },
        default: []
      }
    });
    const worker = hire(
      [record({ id: "eng.counter", declared: { capabilities: { counted: ["line"] } } })],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [counted] }) }
    );

    const before = resolved;
    expect(await offered(worker("eng.counter"))).toEqual(["dial"]);
    // One turn with a text answer is one model step, so one tool resolution.
    expect(resolved - before).toBe(1);
  });

  // The worker flow switching a preset on is the app's default, not the worker's
  // choice. A worker that picks nothing from it gains nothing — and neither
  // does one that picks a DIFFERENT preset of the same capability.
  it("offers nothing from a preset the worker flow switches on that the worker did not pick (BR-29)", async () => {
    const worker = hire(
      [
        record({ id: "eng.plain" }),
        record({ id: "eng.quiet", declared: { capabilities: { radar: ["quiet"] } } })
      ],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [radar] }) }
    );

    expect(await offered(worker("eng.plain"))).toEqual([]);
    expect(await offered(worker("eng.quiet"))).toEqual([]);
  });

  // Picking a preset that is already on is still picking it. The per-turn
  // resolver skips such a preset (its context is carried once, by the worker flow),
  // so the grant has to read the selection as written.
  it("offers a picked preset's tools even when the worker flow already switches it on (BR-31)", async () => {
    const worker = hire(
      [record({ id: "eng.watch", declared: { capabilities: { radar: ["sweep"] } } })],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [radar] }) }
    );

    expect(await offered(worker("eng.watch"))).toEqual(["scan"]);
  });

  // The off state: a worker flow carrying a tool-bearing capability, a worker that
  // picks nothing and lists nothing. Exactly what it was offered before.
  it("offers a worker that picks nothing and lists nothing no tool at all (BR-7)", async () => {
    const worker = hire([record({ id: "eng.plain", body: "Plain." })], {
      [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork, radar], catalog: { ledger } })
    });

    expect(await offered(worker("eng.plain"))).toEqual([]);
  });
});

describe("a preset's control is outside the list, with or without a line", () => {
  // The control rides the capability, not the grant, so it is offered once in
  // both cases: not added a second time by the grant, not withheld by `[]`.
  it("offers a picked preset's control once, whether the worker wrote no line or `tools: []` (BR-2, BR-5)", async () => {
    const worker = hire(
      [
        record({ id: "eng.open", declared: { capabilities: { dispatch: ["radio"] } } }),
        record({ id: "eng.shut", declared: { tools: [], capabilities: { dispatch: ["radio"] } } })
      ],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [dispatch] }) }
    );

    expect(await offered(worker("eng.open"))).toEqual(["ping"]);
    expect(await offered(worker("eng.shut"))).toEqual(["ping"]);
  });
});

describe("omitted and empty stay apart after the schema", () => {
  it("keeps an omitted `tools:` absent on the hired worker, and a written `[]` as `[]` (V1)", () => {
    const worker = hire(
      [
        record({ id: "eng.none", declared: { capabilities: { fieldwork: ["survey"] } } }),
        record({ id: "eng.empty", declared: { tools: [], capabilities: { fieldwork: ["survey"] } } }),
        record({ id: "eng.own", declared: { tools: ["own-block"] } })
      ],
      { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork] }) },
      { "eng.own": { "own-block": ownBlock } }
    );

    expect(worker("eng.none").config).not.toHaveProperty("tools");
    expect(worker("eng.empty").config).toMatchObject({ tools: [] });
    // Emptied by the hire moving its one name onto its own blocks — and still
    // a written line, not an omitted one.
    expect(worker("eng.own").config).toMatchObject({ tools: [] });
  });

  // A stored row is read the way a file is. Round-tripped through JSON, as
  // storage does, so a key written as `undefined` could not survive by accident.
});

describe("chosen tools that cannot all be granted are refused at the hire", () => {
  // A hand-built manifest can carry the key with no value; every turn reads
  // that as no line, so the check at the door must too.
  it.each([
    ["an omitted line", "eng.clash", {}],
    ["a hand-built `tools: undefined`", "eng.unset", { tools: undefined }]
  ])("refuses two picked presets whose tools share a name, naming the tool, for %s (S2)", (_case, id, extra) => {
    const other = defineCapability({
      name: "archive",
      presets: { shelf: { tools: [tool("lookup")] }, default: [] }
    });

    let message = "";
    try {
      mintWorkers(
        [
          record({
            id,
            declared: { capabilities: { fieldwork: ["survey"], archive: ["shelf"] }, ...extra }
          })
        ],
        { workerFlows: { [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork, other] }) } }
      );
    } catch (error) {
      message = errorText(error);
    }

    expect(message).toContain(`worker "${id}"`);
    expect(message).toContain('"lookup"');
    expect(message).toContain('"fieldwork"');
    expect(message).toContain('"archive"');
  });

  // The refusal is about what a worker with no line would be GRANTED. A worker
  // that writes a line is granted exactly that line, so two picked presets
  // sharing a tool name cost it nothing and it hires as it always has (BR-33).
  it("hires a worker that wrote a `tools:` line, whatever its picked presets' tools are named (BR-33)", async () => {
    const other = defineCapability({
      name: "archive",
      presets: { shelf: { tools: [tool("lookup")] }, default: [] }
    });

    const worker = hire(
      [
        record({
          id: "eng.clerk",
          declared: { tools: ["ledger"], capabilities: { fieldwork: ["survey"], archive: ["shelf"] } }
        })
      ],
      {
        [AGENT_FLOW]: defineAgentWorkerFlow({ uses: [fieldwork, other], catalog: { ledger } })
      }
    );

    expect(await offered(worker("eng.clerk"))).toEqual(["ledger"]);
  });
});
