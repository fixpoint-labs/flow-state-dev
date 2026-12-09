/**
 * A coder hired on a named harness (FIX-2486), on the real Lab.
 *
 * Asked to "hire Cursor, a new engineer that runs on the Cursor harness", the
 * Shift Coordinator hires a worker on the one `coder` flow with
 * `settings: { harness: "cursor" }`. The hire must land, the user's roster
 * must say which harness the worker runs, and the hire locks the worker to it
 * (`lock: { harness: "cursor" }`).
 *
 * Why the lock: a task's harness is the server's to fill, never the worker's,
 * since which worker a task goes to is a model's choice and text it reads can
 * steer it. So a task for a worker hired on Cursor carries the Lab's default
 * harness. Unlocked, it would quietly run on another vendor than the user
 * hired; locked, a filing that would run elsewhere is refused, naming the
 * harness, and the user is told. A filing filled with the hired harness runs
 * on it. A harness the Lab doesn't run is refused at hire, naming the ones it
 * does.
 *
 * Each harness here is a stub that answers with its own name, so which one
 * ran a task is read off the task's answer and each stub's own run log. The
 * Shift Coordinator's judgment is scripted, one tool call per step.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FlowInstance, GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { inMemoryStores, runAction } from "@flow-state-dev/engine";
import { harnessStub, type HarnessStub } from "@flow-state-dev/harness-manager";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { LIST_TASKS_ACTION } from "../src/lib/conversation-tasks";
import { connect } from "../src/lib/connection";
import { LAB_ORG_ID, LAB_USERS, openLab, type Lab } from "../teams/devteam/host.mts";
import { approveHires } from "./helpers/approve-hires";
import { createBareRemote } from "../teams/devteam/scratch-repo.mts";
import { eventually, serveLab, type ServedLab } from "./helpers/serve-lab";
import { readyHarness } from "../teams/devteam/harness.mts";

const OWNER = LAB_USERS.owner;
const STOREFRONT = { visibility: "shared", id: "storefront" } as const;
const BRIEF = { document: "teams/eng/feature-brief" };
/** The default coder's name, as the DevTeam profile starts it, and the harnesses a coder may name beside it. */
const DEFAULT = "stub";
const NAMED = ["claude-code", "codex", "cursor"] as const;

let opened: Lab | undefined;
let served: ServedLab | undefined;
afterEach(async () => {
  await served?.handle.close();
  served = undefined;
  await opened?.dispose();
  opened = undefined;
});

type ToolCall = { toolName: string; args: Record<string, unknown> };
/** Ends the turn it falls in, so the calls after it run in the next turn. */
const END_TURN = null;

/** The Shift Coordinator's judgment, one call per step; every tool output it was handed, in order. */
function scripted(calls: Array<ToolCall | typeof END_TURN>, outputs: unknown[]): ModelResolver {
  let step = 0;
  const judgment: GeneratorModel = {
    modelId: "test/judgment",
    async generate() {
      throw new Error("the owned tool loop calls generateStep");
    },
    async generateStep(options: { messages?: unknown[] }) {
      outputs.push(JSON.stringify(options.messages ?? []));
      const call = calls[step];
      step += 1;
      if (call === undefined || call === END_TURN) return { text: "Done.", finishReason: "stop" };
      return { toolCalls: [{ toolCallId: `t${step}`, ...call }], finishReason: "tool-calls" };
    },
  };
  return Object.assign(
    (_id: string, block?: string) => {
      if (block?.startsWith("coordinator-judgment")) return judgment;
      throw new Error(`no model in this test (asked for ${block ?? "a block"})`);
    },
    {
      resolveId: (id: string) => id,
      // Best fit's route: no pick, so the Shift Coordinator's judgment takes each message.
      resolveEvaluationModel: () => ({
        specificationVersion: "v4",
        provider: "test",
        modelId: "test/route",
        supportedQuestionTypes: ["choice", "score", "boolean"],
        async doEvaluate() {
          throw new Error("no route in this test");
        },
      }),
    },
  ) as unknown as ModelResolver;
}

/** A stub that answers with the harness it stands in for. */
const answering = (name: string) => harnessStub({ finalMessage: `ran on ${name}` });

/** A Lab whose default coder is `stubs[defaultHarness]`, and which runs each other stub under its name. */
async function open(model: ModelResolver, stubs: Record<string, HarnessStub>, defaultHarness: string = DEFAULT) {
  const remote = createBareRemote("hire-harness", { seed: { "README.md": "storefront\n" } });
  opened = await openLab({
    modelResolver: model,
    stores: inMemoryStores(),
    harnesses: [DEFAULT, ...NAMED].map((name) => readyHarness(stubs[name]!.slot, name)),
    defaultHarness,
    runTimeoutMs: 30_000,
    workspace: { root: mkdtempSync(join(tmpdir(), "devteam-hire-harness-")), remotes: { allow: ["file"] } },
    coderWorkerId: "eng.coder",
    inventory: true,
    projects: [{ id: STOREFRONT.id, title: "Storefront", repository: remote.url }],
  });
  served = await serveLab(opened.state);
  const workforce = createWorkforceClient(connect({ userId: OWNER.userId, baseUrl: served.baseUrl, bearerToken: OWNER.bearer }));
  return { lab: opened, workforce };
}

async function act(lab: Lab, sessionId: string, actionName: string, input: unknown) {
  const runtime = await lab.state.getRuntime();
  const result = (await runAction({
    orgId: LAB_ORG_ID,
    flow: runtime.registry.get("coordinator") as FlowInstance,
    actionName,
    input,
    userId: OWNER.userId,
    sessionId,
    stores: runtime.stores,
    runtimeConfig: runtime.runtimeConfig,
  } as never)) as { output?: any; error?: unknown; requestId?: string };
  // The user says yes to each hire the turn asks for; what the test follows is what the hire leads to.
  await approveHires(lab, result.requestId);
  return result;
}

/** A conversation with the Shift Coordinator, opened as the app opens one. */
async function conversation(lab: Lab): Promise<string> {
  const sessionId = `s-shift-coordinator-${globalThis.crypto.randomUUID()}`;
  const created = await lab.door("POST", "coordinator/sessions", {
    body: { userId: OWNER.userId, sessionId, state: { workerId: "shift-coordinator" } },
  });
  expect(created.status).toBe(201);
  return sessionId;
}

/** Wait for the conversation's only task to settle, and return its stored row, output and all. */
async function settled(lab: Lab, sessionId: string): Promise<Record<string, any>> {
  const listed = await eventually(async () => {
    const tasks = ((await act(lab, sessionId, LIST_TASKS_ACTION, {})).output?.tasks ?? []) as Array<Record<string, any>>;
    return ["completed", "errored", "cancelled", "failed"].includes(tasks[0]?.status) ? tasks[0] : undefined;
  }, "the task to settle", 30_000);
  return (Object.values(await lab.stored("sessions", "tasks/")) as Array<Record<string, any>>).find((row) => row.id === listed.id)!;
}

describe("hiring a coder on a harness (FIX-2486)", () => {
  /** What "Hire <name>, a new engineer that runs on the <name> harness" comes to, then a task for it. */
  const hireThenFile = (name: string, worker: string) => [
    { toolName: "hire", args: { id: worker, flow: "coder", description: `An engineer on ${name}.`, settings: { ...BRIEF, harness: name } } },
    { toolName: "addDelegate", args: { worker } },
    END_TURN,
    { toolName: "createTask", args: { goal: "Which file renders the cart badge?", assignee: worker, input: { project: STOREFRONT } } },
  ];

  for (const name of NAMED) {
    it(`locks a worker hired on ${name} to it, and refuses by name a task that would run elsewhere`, async () => {
      const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
      const outputs: unknown[] = [];
      const worker = `${name.replace("-", "")}-engineer`;
      const { lab, workforce } = await open(scripted(hireThenFile(name, worker), outputs), stubs);

      const id = await conversation(lab);
      expect((await act(lab, id, "respond", { message: `Hire ${name}, a new engineer that runs on the ${name} harness` })).error).toBeUndefined();

      // The hire landed on the coder flow, the roster says which harness the worker runs, and the hire locked it there.
      const entry = (await workforce.roster()).find((e) => e.id === worker);
      expect(entry, `the hire's tool output: ${outputs.at(-1)}`).toMatchObject({ flow: "coder", standard: false, settings: { harness: name } });
      const hired = Object.entries(await lab.stored("user", "workforce/workers/")).find(([key]) => key.endsWith(`/${worker}`))?.[1] as { settings?: Record<string, unknown> } | undefined;
      expect(hired?.settings, JSON.stringify(hired)).toMatchObject({ harness: name, lock: { harness: name } });

      // A task for it carries the Lab's default harness: refused at filing, naming both, and nothing runs anywhere.
      expect((await act(lab, id, "respond", { message: `have ${worker} find the cart badge` })).error).toBeUndefined();
      expect(String(outputs.at(-1))).toContain(`always runs with harness ${name}; this task asked for ${DEFAULT}.`);
      expect((Object.values(await lab.stored("user", "tasks/")) as Array<Record<string, any>>).filter((task) => task.assignee === worker)).toEqual([]);
      for (const stub of [DEFAULT, ...NAMED]) expect(stubs[stub]!.runs, stub).toHaveLength(0);
    }, 120_000);

    it(`runs a task for a worker hired on ${name} on it, when the task is filled with ${name}`, async () => {
      const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
      const outputs: unknown[] = [];
      const worker = `${name.replace("-", "")}-engineer`;
      // A Lab whose default is the hired harness, so the server fills a task for it with that one.
      const { lab } = await open(scripted(hireThenFile(name, worker), outputs), stubs, name);

      const id = await conversation(lab);
      expect((await act(lab, id, "respond", { message: `Hire ${name}, a new engineer that runs on the ${name} harness` })).error).toBeUndefined();
      expect((await act(lab, id, "respond", { message: `have ${worker} find the cart badge` })).error).toBeUndefined();
      const task = await settled(lab, id);
      expect(task.status, JSON.stringify(task.lastError ?? task.error ?? outputs.at(-1) ?? null)).toBe("completed");
      expect(task.assignee).toBe(worker);
      expect(task.output?.answer).toBe(`ran on ${name}`);
      expect(stubs[name]!.runs).toHaveLength(1);
      for (const other of [DEFAULT, ...NAMED].filter((n) => n !== name)) expect(stubs[other]!.runs, other).toHaveLength(0);
    }, 120_000);
  }

  it("runs a coder that names no harness on the Lab's default coder", async () => {
    const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
    const { lab } = await open(
      scripted([{ toolName: "createTask", args: { goal: "Which file renders the cart badge?", assignee: "eng.coder", input: { project: STOREFRONT } } }], []),
      stubs,
    );
    const id = await conversation(lab);
    expect((await act(lab, id, "respond", { message: "have the coder find the cart badge" })).error).toBeUndefined();
    const task = await settled(lab, id);
    expect(task.status, JSON.stringify(task.lastError ?? task.error ?? null)).toBe("completed");
    expect(task.output?.answer).toBe(`ran on ${DEFAULT}`);
    for (const other of NAMED) expect(stubs[other]!.runs, other).toHaveLength(0);
  }, 120_000);

  /**
   * A coder hired on cursor, then edited to run on codex, in a Lab whose default (what the server
   * fills a task with) is `defaultHarness`; and what filing a task for it did.
   */
  async function editedToCodex(defaultHarness: string) {
    const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
    const outputs: unknown[] = [];
    const worker = "moved-engineer";
    const { lab, workforce } = await open(
      scripted(
        [
          { toolName: "addDelegate", args: { worker } },
          END_TURN,
          { toolName: "createTask", args: { goal: "Which file renders the cart badge?", assignee: worker, input: { project: STOREFRONT } } },
        ],
        outputs,
      ),
      stubs,
      defaultHarness,
    );
    await workforce.hire({ id: worker, flow: "coder", description: "An engineer.", settings: { ...BRIEF, harness: "cursor" } });
    await workforce.edit({ id: worker, settingsPatch: { harness: "codex" } });
    const hired = Object.entries(await lab.stored("user", "workforce/workers/")).find(([key]) => key.endsWith(`/${worker}`))?.[1] as { settings?: Record<string, unknown> } | undefined;
    const id = await conversation(lab);
    expect((await act(lab, id, "respond", { message: `Add ${worker} to the team` })).error).toBeUndefined();
    expect((await act(lab, id, "respond", { message: `have ${worker} find the cart badge` })).error).toBeUndefined();
    return { lab, id, stubs, outputs, worker, settings: hired?.settings };
  }

  it("moves an edited coder's lock with its harness, and runs a task filled with the new one on it", async () => {
    const { lab, id, stubs, outputs, worker, settings } = await editedToCodex("codex");
    expect(settings).toMatchObject({ harness: "codex", lock: { harness: "codex" } });
    const task = await settled(lab, id);
    expect(task.status, JSON.stringify(task.lastError ?? task.error ?? outputs.at(-1) ?? null)).toBe("completed");
    expect(task.assignee).toBe(worker);
    expect(task.output?.answer).toBe("ran on codex");
    for (const other of [DEFAULT, "claude-code", "cursor"]) expect(stubs[other]!.runs, other).toHaveLength(0);
  }, 120_000);

  it("refuses by name a task for an edited coder filled with the harness it was hired on", async () => {
    const { lab, stubs, outputs, worker, settings } = await editedToCodex("cursor");
    expect(settings).toMatchObject({ harness: "codex", lock: { harness: "codex" } });
    expect(String(outputs.at(-1))).toContain("always runs with harness codex; this task asked for cursor.");
    expect((Object.values(await lab.stored("user", "tasks/")) as Array<Record<string, any>>).filter((task) => task.assignee === worker)).toEqual([]);
    for (const stub of [DEFAULT, ...NAMED]) expect(stubs[stub]!.runs, stub).toHaveLength(0);
  }, 120_000);

  it("leaves a standard coder's edited copy unlocked: its task runs on the harness the task was filled with", async () => {
    const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
    const { lab, workforce } = await open(
      scripted([{ toolName: "createTask", args: { goal: "Which file renders the cart badge?", assignee: "eng.coder", input: { project: STOREFRONT } } }], []),
      stubs,
    );
    // The user's copy of the Lab's own coder, edited to name another harness.
    await workforce.edit({ id: "eng.coder", settingsPatch: { harness: "cursor" } });
    const id = await conversation(lab);
    expect((await act(lab, id, "respond", { message: "have the coder find the cart badge" })).error).toBeUndefined();
    const task = await settled(lab, id);
    expect(task.status, JSON.stringify(task.lastError ?? task.error ?? null)).toBe("completed");
    expect(task.output?.answer).toBe(`ran on ${DEFAULT}`);
  }, 120_000);

  /**
   * A user's own assignment, from the board: the `createTask_tasks` action, no model involved.
   * is the pick, so a coder hired on a harness runs on it; a model's filing (above)
   * keeps being refused.
   */
  async function assignedByUser(assignee: (workforce: Awaited<ReturnType<typeof open>>["workforce"]) => Promise<string>, codeWith?: string) {
    const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
    const { lab, workforce } = await open(scripted([], []), stubs);
    const worker = await assignee(workforce);
    const id = await conversation(lab);
    await workforce.addDelegate(id, worker, "Takes the cart work.");
    if (codeWith !== undefined) await workforce.setSessionFields(id, { codeWith: { harness: codeWith } });
    const filed = await act(lab, id, "createTask_tasks", { goal: "Which file renders the cart badge?", assignee: worker, input: { project: STOREFRONT } });
    expect(filed.output, JSON.stringify(filed.output ?? String(filed.error))).toMatchObject({ ok: true });
    return { task: await settled(lab, id), stubs, worker };
  }

  it("runs a user's task for a coder hired on cursor on cursor, in a Lab whose default is another", async () => {
    const { task, stubs, worker } = await assignedByUser(async (workforce) => {
      await workforce.hire({ id: "cursor-engineer", flow: "coder", description: "An engineer on cursor.", settings: { ...BRIEF, harness: "cursor" } });
      return "cursor-engineer";
    });
    expect(task.status, JSON.stringify(task.lastError ?? task.error ?? null)).toBe("completed");
    expect(task.assignee).toBe(worker);
    expect(task.output?.answer).toBe("ran on cursor");
    for (const other of [DEFAULT, "claude-code", "codex"]) expect(stubs[other]!.runs, other).toHaveLength(0);
  }, 120_000);

  it("runs a user's task for a coder hired on cursor on cursor over the conversation's Code with pick", async () => {
    const { task, stubs } = await assignedByUser(async (workforce) => {
      await workforce.hire({ id: "cursor-engineer", flow: "coder", description: "An engineer on cursor.", settings: { ...BRIEF, harness: "cursor" } });
      return "cursor-engineer";
    }, "codex");
    expect(task.status, JSON.stringify(task.lastError ?? task.error ?? null)).toBe("completed");
    expect(task.output?.answer).toBe("ran on cursor");
    for (const other of [DEFAULT, "claude-code", "codex"]) expect(stubs[other]!.runs, other).toHaveLength(0);
  }, 120_000);

  it("runs a user's task for a coder that names no harness on the Lab's default", async () => {
    const { task, stubs } = await assignedByUser(async (workforce) => {
      await workforce.hire({ id: "plain-engineer", flow: "coder", description: "An engineer.", settings: BRIEF });
      return "plain-engineer";
    });
    expect(task.status, JSON.stringify(task.lastError ?? task.error ?? null)).toBe("completed");
    expect(task.output?.answer).toBe(`ran on ${DEFAULT}`);
    for (const other of NAMED) expect(stubs[other]!.runs, other).toHaveLength(0);
  }, 120_000);

  it("refuses a harness the Lab doesn't run, naming the ones it does, and writes nothing", async () => {
    const stubs = Object.fromEntries([DEFAULT, ...NAMED].map((n) => [n, answering(n)]));
    const { workforce } = await open(scripted([], []), stubs);
    // The kit's own refusal: exactly the ids the coder runs on, which are the readiness view's rows.
    await expect(
      workforce.hire({ id: "windsurf", flow: "coder", settings: { ...BRIEF, harness: "windsurf" } }),
    ).rejects.toThrow(/"harness": Invalid enum value. Expected 'stub' \| 'claude-code' \| 'codex' \| 'cursor', received 'windsurf'/);
    expect((await workforce.roster()).some((e) => e.id === "windsurf")).toBe(false);
  }, 60_000);
});
