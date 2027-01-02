// FIX-3540; FIX-2539 D2.
/**
 * Every conversation worker on a flow that carries the routines mixin holds
 * the four routine tools, whatever its own file picks or fences: a worker that
 * picks another mixin's preset, one with a `tools:` line that names other
 * tools, and one whose line names nothing.
 *
 * Why it matters: a user asks the worker they are talking to for work that runs
 * on its own, and an event routine is heard in the session that saved it. A
 * worker that has to opt in tells the user it can't schedule, and another worker
 * saves the routine for it, acting through the wrong conversation.
 *
 * And only on a turn the user started: a routine runs as the user, so text a
 * worker reads on a task, a delivery or another worker's message must not make
 * one. On those turns the worker still lists its own, and nothing else.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { MockGeneratorInstance } from "@flow-state-dev/testing";
import { bootBoardHost, boardWorkers, messageOf, type BoardHost } from "./conversation-board-harness";
import { createRoutinesMixin } from "../src/routines";
import { ROUTINE_VERBS } from "../src/routines/keys";
import { workerRoutineVerbs } from "../src/routines/routines";
import { createWorkerInstallation } from "../src/workers/installation";
import { hireWorkforce } from "../src/workers/register";
import { defineAgentWorkerFlow } from "../src/agent-worker-flow";

const VERBS = Object.values(ROUTINE_VERBS).sort();

type Listed = { id: string; worker: string; paused: boolean; madeBy?: { by: string; worker?: string } };

function lastUser(messages: Array<{ role: string; content: unknown }>): string {
  const content = [...messages].reverse().find((m) => m.role === "user")?.content;
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? "").join("") : "";
}

/** What each tool call a scripted turn made came back with. */
let results: Array<{ toolName?: string; result?: unknown }> = [];

/**
 * A turn whose message holds `call <tool> <json>` (at the line's end, else up to ` end`) calls it for real, then
 * answers `done`; any other turn answers `ok`. A task's turn reads the goal in its message the same way.
 */
function scripted(name: string): MockGeneratorInstance {
  return {
    name,
    calls: [],
    reset: () => undefined,
    next: (messages: Array<{ role: string; content: unknown }>, state: { toolResults: unknown[] }) => {
      if (state.toolResults.length > 0) {
        results.push(...(state.toolResults as typeof results));
        return { text: "done" };
      }
      if (messages.at(-1)?.role === "tool") return { text: "ok" };
      const found = /call (\S+) (\{.*\})$/.exec(lastUser(messages)) ?? /call (\S+) (\{.*?\}) end/.exec(lastUser(messages));
      if (found === null) return { text: "ok" };
      return { toolCalls: [{ toolCallId: "c0", toolName: found[1]!, args: JSON.parse(found[2]!) }] };
    }
  } as unknown as MockGeneratorInstance;
}

let host: BoardHost | undefined;
let offered: string[][] = [];
/** Each agent turn's last user message, beside `offered`. */
let users: string[] = [];

afterEach(async () => {
  await host?.dispose();
  host = undefined;
});

function boot() {
  offered = [];
  users = [];
  results = [];
  host = bootBoardHost({
    standard: [
      ...boardWorkers({ lead: { delegates: ["eng.tasker", "nora"] } }),
      // Names the mixin with no preset, and writes no `tools:` line.
      { id: "picks", declared: { description: "Picks a preset.", mixins: { routines: [] } }, body: "", skills: [] },
      { id: "nora", declared: { description: "No tools line." }, body: "", skills: [] },
      { id: "fenced", declared: { description: "An empty tools line.", tools: [] }, body: "", skills: [] }
    ],
    agentAnswer: scripted("agent-answer"),
    judgment: scripted("coordinator-judgment"),
    // As the workforce kit installs it on every flow it builds.
    agentUses: (installation) => [createRoutinesMixin(installation)],
    hire: { routines: {} },
    observeTools: (block, names, input) => {
      if (block === "agent-answer") offered.push([...names]);
      if (block === "agent-answer") users.push(lastUser((input as { messages: Array<{ role: string; content: unknown }> }).messages));
    }
  });
  return host;
}

async function say(h: BoardHost, userId: string, worker: string, message: string) {
  const sessionId = `talk-${userId}-${worker}`;
  const created = await h.create(userId, "agent", { sessionId, state: { workerId: worker } });
  if (created.status !== 201 && created.status !== 200) throw new Error(`create failed: ${JSON.stringify(created.body)}`);
  const turn = await h.act(userId, sessionId, "respond", { message }, "agent");
  expect(turn.error, messageOf(turn.error)).toBeUndefined();
  return turn;
}

const routinesOf = async (h: BoardHost, userId: string) =>
  ((await h.act(userId, `roster-${userId}`, "listRoutines", {}, "roster")).output as { routines: Listed[] }).routines;

describe("every conversation worker holds the routine tools", () => {
  it.each(["picks", "nora", "fenced"])("offers all four to %s, whatever its file picks or fences", async (worker) => {
    const h = boot();
    await say(h, "alice", worker, "hello");
    expect(offered.length).toBeGreaterThan(0);
    expect(offered[0]!.filter((name) => VERBS.includes(name)).sort()).toEqual(VERBS);
  });

  it("saves a clock routine that files on the worker's own board, lists for the user with the worker as its maker, and pauses from the roster", async () => {
    const h = boot();
    const save = { name: "nightly", trigger: { clock: { cron: "0 2 * * *" } }, task: { goal: "Check the open issues" } };
    await say(h, "alice", "fenced", `call ${ROUTINE_VERBS.save} ${JSON.stringify(save)}`);
    expect(await routinesOf(h, "alice")).toEqual([
      expect.objectContaining({ id: "clock:nightly", worker: "fenced", paused: false, madeBy: { by: "worker", worker: "fenced" } })
    ]);
    expect(await routinesOf(h, "bob")).toEqual([]);
    const paused = await h.act("alice", "roster-alice", "pauseRoutine", { id: "clock:nightly", paused: true }, "roster");
    expect(paused.output).toMatchObject({ ok: true, routine: { paused: true } });
  });

  // The tools are controls, not catalog entries: a file still naming one would read as a grant it isn't.
  it("refuses, at the mint, a tools: line that names a routine tool", () => {
    let flows: Record<string, unknown> = {};
    const installation = createWorkerInstallation({
      standardWorkers: [{ id: "desk.names", declared: { tools: [ROUTINE_VERBS.save] }, body: "" }],
      workerFlows: () => flows as never
    });
    flows = { agent: defineAgentWorkerFlow({ installation, uses: [createRoutinesMixin(installation)] }) };
    expect(() => hireWorkforce(installation)).toThrow(/worker "desk\.names"[\s\S]*names tool "saveRoutine", which nothing registers/);
  });

  it("still gives a worker only its own routines: another worker's is not yours", async () => {
    const h = boot();
    const save = { name: "nightly", trigger: { clock: { cron: "0 2 * * *" } }, task: { goal: "Check the open issues" } };
    await say(h, "alice", "nora", `call ${ROUTINE_VERBS.save} ${JSON.stringify(save)}`);
    await say(h, "alice", "fenced", `call ${ROUTINE_VERBS.delete} ${JSON.stringify({ id: "clock:nightly" })}`);
    expect(await routinesOf(h, "alice")).toEqual([expect.objectContaining({ id: "clock:nightly", worker: "nora" })]);
  });
});

const nightly = { name: "nightly", trigger: { clock: { cron: "0 2 * * *" } }, task: { goal: "Check the open issues" } };

describe("a worker changes routines only on a turn the user started", () => {
  it("offers only the list on a task another worker filed, and saves nothing when that task asks for a routine", async () => {
    const h = boot();
    const conversation = await h.conversation("alice", "lead");
    const goal = `call ${ROUTINE_VERBS.save} ${JSON.stringify(nightly)} end`;
    const filed = await h.act("alice", conversation, "respond", { message: `call createTask ${JSON.stringify({ assignee: "nora", goal })}` });
    expect(filed.error, messageOf(filed.error)).toBeUndefined();
    await h.settled();
    const task = offered.find((_names, n) => users[n]!.includes("Check the open issues"));
    expect(task).toBeDefined();
    expect(task!.filter((name) => VERBS.includes(name))).toEqual([ROUTINE_VERBS.list]);
    expect(await routinesOf(h, "alice")).toEqual([]);
  });

  it("refuses a save, pause or delete called by name on a turn the user didn't start, and writes nothing", async () => {
    const verbs = workerRoutineVerbs(createWorkerInstallation({}));
    const writes: string[] = [];
    const schedules = {
      list: async () => [],
      getOptional: async () => {
        writes.push("read");
        return undefined;
      },
      getOrCreate: async () => {
        writes.push("write");
        throw new Error("no write should be attempted");
      },
      create: async () => {
        writes.push("write");
        throw new Error("no write should be attempted");
      }
    };
    // A task's, a delivery's or a fire's turn: the worker is known, but no user's-turn mark is on the request.
    const ctx = { session: { identity: { id: "task-session", userId: "alice", orgId: "org" }, state: { workerId: "nora" } }, request: { state: {} }, resources: { schedules } };
    const run = (block: unknown, input: unknown) => (block as { config: { execute: (i: unknown, c: unknown) => Promise<unknown> } }).config.execute(input, ctx);
    for (const [block, input] of [
      [verbs.saveRoutine, nightly],
      [verbs.pauseRoutine, { id: "clock:nightly", paused: true }],
      [verbs.deleteRoutine, { id: "clock:nightly" }]
    ] as const) {
      expect(await run(block, input)).toEqual({ ok: false, error: expect.stringMatching(/^not_your_turn/) });
    }
    expect(writes).toEqual([]);
  });

  it("lists on a task turn only the routines that act through that worker", async () => {
    const h = boot();
    await say(h, "alice", "nora", `call ${ROUTINE_VERBS.save} ${JSON.stringify(nightly)}`);
    await say(h, "alice", "fenced", `call ${ROUTINE_VERBS.save} ${JSON.stringify({ ...nightly, name: "weekly" })}`);
    results = [];
    const conversation = await h.conversation("alice", "lead");
    const goal = `call ${ROUTINE_VERBS.list} {} end`;
    const filed = await h.act("alice", conversation, "respond", { message: `call createTask ${JSON.stringify({ assignee: "nora", goal })}` });
    expect(filed.error, messageOf(filed.error)).toBeUndefined();
    await h.settled();
    const listed = results.find((r) => r.toolName === ROUTINE_VERBS.list)?.result as { routines: Listed[] } | undefined;
    expect(listed?.routines.map((r) => r.id)).toEqual(["clock:nightly"]);
  });
});
