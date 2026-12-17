// FIX-2878.
/**
 * What a coding task takes, checked at filing: the mode it runs in and the run
 * settings the server writes on it.
 *
 * Why it matters: a model writes a task's input, and text it reads can name a
 * coder or the work to do. So the filer picks the mode, inside the set the app
 * registered and its required input, and never the harness: whatever it sends
 * there is dropped, and the server writes the filing run's settings, or the
 * kit's default outside any run, on whatever worker the model chose. A worker's
 * `lock:` refuses a task that differs on a locked field by name, and an old
 * feature marker is refused on any write, never translated into another mode.
 *
 * Graded on the stored row and the filing tool's refusal, through the router a
 * client files with; the decide-once rule on the hook it runs in.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness } from "@flow-state-dev/core/harness";
import type { CompletionRunContext, PromptRunContext } from "../src/manager";
import { scriptedHarness } from "../src/scripted-harness";
import { seedRepo, workforceFolders } from "./fixtures";
import { harnesses } from "../src/kit";
import { resolveCoderModes } from "../src/kit/coder-modes";
import { isCheckedCodingTask } from "../src/kit";
import { codingTaskInput, noteRunSettings, taskLockProblem, trustedCodingInput } from "../src/kit/coding-task-input";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

/**
 * Lead files; Solo has one delegate, which a filing naming no worker goes to. `coder` is a
 * role-specific coder whose own harness is not the default; two workers carry a lock.
 */
function team(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-coding-task-input-")), "workforce");
  dirs.push(dirname(dir));
  const files: Record<string, string> = {
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n  - core.explainer\n  - core.planner\n  - core.locked-to-codex\n  - core.reasoner\n  - core.drafter\n  - core.sketcher\n"),
    "teams/core/workers/solo/WORKER.md": worker("Solo", "delegates:\n  - core.coder\n"),
    "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\nharness: cursor\n"),
    "teams/core/workers/explainer/WORKER.md": worker("Explainer", "flow: coder\nlock:\n  mode: answer\n"),
    "teams/core/workers/planner/WORKER.md": worker("Planner", "flow: coder\nharness: cursor\nlock:\n  harness: cursor\n"),
    "teams/core/workers/locked-to-codex/WORKER.md": worker("Locked to codex", "flow: coder\nlock:\n  harness: codex\n"),
    "teams/core/workers/reasoner/WORKER.md": worker("Reasoner", "flow: coder\nlock:\n  model:\n    id: grok-5\n    params:\n      effort: high\n"),
    "teams/core/workers/drafter/WORKER.md": worker("Drafter", "flow: coder\nlock:\n  plan: true\n"),
    "teams/core/workers/sketcher/WORKER.md": worker("Sketcher", "flow: coder\nlock:\n  harness: cursor\n  plan: true\n"),
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const harness = (id: string, extra: Partial<Harness> = {}): Harness => ({ ...extra, id, label: id, agent: scriptedHarness({ stepEveryMs: 1 }).slot, readiness: async () => ({ ready: true }), pass: [] });
const workspace = localWorkspaceHost({ root: join(tmpdir(), "fsd-coding-task-input-runs"), remotes: { allow: [] }, source: () => ({ kind: "repo", repo: tmpdir() }) });
const brief = (text: string) => (_run: PromptRunContext) => text;
const finished = (run: CompletionRunContext) => run.stopReport === "finished";
/** Shift Manager's two modes: `implement` needs its issue, and `answer` is the default. */
const shiftManager = {
  modes: {
    implement: { instructions: brief("implement"), doneWhen: finished, requires: ["issue" as const] },
    answer: { instructions: brief("answer"), doneWhen: finished },
  },
  defaultMode: "answer",
};

type Filed = { ok: true; taskId: string } | { ok: false; error: string };

async function boot(defaultMode = "answer", runsIn: typeof workspace = workspace, filer = "core.lead", codex: Partial<Harness> = {}, cursor: Partial<Harness> = {}) {
  const state = createFlowState({
    kits: [harnesses({ workspace: runsIn, defaultHarness: "codex", ...shiftManager, defaultMode }), workforce()], folders: workforceFolders(team()),
    fill: { [harnesses.slots.harnesses]: [harness("codex", codex), harness("cursor", cursor)] },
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
  const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: filer } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const conversation = created.body.session.id as string;
  /** Run one of the conversation's task tools, and answer what it returned. */
  const tool = async (action: string, input: Record<string, unknown>): Promise<Filed> => {
    const sent = await post(["agent", conversation, "actions", action], { userId: "alice", input });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    for (let n = 0; n < 300 && (await stores.request.get(sent.body.request.id))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    return (await stores.request.get(sent.body.request.id))?.result?.output as Filed;
  };
  /** File a held task, so nothing runs: only what the filing stored is graded. Each its own work, so none is refused as already open. */
  let filings = 0;
  const file = (assignee: string, input?: Record<string, unknown>) =>
    tool("createTask_tasks", { goal: `Skip archived rows in export ${(filings += 1)}`, assignee, held: true, ...(input === undefined ? {} : { input }) });
  const userKey = `alice:~org:${DEFAULT_ORG_ID}`;
  // The conversation's board is its own session's.
  const stored = async (taskId: string) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    return Object.values(entries).map((entry) => entry.state as { id: string; status: string; assignee?: string; input?: Record<string, unknown>; metadata?: Record<string, unknown> }).find((task) => task.id === taskId)!;
  };
  /** Write a task as an older build stored it. */
  const restore = async (taskId: string, shape: (task: Record<string, any>) => Record<string, unknown>) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    const [key, record] = Object.entries(entries).find(([, entry]) => (entry.state as { id?: string }).id === taskId)!;
    await stores.resourceState.set("session", conversation, key, shape(record.state as Record<string, any>) as never, "any");
  };
  /** The mode segment of each run record the task's run wrote. */
  const runModes = async (taskId: string) =>
    Object.entries(await stores.resourceState.getByPrefix("user", userKey, "runs/"))
      .filter(([key]) => key.includes(taskId.replace(/_/g, "-")) || key.includes(taskId))
      .map(([key, record]) => ({
        mode: key.split("/").at(-1),
        branch: (record.state as { branch?: string }).branch,
        plan: (record.state as { frozenPlan?: boolean | null }).frozenPlan,
      }));
  /** Set the conversation's *Code with* pick, as its picker does. */
  const pick = async (codeWith: Record<string, unknown>) => {
    const sent = await post(["agent", conversation, "actions", "setSessionFields"], { userId: "alice", input: { fields: { codeWith } } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    for (let n = 0; n < 300 && (await stores.request.get(sent.body.request.id))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    expect(((await stores.session.get(conversation))?.state as Record<string, unknown>).codeWith).toEqual(codeWith);
  };
  return { file, tool, stored, restore, runModes, pick };
}

const filedId = (filed: Filed): string => {
  expect(filed, JSON.stringify(filed)).toMatchObject({ ok: true });
  return (filed as { taskId: string }).taskId;
};
const refusal = (filed: Filed): string => {
  expect(filed, JSON.stringify(filed)).toMatchObject({ ok: false });
  return (filed as { error: string }).error;
};

describe("a coding task's mode, at filing", () => {
  it("writes the app's default mode on a task that names none, and keeps one it names", async () => {
    const app = await boot();
    expect((await app.stored(filedId(await app.file("core.coder")))).input).toMatchObject({ mode: "answer" });
    const named = await app.stored(filedId(await app.file("core.coder", { mode: "implement", issue: "FIX-2165" })));
    expect(named.input).toMatchObject({ mode: "implement", issue: "FIX-2165" });
  });

  it("refuses a mode the app doesn't register, an inherited key included, naming the modes it has", async () => {
    const app = await boot();
    for (const mode of ["review", "constructor", "toString"]) {
      const error = refusal(await app.file("core.coder", { mode }));
      expect(error).toMatch(new RegExp(`^mode_unknown: this app has no mode "${mode}"\\. Its modes are "implement" and "answer"\\.`));
      expect(error).toContain("Nothing was filed.");
    }
  });

  it("refuses implement with no issue, naming the field and the mode that needs none, and never files it as an answer", async () => {
    const app = await boot();
    const error = refusal(await app.file("core.coder", { mode: "implement" }));
    expect(error).toContain('mode_needs_input: mode "implement" needs "issue", and this task has none. Name it, or file it in mode "answer".');
  });

  it("checks the mode's required input on the resolved mode: with an implement default, a task naming no mode needs its issue", async () => {
    const app = await boot("implement");
    expect(refusal(await app.file("core.coder"))).toContain('mode "implement" needs "issue"');
    expect((await app.stored(filedId(await app.file("core.coder", { issue: "FIX-2165" })))).input).toMatchObject({ mode: "implement" });
  });

  it("refuses an issue that isn't a tracker issue, saying what one is", async () => {
    const app = await boot();
    expect(refusal(await app.file("core.coder", { issue: "Typo in first line" }))).toMatch(/^issue_malformed: issue "Typo in first line" isn't a tracker issue\. An issue is a tracker key such as ENG-142/);
  });

  it("drops a filer's done check and workspace: the run uses its mode's", async () => {
    const app = await boot();
    const filed = await app.stored(filedId(await app.file("core.coder", { mode: "implement", issue: "FIX-2165", doneWhen: "always", workspace: { host: "/" } })));
    expect(filed.input).not.toHaveProperty("doneWhen");
    expect(filed.input).not.toHaveProperty("workspace");
  });
});

describe("a worker locked to a mode", () => {
  it("refuses a task that asks it for another, at filing, naming the worker, its mode and the one asked for", async () => {
    const app = await boot();
    expect(refusal(await app.file("core.explainer", { mode: "implement", issue: "FIX-2165" }))).toBe(
      'mode_locked: worker "core.explainer" always runs with mode answer; this task asked for implement. ' +
        "File it to a worker that isn't locked, or ask the user. Nothing was filed.",
    );
    expect((await app.stored(filedId(await app.file("core.explainer")))).input).toMatchObject({ mode: "answer" });
  });

  it("compares the lock with the resolved mode: an implement default refuses a task naming none", async () => {
    const app = await boot("implement");
    expect(refusal(await app.file("core.explainer", { issue: "FIX-2165" }))).toMatch(/^mode_locked: .*this task asked for implement\./);
  });
});

describe("the run settings a coding task carries", () => {
  it("writes the kit's default on a filing from outside any coding run, on the worker the model chose", async () => {
    const app = await boot();
    // core.coder's own harness is cursor; the filing still lands on it, carrying the server's default.
    const filed = await app.stored(filedId(await app.file("core.coder")));
    expect(filed.input).toMatchObject({ harness: "codex" });
  });

  it("drops a filer's harness, model and plan, and writes the server's", async () => {
    const app = await boot();
    const filed = await app.stored(filedId(await app.file("core.coder", { harness: "cursor", model: "gpt-6-luna", plan: true })));
    // The filer asked for plan; the server writes the one codex implies.
    expect(filed.input).toMatchObject({ harness: "codex", plan: false });
    expect(filed.input).not.toHaveProperty("model");
  });

  it("fills a user's filing for a worker locked to a harness with that harness, over the server's default", async () => {
    const app = await boot();
    // core.planner is locked to cursor: the user's assignment names it, so the lock is the pick and nothing is refused.
    const filed = await app.stored(filedId(await app.file("core.planner")));
    expect(filed.input).toMatchObject({ harness: "cursor", plan: false });
    expect(filed.input).not.toHaveProperty("model");
  });

  it("keeps a user's filing for an unlocked worker on the server's default, whatever harness the worker names", async () => {
    const app = await boot();
    // core.coder names cursor but is not locked to it: only a lock makes the assignment a pick.
    expect((await app.stored(filedId(await app.file("core.coder")))).input).toMatchObject({ harness: "codex" });
  });

  it("takes the default model when the worker is locked to the default harness itself", async () => {
    const app = await boot("answer", workspace, "core.lead", { defaultModel: "codex-m1" });
    expect((await app.stored(filedId(await app.file("core.locked-to-codex")))).input).toMatchObject({ harness: "codex", model: "codex-m1" });
  });
});

// FIX-2878. Plan is a run setting like the harness: the server writes the one the harness implies,
// so a filer can't switch plan mode off, and a worker that must only plan says so with its lock.
describe("the plan setting a coding task carries", () => {
  it("is the one the filled harness implies: true on a read-only harness, false on another, whatever the filer sends", async () => {
    const plans = await boot("answer", workspace, "core.lead", { access: "read-only" });
    expect((await plans.stored(filedId(await plans.file("core.coder", { plan: false })))).input).toMatchObject({ harness: "codex", plan: true });
    const edits = await boot();
    expect((await edits.stored(filedId(await edits.file("core.coder", { plan: true })))).input).toMatchObject({ harness: "codex", plan: false });
  });

  it("is refused at filing by a worker locked to plan when the filled harness isn't a plan harness, naming both", async () => {
    const edits = await boot();
    expect(refusal(await edits.file("core.drafter"))).toBe(
      'plan_locked: worker "core.drafter" always runs with plan true; this task asked for false. ' +
        "File it to a worker that isn't locked, or ask the user. Nothing was filed.",
    );
    const plans = await boot("answer", workspace, "core.lead", { access: "read-only" });
    expect((await plans.stored(filedId(await plans.file("core.drafter")))).input).toMatchObject({ plan: true });
  });
});

// A pick names a harness and maybe a model, never whether the run plans: the harness decides that.
// A task stored without it reads as an edit run while its run is a plan run, and a worker that
// must only plan then refuses the very filing its claim would take.
describe("the plan setting a task filed under a Code with pick carries", () => {
  const planner = { access: "read-only" } as const;

  it("is the one the picked harness implies, so the stored task says what its run freezes", { timeout: 30_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "fsd-coding-task-input-pick-"));
    dirs.push(root);
    const repo = join(root, "repo");
    mkdirSync(repo);
    seedRepo(repo);
    const runsIn = localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) });
    const app = await boot("answer", runsIn, "core.lead", {}, planner);
    await app.pick({ harness: "cursor" });
    const taskId = filedId(await app.file("core.coder"));
    expect((await app.stored(taskId)).input).toMatchObject({ harness: "cursor", plan: true });
    // The run's first claim freezes the same plan setting the task stores.
    expect(await app.tool("updateTask_tasks", { id: taskId, status: "pending" })).toMatchObject({ ok: true });
    let runs = await app.runModes(taskId);
    for (let n = 0; n < 500 && runs.length === 0; n++) {
      await new Promise((r) => setTimeout(r, 20));
      runs = await app.runModes(taskId);
    }
    expect(runs.map((run) => run.plan)).toEqual([true]);
  });

  it("is false under a pick of a harness that edits, though the kit's default is a plan harness", async () => {
    const app = await boot("answer", workspace, "core.lead", planner);
    await app.pick({ harness: "cursor" });
    expect((await app.stored(filedId(await app.file("core.coder")))).input).toMatchObject({ harness: "cursor", plan: false });
  });

  it("is taken by a worker locked to the picked plan harness and to plan", async () => {
    const app = await boot("answer", workspace, "core.lead", {}, planner);
    await app.pick({ harness: "cursor" });
    const filed = await app.stored(filedId(await app.file("core.sketcher")));
    expect(filed).toMatchObject({ assignee: "core.sketcher", input: { harness: "cursor", plan: true } });
  });

  it("is refused by a worker locked to plan under a pick of a harness that edits: that task did ask for false", async () => {
    const app = await boot();
    await app.pick({ harness: "cursor" });
    expect(refusal(await app.file("core.sketcher"))).toMatch(/^plan_locked: worker "core.sketcher" always runs with plan true; this task asked for false\./);
  });

  // A filing can't read what a chain's run froze, so its lock compares the plan the task stores and
  // never one inferred from the worker's harness today: a follow-up of a run frozen on a harness that
  // edits stores none, and its claim, on the frozen settings, satisfies a lock to plan off.
  it("is compared by a lock at filing as stored, whatever the worker's own harness implies now", async () => {
    const resolved = resolveCoderModes(shiftManager, { name: "default", instructions: brief("kit"), doneWhen: { check: () => true } }, "coder");
    const declaration = codingTaskInput({ modes: resolved, harnesses: ["codex", "cursor"], planHarnesses: ["cursor"] });
    const editor = { id: "core.editor", config: { harness: "cursor", lock: { plan: false } } };
    const check = (input: Record<string, unknown>) => declaration.check!(input, { worker: editor } as never);
    expect(await check({})).toEqual({ mode: "answer" });
    expect(() => check({ harness: "cursor", plan: true })).toThrow(/^worker "core.editor" always runs with plan false; this task asked for true\./);
  });
});

// FIX-2878. A Cursor model is an id with params, and other params are a different model: a lock
// that compared ids alone would let a low-effort run onto a worker pinned to high effort.
describe("a worker locked to a model", () => {
  const resolved = resolveCoderModes(shiftManager, { name: "default", instructions: brief("kit"), doneWhen: { check: () => true } }, "coder");
  const reasoner = { id: "core.reasoner", config: { lock: { model: { id: "grok-5", params: { effort: "high" } } } } };
  const options = { modes: resolved, harnesses: ["codex", "cursor"], defaultHarness: "codex" };

  it("refuses the same model id with other params, naming both, and takes the exact selection", () => {
    expect(taskLockProblem(reasoner, { mode: "answer", model: { id: "grok-5", params: { effort: "low" } } }, options)).toEqual({
      code: "model_locked",
      text: 'worker "core.reasoner" always runs with model grok-5 (effort high); this task asked for grok-5 (effort low). File it to a worker that isn\'t locked, or ask the user.',
    });
    expect(taskLockProblem(reasoner, { mode: "answer", model: { id: "grok-5", params: { effort: "high" } } }, options)).toBeUndefined();
    expect(taskLockProblem(reasoner, { mode: "answer" }, options)?.code).toBe("model_locked");
  });

  it("refuses a no-pick filing whose filled default model the lock doesn't take, at filing", async () => {
    const low = await boot("answer", workspace, "core.lead", { defaultModel: { id: "grok-5", params: { effort: "low" } } });
    expect(refusal(await low.file("core.reasoner"))).toMatch(/^model_locked: worker "core.reasoner" always runs with model grok-5 \(effort high\); this task asked for grok-5 \(effort low\)\./);
    const high = await boot("answer", workspace, "core.lead", { defaultModel: { id: "grok-5", params: { effort: "high" } } });
    const filed = await high.stored(filedId(await high.file("core.reasoner")));
    expect(filed.input).toMatchObject({ harness: "codex", model: { id: "grok-5", params: { effort: "high" } } });
  });
});

describe("every write that files or moves a coding task", () => {
  it("fills the sole delegate's filing, which names no worker, as it fills a named one", async () => {
    const app = await boot("answer", workspace, "core.solo");
    const filed = await app.stored(filedId(await app.tool("createTask_tasks", { goal: "Skip archived rows", held: true })));
    expect(filed).toMatchObject({ assignee: "core.coder", input: { mode: "answer", harness: "codex" } });
  });

  it("keeps the server's settings on an edit, whatever the filer sends there", async () => {
    const app = await boot();
    const taskId = filedId(await app.file("core.coder"));
    expect(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "implement", issue: "FIX-2165", harness: "cursor" } })).toMatchObject({ ok: true });
    expect((await app.stored(taskId)).input).toMatchObject({ mode: "implement", issue: "FIX-2165", harness: "codex" });
  });

  it("checks a move onto another coder against that worker's lock, and leaves the task where it was", async () => {
    const app = await boot();
    const taskId = filedId(await app.file("core.coder", { mode: "implement", issue: "FIX-2165" }));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, assignee: "core.planner" }))).toMatch(/^harness_locked: worker "core.planner" always runs with harness cursor; this task asked for codex\./);
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, assignee: "core.explainer" }))).toMatch(/^mode_locked: worker "core.explainer" always runs with mode answer; this task asked for implement\./);
    expect(await app.stored(taskId)).toMatchObject({ assignee: "core.coder", input: { harness: "codex" } });
  });
});

describe("the old feature marker", () => {
  it("is refused on a filing and on an update, by name, and the task keeps its mode", async () => {
    const app = await boot();
    expect(refusal(await app.file("core.coder", { harnessFeature: { issue: "FIX-2165" } }))).toBe(
      'legacy_marker: harnessFeature is no longer accepted; file mode: "implement" with issue instead. Nothing was filed.',
    );
    expect(refusal(await app.file("core.explainer", { mode: "answer", harnessFeature: { issue: "FIX-2165" } }))).toMatch(/^legacy_marker: /);
    const taskId = filedId(await app.file("core.coder"));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { harnessFeature: { issue: "FIX-2165" } } }))).toMatch(/^legacy_marker: /);
    expect((await app.stored(taskId)).input).toMatchObject({ mode: "answer" });
  });
});

describe("an update before the first claim", () => {
  it("re-checks a changed mode as a filing does", async () => {
    const app = await boot();
    const taskId = filedId(await app.file("core.explainer"));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "review" } }))).toMatch(/^mode_unknown: /);
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "implement" } }))).toMatch(/^mode_needs_input: /);
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "implement", issue: "FIX-2165" } }))).toMatch(/^mode_locked: /);
    expect((await app.stored(taskId)).input).toMatchObject({ mode: "answer" });
  });
});

describe("the filler", () => {
  const resolved = resolveCoderModes(shiftManager, { name: "default", instructions: brief("kit"), doneWhen: { check: () => true } }, "coder");
  const declaration = codingTaskInput({ modes: resolved, defaultHarness: "codex", harnesses: ["codex", "cursor"] });
  /** A filing request's context: its session (a user's own conversation, with no pick), and a runOnce that records by key as a durable request does. */
  const filing = (session: object, recorded: Map<string, unknown>): BlockContext =>
    ({
      session,
      _blockIdentity: { blockInstanceId: "req_1:agent/tool[createTask][1%3Acall_1]:1" },
      runOnce: async <T,>(key: string, fn: () => Promise<T>): Promise<T> => {
        if (!recorded.has(key)) recorded.set(key, await fn());
        return recorded.get(key) as T;
      },
    }) as unknown as BlockContext;
  const fill = (ctx: BlockContext, at: "filing" | "claim" = "filing") =>
    declaration.fill!({ ctx, at, input: {}, assignee: "core.coder", worker: { id: "core.coder", config: { harness: "cursor" } }, flow: "coder" });

  // A hired worker's `harness:` was set at runtime and approved on a prompt that doesn't name it, so it isn't a
  // user's choice: with no pick and no default, a model's filing for that worker is asked, not run on it. A worker
  // file's `harness:` is the developer's choice, so a model's filing for it runs there.
  it("with no pick and no default, refuses a model's filing for a hired worker naming its own harness, and takes it for a user's or a worker file's", async () => {
    const bare = codingTaskInput({ modes: resolved, harnesses: ["codex", "cursor"] });
    const fillAs = (ctx: BlockContext, fromFile?: true) =>
      bare.fill!({ ctx, at: "filing", input: {}, assignee: "core.coder", worker: { id: "core.coder", config: { harness: "cursor" }, ...(fromFile ? { fromFile } : {}) }, flow: "coder" });
    await expect(fillAs(filing({ state: {} }, new Map()))).rejects.toMatchObject({ code: "harness_unchosen" });
    const byUser = { ...filing({ state: {} }, new Map()), _blockIdentity: { blockInstanceId: "req_1:root:1", blockPath: "root" } } as unknown as BlockContext;
    expect(await fillAs(byUser)).toMatchObject({ harness: "cursor" });
    expect(await fillAs(filing({ state: {} }, new Map()), true)).toMatchObject({ harness: "cursor" });
  });

  it("writes the filing coding run's settings, whatever the worker's own harness says", async () => {
    const session = { state: {} };
    noteRunSettings(session, { harness: "cursor" });
    expect(await fill(filing(session, new Map()))).toEqual({ harness: "cursor" });
  });

  it("decides once per call: a replay stores what the first attempt filled, though the request's run changed since", async () => {
    const session = { state: {} };
    const recorded = new Map<string, unknown>();
    expect(await fill(filing(session, recorded))).toEqual({ harness: "codex", plan: false });
    noteRunSettings(session, { harness: "cursor" });
    expect(await fill(filing(session, recorded))).toEqual({ harness: "codex", plan: false });
    // Another call decides for itself.
    expect(await fill(filing(session, new Map()))).toEqual({ harness: "cursor" });
  });

  // FIX-2878. The model is a run setting too: a task filed with none would freeze whatever its
  // harness's default is at its claim, not at filing, and a child would lose its parent's model.
  it("writes the default harness's default model beside it outside any coding run, and the filing run's model inside one", async () => {
    const withModel = codingTaskInput({ modes: resolved, defaultHarness: "codex", defaultModel: () => "gpt-6-luna", harnesses: ["codex", "cursor"] });
    const fillWith = (ctx: BlockContext) =>
      withModel.fill!({ ctx, at: "filing", input: {}, assignee: "core.coder", worker: { id: "core.coder", config: { harness: "cursor" } }, flow: "coder" });
    expect(await fillWith(filing({ state: {} }, new Map()))).toEqual({ harness: "codex", model: "gpt-6-luna", plan: false });
    const session = { state: {} };
    noteRunSettings(session, { harness: "cursor", model: { id: "grok-5", params: { reasoning: "high" } } });
    expect(await fillWith(filing(session, new Map()))).toEqual({ harness: "cursor", model: { id: "grok-5", params: { reasoning: "high" } } });
  });

  // FIX-2878. A child of a plan run is a plan run: the plan setting is inherited with the harness.
  it("writes the filing coding run's plan setting, and the one the default harness implies outside a run", async () => {
    const planning = codingTaskInput({ modes: resolved, defaultHarness: "codex", harnesses: ["codex", "cursor"], planHarnesses: ["codex"] });
    const fillWith = (ctx: BlockContext) =>
      planning.fill!({ ctx, at: "filing", input: {}, assignee: "core.coder", worker: { id: "core.coder", config: { harness: "cursor" } }, flow: "coder" });
    expect(await fillWith(filing({ state: {} }, new Map()))).toEqual({ harness: "codex", plan: true });
    const session = { state: {} };
    noteRunSettings(session, { harness: "codex", plan: true });
    expect(await fillWith(filing(session, new Map()))).toEqual({ harness: "codex", plan: true });
  });

  it("fills nothing at a claim, so a value the filler never wrote stays absent", async () => {
    const session = { state: {} };
    noteRunSettings(session, { harness: "cursor" });
    expect(await fill(filing(session, new Map()), "claim")).toEqual({});
  });
});

describe("a row stored before this change, at its claim", () => {
  it.each([
    ["an old feature marker by name: it is never read as a mode or an issue", { harnessFeature: { issue: "FIX-2165" } }, "harnessFeature is no longer read; file this task again with mode and issue. Nothing ran."],
    ["an issue that isn't a string, as the schema refuses it: it is never coerced", { mode: "implement", issue: null }, `input_refused: this task's input no longer fits what flow "coder" takes: at "issue", expected string, received null. Nothing ran.`],
  ])("refuses %s, and nothing runs", async (_case, input, refusal) => {
    const root = mkdtempSync(join(tmpdir(), "fsd-coding-task-input-claim-"));
    dirs.push(root);
    const repo = join(root, "repo");
    mkdirSync(repo);
    seedRepo(repo);
    const app = await boot("answer", localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) }));
    const taskId = filedId(await app.file("core.coder"));
    // The shape an older build stored: the filer's input, and no stamp from the filing check.
    await app.restore(taskId, (task) => {
      const { inputFilledFor: _stamp, ...metadata } = task.metadata ?? {};
      return { ...task, input, metadata };
    });
    expect(await app.tool("updateTask_tasks", { id: taskId, status: "pending" })).toMatchObject({ ok: true });
    let task = await app.stored(taskId) as { status: string; error?: string };
    for (let n = 0; n < 500 && !["completed", "errored", "failed", "cancelled"].includes(task.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = await app.stored(taskId) as { status: string; error?: string };
    }
    expect(task.status).not.toBe("completed");
    expect(task.error).toContain(refusal);
    expect(await app.runModes(taskId)).toEqual([]);
  });
});

describe("a lock set after a task was filed", () => {
  it("refuses the task at claim, by name, and nothing runs", async () => {
    const root = mkdtempSync(join(tmpdir(), "fsd-coding-task-input-lock-"));
    dirs.push(root);
    const repo = join(root, "repo");
    mkdirSync(repo);
    seedRepo(repo);
    const app = await boot("answer", localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) }));
    const taskId = filedId(await app.file("core.explainer"));
    // Filed while its worker took implement: the stored task, stamp and all, as that filing wrote it.
    await app.restore(taskId, (task) => ({ ...task, input: { ...task.input, mode: "implement", issue: "FIX-2165" } }));
    expect(await app.tool("updateTask_tasks", { id: taskId, status: "pending" })).toMatchObject({ ok: true });
    let task = await app.stored(taskId) as { status: string; error?: string };
    for (let n = 0; n < 500 && !["completed", "errored", "failed", "cancelled"].includes(task.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = await app.stored(taskId) as { status: string; error?: string };
    }
    expect(task.status).not.toBe("completed");
    expect(task.error).toContain('mode_locked: worker "core.explainer" always runs with mode answer; this task asked for implement.');
    expect(task.error).toContain("Nothing ran.");
    expect(await app.runModes(taskId)).toEqual([]);
  });
});

describe("a field a model wrote on a row stored before this change", () => {
  /** A row filed to core.coder, rewritten as an older build stored it (`input`, and no stamp), released, and run to its end. */
  async function runUnstamped(input: Record<string, unknown>) {
    const root = mkdtempSync(join(tmpdir(), "fsd-coding-task-input-old-"));
    dirs.push(root);
    const repo = join(root, "repo");
    mkdirSync(repo);
    seedRepo(repo);
    const app = await boot("answer", localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) }));
    const taskId = filedId(await app.file("core.coder"));
    await app.restore(taskId, (task) => {
      const { inputFilledFor: _stamp, ...metadata } = task.metadata ?? {};
      return { ...task, input, metadata };
    });
    expect(await app.tool("updateTask_tasks", { id: taskId, status: "pending" })).toMatchObject({ ok: true });
    let task = await app.stored(taskId) as { status: string; error?: string };
    for (let n = 0; n < 500 && !["completed", "errored", "failed", "cancelled"].includes(task.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = await app.stored(taskId) as { status: string; error?: string };
    }
    return { task, runs: await app.runModes(taskId) };
  }

  it("never chooses its mode: a plain implement runs the default mode, on no issue", async () => {
    const { task, runs } = await runUnstamped({ mode: "implement", issue: "FIX-123" });
    expect(task.status, JSON.stringify(task)).toBe("completed");
    expect(runs.map((run) => run.mode)).toEqual(["answer"]);
    expect(runs[0]!.branch).not.toContain("fix-123");
  });

  it("runs a plain mode the app doesn't have in the default mode, not as an error", async () => {
    const { task, runs } = await runUnstamped({ mode: "bogus" });
    expect(task.status, JSON.stringify(task)).toBe("completed");
    expect(runs.map((run) => run.mode)).toEqual(["answer"]);
  });
});

describe("whether a stored task's fields were checked", () => {
  it("is true for a task the coder's filing check filed, and false once its stamp is gone or names another declaration", async () => {
    const app = await boot();
    const filed = await app.stored(filedId(await app.file("core.coder", { mode: "implement", issue: "FIX-2165" })));
    expect(isCheckedCodingTask(filed)).toBe(true);
    const { inputFilledFor: stamp, ...unstamped } = filed.metadata ?? {};
    expect(isCheckedCodingTask({ metadata: unstamped })).toBe(false);
    expect(isCheckedCodingTask({ metadata: { ...unstamped, inputFilledFor: { ...(stamp as object), declaration: "an-older-declaration" } } })).toBe(false);
    expect(isCheckedCodingTask({ metadata: { ...unstamped, inputFilledFor: { ...(stamp as object), flow: "agent" } } })).toBe(false);
  });
});

describe("what a route reads off a row the check didn't stamp", () => {
  const resolved = resolveCoderModes(shiftManager, { name: "default", instructions: brief("kit"), doneWhen: { check: () => true } }, "coder");
  const planner = { id: "core.planner", config: { harness: "cursor", lock: { harness: "cursor" } } };

  // The steer route reads the row as stored, where the claim's parse already dropped what the filler
  // never wrote: both go through this one read, so a late steer is checked as its claim was.
  it("drops every server-owned value as the claim does, so an old harness nobody filled can't trip the lock", () => {
    const stored = { harness: "codex", model: "gpt-6-luna", plan: true, doneWhen: "always", workspace: { host: "/" }, description: "Why?" };
    const read = trustedCodingInput(stored, false);
    expect(read).toEqual({ description: "Why?" });
    expect(taskLockProblem(planner, read, { modes: resolved, harnesses: ["codex", "cursor"], defaultHarness: "codex" })).toBeUndefined();
    // On a stamped row the filler wrote them, and they stand.
    expect(trustedCodingInput({ mode: "answer", harness: "codex" }, true)).toEqual({ mode: "answer", harness: "codex" });
  });
});
