// FIX-2879 D3; epic FIX-2876 ER-5, ER-10.
/**
 * *Code with*: the user's pick of coder and model, held on their
 * conversation as the harness kit's `codeWith` session field, and the one
 * source of a coding task's run settings outside a coding run.
 *
 * Why it matters: the pick is the user's, so only their own request writes
 * it, and only a coder the app has and a model that coder lists; a task filed
 * from the conversation, or from a session that conversation's work opened,
 * runs on the conversation's current pick, whatever the filer's tool call
 * names. A pick that can't be traced to a user's conversation files nothing.
 *
 * Graded on the stored session and tasks, through the router a client
 * uses, and on the filler's own seam for sessions a user never writes to.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { defineSessionBoard, filingConversationBoard, workerConfigSchema, workerFlow, workerTaskEntry, type WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { filingSessionIdOf } from "@flow-state-dev/workforce/internal";
import type { Harness, HarnessModelList } from "@flow-state-dev/core/harness";
import { z } from "zod";
import { scriptedHarness } from "../src/scripted-harness";
import { harnesses } from "../src/kit";
import { resolveCoderModes } from "../src/kit/coder-modes";
import { codingTaskInput } from "../src/kit/coding-task-input";
import { instructedPick } from "../src/kit/code-with";
import { workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

/** Lead files coding work on one coder that names no harness, so nothing but the server picks it. */
function team(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-code-with-")), "workforce");
  dirs.push(dirname(dir));
  const files: Record<string, string> = {
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n"),
    "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\n"),
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const listing = (...ids: string[]): (() => Promise<HarnessModelList>) => async () => ({
  status: "models",
  models: ids.map((id, index) => ({ id, label: id.toUpperCase(), isDefault: index === 0 })),
});
const harness = (id: string, extra: Partial<Harness> = {}): Harness => ({
  id,
  label: id === "codex" ? "Codex" : "Cursor",
  agent: scriptedHarness({ stepEveryMs: 1 }).slot,
  readiness: async () => ({ ready: true }),
  pass: [],
  ...extra,
});
const workspace = localWorkspaceHost({ root: join(tmpdir(), "fsd-code-with-runs"), remotes: { allow: [] }, source: () => ({ kind: "repo", repo: tmpdir() }) });

type Filed = { ok: true; taskId: string } | { ok: false; error: string };

async function boot() {
  const state = createFlowState({
    kits: [harnesses({ workspace, defaultHarness: "codex" }), workforce()], folders: workforceFolders(team()),
    fill: {
      [harnesses.slots.harnesses]: [
        harness("codex", { defaultModel: "gpt-6-luna", models: listing("gpt-6-luna", "gpt-6") }),
        harness("cursor", { models: listing("composer-2", "grok-5") }),
      ],
    },
    stores: { default: { primary: inMemoryStores() } },
  });
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const stores = (await state.getRuntime()).stores;
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: { path } },
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const conversation = created.body.session.id as string;
  /** Run one of the conversation's actions to its end, and answer its record. */
  const act = async (action: string, input: Record<string, unknown>, userId = "alice") => {
    const sent = await post(["agent", conversation, "actions", action], { userId, input });
    if (sent.status !== 202) return { status: sent.status, body: sent.body, record: undefined };
    for (let n = 0; n < 300 && (await stores.request.get(sent.body.request.id))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    return { status: sent.status, body: sent.body, record: await stores.request.get(sent.body.request.id) };
  };
  let filings = 0;
  /** File a held task, so nothing runs: only what the filing stored is graded. */
  const file = async (input?: Record<string, unknown>): Promise<Filed> =>
    (await act("createTask_tasks", { goal: `Skip archived rows ${(filings += 1)}`, assignee: "core.coder", held: true, ...(input === undefined ? {} : { input }) })).record?.result?.output as Filed;
  const stored = async (taskId: string) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    return Object.values(entries).map((entry) => entry.state as { id: string; input?: Record<string, unknown> }).find((task) => task.id === taskId)!;
  };
  const sessionState = async () => (await stores.session.get(conversation))?.state as Record<string, unknown>;
  const pick = (codeWith: unknown) => act("setSessionFields", { fields: { codeWith } });
  return { act, file, stored, sessionState, pick, post, conversation };
}

const filedId = (filed: Filed): string => {
  expect(filed, JSON.stringify(filed)).toMatchObject({ ok: true });
  return (filed as { taskId: string }).taskId;
};

describe("a coding task filed from the user's conversation", () => {
  it("runs on the conversation's Code with pick, harness and model, whatever the filer's input names", async () => {
    const app = await boot();
    expect((await app.pick({ harness: "cursor", model: "grok-5" })).record?.status).toBe("completed");
    const task = await app.stored(filedId(await app.file({ harness: "codex", model: "gpt-6" })));
    expect(task.input).toMatchObject({ harness: "cursor", model: "grok-5" });
  });
});

describe("a pick, where it is written", () => {
  it.each([
    ["a harness the app didn't fill", { harness: "claude-code" }, /harness \\"claude-code\\" isn't one this app has; its harnesses are \\"codex\\" and \\"cursor\\"/],
    ["a model its harness doesn't list", { harness: "cursor", model: "gpt-6" }, /model gpt-6 can't be picked: harness cursor doesn't list it/],
    ["a variant its harness doesn't list", { harness: "cursor", model: { id: "grok-5", params: { effort: "max" } } }, /harness cursor doesn't list it/],
    ["a plan setting that isn't a boolean", { harness: "codex", plan: "yes" }, /boolean/],
  ])("refuses %s, and stores nothing", async (_case, codeWith, why) => {
    const app = await boot();
    const refused = await app.pick(codeWith);
    expect(refused.record?.status).toBe("failed");
    expect(JSON.stringify(refused.record)).toMatch(why);
    expect(await app.sessionState()).not.toHaveProperty("codeWith");
  });

  it("takes a harness's own default model unchecked, so a harness whose list failed still offers it", async () => {
    const app = await boot();
    expect((await app.pick({ harness: "codex", model: "gpt-6-luna" })).record?.status).toBe("completed");
    expect((await app.sessionState()).codeWith).toEqual({ harness: "codex", model: "gpt-6-luna" });
  });

  it("refuses a turn that sends a model its harness doesn't list, before the message is stored", async () => {
    const app = await boot();
    const sent = await app.act("respond", { message: "Fix the flaky test", fields: { codeWith: { harness: "codex", model: "gpt-9" } } });
    expect(sent.record?.status).toBe("failed");
    expect(JSON.stringify(sent.record)).toMatch(/Action input validation failed at \\"fields.codeWith\\": model gpt-9 can't be picked: harness codex doesn't list it/);
    expect(JSON.stringify(sent.record?.items ?? [])).not.toContain("Fix the flaky test");
    expect(await app.sessionState()).not.toHaveProperty("codeWith");
    // The same send with a model the harness lists stores its line, and its pick.
    const taken = await app.act("respond", { message: "Fix the flaky test", fields: { codeWith: { harness: "codex", model: "gpt-6" } } });
    expect(JSON.stringify(taken.record?.items ?? [])).toContain("Fix the flaky test");
    expect((await app.sessionState()).codeWith).toEqual({ harness: "codex", model: "gpt-6" });
  });
});

describe("a coding task filed from a session no user writes to", () => {
  const resolved = resolveCoderModes({}, { name: "default", instructions: () => "kit", doneWhen: { check: () => true } }, "coder");
  const declaration = codingTaskInput({ modes: resolved, defaultHarness: "codex", harnesses: ["codex", "cursor"] });
  /** `listedLineageId`: the incarnation the list finds, when the session was made again between the two reads. */
  type Peer = { state: Record<string, unknown>; lineageId: string; shown?: Record<string, unknown>; listedLineageId?: string };
  /**
   * A filing in a session whose state is `state`, under a host that reads the principal's
   * other sessions, `peers`, by id: readonly fields through `read`, and what the session
   * list shows through `list`.
   */
  const filing = (state: Record<string, unknown>, peers: Record<string, Peer>): BlockContext =>
    ({
      session: { state, identity: { id: "task-session" } },
      request: { identity: { id: "filing-request" } },
      // The board above holds no row this request works: no run above stamped one.
      resources: { at: () => ({}) },
      requestHost: {
        sessions: {
          read: async (id: string) => (peers[id] === undefined ? undefined : { flowKind: "agent", state: peers[id]!.state, lineageId: peers[id]!.lineageId }),
          list: async ({ ids }: { ids: string[] }) => ({
            sessions: ids
              .filter((id) => peers[id] !== undefined)
              .map((id) => ({ id, flowKind: "agent", lineageId: peers[id]!.listedLineageId ?? peers[id]!.lineageId, createdAt: 0, updatedAt: 0, state: { ...peers[id]!.state, ...peers[id]!.shown } })),
            more: false,
          }),
        },
      },
    }) as unknown as BlockContext;
  const fill = (ctx: BlockContext) => declaration.fill!({ ctx, at: "filing", input: {}, assignee: "core.coder", worker: { id: "core.coder", config: {} }, flow: "coder" });
  const link = (id: string, lineageId: string) => filingSessionIdOf({ identity: { id }, lineageId });

  it("runs on the root conversation's current pick, walked through every session between", async () => {
    const peers: Record<string, Peer> = {
      conversation: { state: { workerId: "core.lead" }, lineageId: "l1", shown: { codeWith: { harness: "cursor", model: "grok-5" } } },
      researcher: { state: { workerId: "core.researcher", taskId: "t1", filingSessionId: await link("conversation", "l1") }, lineageId: "l2" },
    };
    const state = { workerId: "core.helper", taskId: "t2", filingSessionId: await link("researcher", "l2") };
    expect(await fill(filing(state, peers))).toEqual({ harness: "cursor", model: "grok-5", plan: false });
  });

  // D3 step 6 holds below a coding run too: its settings choose the coder, never whether a root exists.
  it("below a coding run, refuses by name when the conversation it traces to is gone, whatever the run's settings", async () => {
    const below = { workerId: "core.researcher", taskId: "t2", filingSessionId: await link("conversation", "l1"), codingRun: { harness: "cursor", plan: true } };
    await expect(fill(filing(below, {}))).rejects.toMatchObject({ code: "no_root" });
  });

  it("with no pick on the root conversation, runs on the server default", async () => {
    const peers: Record<string, Peer> = { conversation: { state: { workerId: "core.lead" }, lineageId: "l1" } };
    const state = { workerId: "core.researcher", taskId: "t1", filingSessionId: await link("conversation", "l1") };
    expect(await fill(filing(state, peers))).toEqual({ harness: "codex", plan: false });
  });

  it.each([
    ["is gone", {}],
    ["was deleted and made again under its id", { conversation: { state: { workerId: "core.lead" }, lineageId: "l9", shown: { codeWith: { harness: "cursor" } } } }],
    [
      "was made again under its id between the link's check and the pick's read",
      { conversation: { state: { workerId: "core.lead" }, lineageId: "l1", listedLineageId: "l9", shown: { codeWith: { harness: "cursor" } } } },
    ],
  ])("refuses by name when the conversation it was filed from %s, and never falls to a default", async (_case, peers) => {
    const state = { workerId: "core.researcher", taskId: "t1", filingSessionId: await link("conversation", "l1") };
    await expect(fill(filing(state, peers as Record<string, Peer>))).rejects.toMatchObject({ code: "no_root" });
  });
});

describe("the pick the coordinator's context names", () => {
  it("is none where a filing would be refused as no_root, and a failed read is not taken for no pick", async () => {
    const at = (read: (id: string) => Promise<unknown>) =>
      ({
        session: { state: { workerId: "core.researcher", taskId: "t1", filingSessionId: "conversation~0000" }, identity: { id: "task-session" } },
        requestHost: { sessions: { read, list: async () => ({ sessions: [], more: false }) } },
      }) as unknown as BlockContext;
    expect(await instructedPick(at(async () => undefined))).toBeUndefined();
    await expect(instructedPick(at(async () => Promise.reject(new Error("store unreachable"))))).rejects.toThrow("store unreachable");
  });

  it("below a coding run, is the run's settings, as the filler writes them, and none when its conversation is gone", async () => {
    const run = { harness: "cursor", plan: true };
    const conversation = { flowKind: "agent", state: { workerId: "core.lead", codeWith: { harness: "codex" } }, lineageId: "l1" };
    const link = await filingSessionIdOf({ identity: { id: "conversation" }, lineageId: "l1" });
    const below = (found: boolean) =>
      ({
        session: { state: { workerId: "core.researcher", taskId: "t2", filingSessionId: link, codingRun: run }, identity: { id: "task-session" } },
        requestHost: {
          sessions: {
            read: async () => (found ? conversation : undefined),
            list: async () => ({ sessions: found ? [{ id: "conversation", createdAt: 0, updatedAt: 0, ...conversation }] : [], more: false }),
          },
        },
      }) as unknown as BlockContext;
    expect(await instructedPick(below(true))).toEqual(run);
    expect(await instructedPick(below(false))).toBeUndefined();
  });
});

describe("the harnesses flow's models view", () => {
  it("answers one harness's list and its own default, for a picker; a harness the app didn't fill is refused", async () => {
    const app = await boot();
    const view = (harness: string) => app.post(["harnesses", "views", "models"], { userId: "alice", input: { harness } });
    const cursor = await view("cursor");
    expect(cursor.status, JSON.stringify(cursor.body)).toBe(200);
    expect(cursor.body.output).toMatchObject({ harness: "cursor", defaultModel: null, list: { status: "models", models: [{ id: "composer-2" }, { id: "grok-5" }] } });
    expect((await view("codex")).body.output).toMatchObject({ harness: "codex", defaultModel: "gpt-6-luna" });
    const unknown = await view("claude-code");
    expect(unknown.status).not.toBe(200);
    expect(JSON.stringify(unknown.body)).toContain(`harness \\"claude-code\\" isn't one this app has`);
  });
});

// D3 step 2, end to end: a coding run's settings reach coding work filed below it through tasks
// that code nothing (a delegate's, and a step in a session of its own), off each task's stamp,
// over the conversation's pick, so delegating never widens a plan-only run.
describe("a coding task filed below a coding run", () => {
  /**
   * The delegates' flow. A turn on "run" stands in for a coding run: it writes `codingRun` on its own
   * session, as the coder flow's route does, and files "split" to `core.helper`. "split" files coding
   * work and a step for itself in a session of its own, which files coding work too. Every coding task
   * is filed held, so only what the filing stored is graded. With `raw`, the run files "split" as a coding
   * run's flow does, which keeps no board of its own: through the handle on the board its task was filed on.
   */
  const takerFlow = (raw: boolean) => (installation: WorkerInstallation) => {
    const board = defineSessionBoard({ installation, flowKind: "taker" });
    const taken = new Set<string>();
    const doorInput = z.object({ message: z.string() });
    const turn = handler({
      name: "taker-turn",
      inputSchema: doorInput,
      resources: { ...installation.resources, ...board.resources },
      execute: async (input, rawCtx) => {
        const ctx = rawCtx as unknown as BlockContext;
        await installation.resolveWorker(rawCtx, "taker");
        // The task's goal leads its message; a notice of a piece's ending wakes the turn again: take each once.
        const goal = ["run the fix", "split the fix", "step through the fix"].find((g) => input.message.includes(g));
        if (goal === undefined || taken.has(goal)) return "idle";
        taken.add(goal);
        const ref = await board.board.resolver(ctx as never);
        const code = (what: string) => ref!.createTask({ goal: what, assignee: "core.coder", held: true });
        if (goal === "run the fix") {
          await ctx.session.patchState({ codingRun: { harness: "cursor", plan: true } });
          const filing = raw ? (await filingConversationBoard(ctx))!.tasks : ref!;
          await filing.createTask({ goal: "split the fix", assignee: "core.helper" });
        } else if (goal === "split the fix") {
          await code("code from the split");
          // A step for itself is filed through the turn's own resolver, as the model's task tools file it.
          const own = await board.board.turnResolver(ctx as never);
          await own!.createTask({ goal: "step through the fix", assignee: "core.helper", session: "new" });
        } else {
          await code("code from the step");
        }
        return "done";
      },
    });
    const planned = board.planned(turn);
    return defineFlow({
      kind: "taker",
      configSchema: workerConfigSchema(),
      session: installation.session(board.sessionStateShape),
      resources: { ...installation.resources, ...board.resources },
      actions: { respond: { inputSchema: doorInput, block: planned, userMessage: (i: { message: string }) => i.message }, ...board.actions },
      internal: { actions: board.entries(planned) },
      task: { actions: { work: workerTaskEntry({ name: "taker-task", turn: planned }) } },
    } as never);
  };

  it.each([
    ["the run's own board", false],
    ["the board the run's task was filed on, as a coding run's flow files", true],
  ])("runs on the run's settings, plan included, over the conversation's pick, from a delegate and from its step, filed through %s", { timeout: 30_000 }, async (_through, raw) => {
    const dir = join(mkdtempSync(join(tmpdir(), "fsd-code-with-below-")), "workforce");
    dirs.push(dirname(dir));
    const files: Record<string, string> = {
      "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.runner\n  - core.helper\n"),
      "teams/core/workers/runner/WORKER.md": worker("Runner", "flow: taker\ndelegates:\n  - core.helper\n"),
      "teams/core/workers/helper/WORKER.md": worker("Helper", "flow: taker\ndelegates:\n  - core.coder\n"),
      "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\n"),
    };
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), body);
    }
    const state = createFlowState({
      kits: [harnesses({ workspace, defaultHarness: "codex" }), workforce()], folders: workforceFolders(dir),
      fill: {
        [harnesses.slots.harnesses]: [harness("codex", { defaultModel: "gpt-6-luna", models: listing("gpt-6-luna", "gpt-6") }), harness("cursor", { models: listing("composer-2", "grok-5") })],
        [workforce.slots.workerFlows]: { taker: workerFlow(takerFlow(raw), { roles: ["contributor", "manager"] }) },
      },
      stores: { default: { primary: inMemoryStores() } },
      // A step in a session of its own waits on a durable host.
      durable: true,
    } as never);
    states.push(state);
    await state.ready();
    const router = await state.getRouter();
    const stores = (await state.getRuntime()).stores;
    const post = async (path: string[], body: unknown) => {
      const res = await router.POST(
        new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        { params: { path } },
      );
      return { status: res.status, body: (await res.json()) as any };
    };
    const conversation = (await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } })).body.session.id as string;
    const settled = async () => {
      for (let n = 0; n < 1000; n++) {
        const open = (await stores.request.list({})).some((request: { status: string }) => request.status === "in_progress");
        if (!open) return;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    // The conversation picks a coder that writes.
    await post(["agent", conversation, "actions", "setSessionFields"], { userId: "alice", input: { fields: { codeWith: { harness: "codex" } } } });
    await settled();
    await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal: "run the fix", assignee: "core.runner" } });
    await settled();
    const sessions = (await stores.session.list({ parentage: "all" } as never)) as { id: string }[];
    const coding: Record<string, unknown> = {};
    for (const session of sessions) {
      for (const entry of Object.values(await stores.resourceState.getByPrefix("session", session.id, "tasks/"))) {
        const task = entry.state as { goal?: string; input?: Record<string, unknown> };
        if (task.goal?.startsWith("code from")) coding[task.goal] = task.input;
      }
    }
    const run = { harness: "cursor", plan: true };
    expect(coding).toMatchObject({ "code from the split": run, "code from the step": run });
  });
});
