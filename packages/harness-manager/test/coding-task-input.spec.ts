// FIX-2878.
/**
 * What a coding task takes, checked at filing: the mode it runs in, its
 * issue, and a model its coder's agent lists.
 *
 * Why it matters: a coder runs one agent, so the task's assignee settles it.
 * A filing that names an agent beside its coder means two things at once, and
 * one that names a model the agent can't run would run something else untold;
 * both are refused, with what to do instead, and nothing is dropped in
 * silence. A task stored under an earlier shape is refused at its claim.
 *
 * Graded on the stored task and the filing tool's refusal, through the router
 * a client files with.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness } from "@flow-state-dev/core/harness";
import type { CompletionRunContext, PromptRunContext } from "../src/manager";
import { scriptedHarness } from "../src/scripted-harness";
import { seedRepo, workforceFolders } from "./fixtures";
import { harnesses } from "../src/kit";
import { isCheckedCodingTask } from "../src/kit";
import type { WorkDestination } from "../src/work-destination";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

/** Lead files; Solo has one delegate, which a filing naming no worker goes to. */
function team(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-coding-task-input-")), "workforce");
  dirs.push(dirname(dir));
  const files: Record<string, string> = {
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n  - core.planner\n"),
    "teams/core/workers/solo/WORKER.md": worker("Solo", "delegates:\n  - core.coder\n"),
    "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\nharness: codex\n"),
    "teams/core/workers/planner/WORKER.md": worker("Planner", "flow: coder\nharness: cursor\n"),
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

async function boot(
  defaultMode = "answer",
  runsIn: typeof workspace = workspace,
  filer = "core.lead",
  codex: Partial<Harness> = {},
  cursor: Partial<Harness> = {},
  kit: { readonly destination?: WorkDestination; readonly durable?: boolean } = {},
) {
  const { durable, ...kitOptions } = kit;
  const state = createFlowState({
    ...(durable === true ? { durable: true } : {}),
    kits: [harnesses({ workspace: runsIn, ...shiftManager, defaultMode, ...kitOptions }), workforce()], folders: workforceFolders(team()),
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
  const file = (assignee: string, input?: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    tool("createTask_tasks", { goal: `Skip archived rows in export ${(filings += 1)}`, assignee, held: true, ...(input === undefined ? {} : { input }), ...extra });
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
      }));
  return { file, tool, stored, restore, runModes };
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

  it("keeps the open pull request a task names, by number only, so its run can start there", async () => {
    const app = await boot();
    expect((await app.stored(filedId(await app.file("core.coder", { pullRequest: 6933 })))).input).toMatchObject({ pullRequest: 6933 });
    expect(refusal(await app.file("core.coder", { pullRequest: "the open one" }))).toContain("pullRequest");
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

describe("the agent a coding task runs on", () => {
  it.each([
    ["harness", "cursor", "file it to the coder you want"],
    ["plan", true, "file it to a coder on a read-only agent"],
  ])("is its coder's: a filing that sends %s is refused by name, saying to file it to another coder", async (field, value, instead) => {
    const app = await boot();
    const error = refusal(await app.file("core.coder", { [field]: value }));
    expect(error).toMatch(new RegExp(`^${field}_refused: a coding task takes no ${field}\\.`));
    expect(error).toContain(instead);
    expect(error).toContain("Nothing was filed.");
  });

  it("writes no agent and no model on a task that names none: its coder settles both", async () => {
    const app = await boot("answer", workspace, "core.lead", { defaultModel: "codex-m1" });
    const { input } = await app.stored(filedId(await app.file("core.coder")));
    expect(input).toEqual({ mode: "answer" });
  });
});

describe("the model a coding task names", () => {
  const lists = (...models: object[]): Partial<Harness> => ({ defaultModel: "m-1", models: async () => ({ status: "models", models: models as never }) });
  const m1 = { id: "m-1", label: "M 1", isDefault: true };
  const m2 = { id: "m-2", label: "M 2", isDefault: false, variants: [{ params: { effort: "low" }, label: "effort low" }, { params: { effort: "high" }, label: "effort high" }] };

  it("is stored when its coder's agent lists it, the effort with it", async () => {
    const app = await boot("answer", workspace, "core.lead", lists(m1, m2));
    const model = { id: "m-2", params: { effort: "high" } };
    expect((await app.stored(filedId(await app.file("core.coder", { model })))).input).toMatchObject({ model });
  });

  it("is refused when its coder's agent doesn't list it, naming the coder, its agent and the models it lists", async () => {
    const app = await boot("answer", workspace, "core.lead", lists(m1, m2));
    expect(refusal(await app.file("core.coder", { model: "gpt-gone" }))).toBe(
      'model_unlisted: "core.coder" runs on codex, which doesn\'t list model gpt-gone. It lists "m-1" and "m-2". Nothing was filed.',
    );
  });

  it("is refused at an effort that model doesn't take, naming the ones it does", async () => {
    const app = await boot("answer", workspace, "core.lead", lists(m1, m2));
    const error = refusal(await app.file("core.coder", { model: { id: "m-2", params: { effort: "ultra" } } }));
    expect(error).toContain('It lists "m-2 (effort low)" and "m-2 (effort high)".');
  });

  it("is checked against the coder the task goes to, not any other: a move onto one that lacks it is refused", async () => {
    const app = await boot("answer", workspace, "core.lead", lists(m1, m2), lists({ ...m1, id: "grok-5" }));
    const taskId = filedId(await app.file("core.coder", { model: "m-2" }));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, assignee: "core.planner" }))).toMatch(/^model_unlisted: "core\.planner" runs on cursor, .* It lists "grok-5"\./);
    expect(await app.stored(taskId)).toMatchObject({ assignee: "core.coder", input: { model: "m-2" } });
  });

  it("is filed when the agent's list can't be read: the claim checks it again", async () => {
    const app = await boot("answer", workspace, "core.lead", { models: async () => ({ status: "failed", reason: "not signed in" }) });
    expect((await app.stored(filedId(await app.file("core.coder", { model: "m-2" })))).input).toMatchObject({ model: "m-2" });
  });
});

describe("every write that files or moves a coding task", () => {
  it("fills the sole delegate's filing, which names no worker, as it fills a named one", async () => {
    const app = await boot("answer", workspace, "core.solo");
    const filed = await app.stored(filedId(await app.tool("createTask_tasks", { goal: "Skip archived rows", held: true })));
    expect(filed).toMatchObject({ assignee: "core.coder", input: { mode: "answer" } });
  });

  it("refuses an agent on an edit too, and leaves the task as it was", async () => {
    const app = await boot();
    const taskId = filedId(await app.file("core.coder"));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "implement", issue: "FIX-2165", harness: "cursor" } }))).toMatch(/^harness_refused: /);
    expect((await app.stored(taskId)).input).toEqual({ mode: "answer" });
  });
});

describe("the old feature marker", () => {
  it("is refused on a filing and on an update, by name, and the task keeps its mode", async () => {
    const app = await boot();
    expect(refusal(await app.file("core.coder", { harnessFeature: { issue: "FIX-2165" } }))).toBe(
      'harnessFeature_refused: a coding task takes no harnessFeature. File mode: "implement" with issue instead. Nothing was filed.',
    );
    const taskId = filedId(await app.file("core.coder"));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { harnessFeature: { issue: "FIX-2165" } } }))).toMatch(/^harnessFeature_refused: /);
    expect((await app.stored(taskId)).input).toMatchObject({ mode: "answer" });
  });
});

describe("an update before the first claim", () => {
  it("re-checks a changed mode as a filing does", async () => {
    const app = await boot();
    const taskId = filedId(await app.file("core.coder"));
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "review" } }))).toMatch(/^mode_unknown: /);
    expect(refusal(await app.tool("updateTask_tasks", { id: taskId, input: { mode: "implement" } }))).toMatch(/^mode_needs_input: /);
    expect((await app.stored(taskId)).input).toMatchObject({ mode: "answer" });
  });
});

// A task the coder flow never checked may hold an agent its conversation picked, or a mode a model wrote unchecked:
// running it in the default mode on its coder's agent would do other work than it asked for. One the coder flow
// checked under an earlier declaration asked for what it says, so it runs while that still fits: a wording change to
// what a coding task takes must not strand every task filed before it.
describe("a task stored under an earlier shape", () => {
  type Stored = { status: string; error?: string; attempts?: number };
  /** What else a stored task is run with: its coder's agent, the app's destination, and more of the stored task. */
  interface StoredOptions {
    readonly codex?: Partial<Harness>;
    readonly destination?: WorkDestination;
    readonly fields?: Record<string, unknown>;
  }
  /**
   * A task filed to core.coder with two attempts, rewritten as an older build stored it (`input`, and its
   * stamp: none, the current one, or one naming an earlier declaration of the coder flow), released, and run to its end.
   */
  async function runStored(input: Record<string, unknown>, stamp: "none" | "current" | "earlier", options: StoredOptions = {}) {
    const root = mkdtempSync(join(tmpdir(), "fsd-coding-task-input-old-"));
    dirs.push(root);
    const repo = join(root, "repo");
    mkdirSync(repo);
    seedRepo(repo);
    const runsIn = localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) });
    // A run that lands on a pull request waits for a review, which a host holds only with durable execution.
    const app = await boot("answer", runsIn, "core.lead", options.codex, {}, options.destination === undefined ? {} : { destination: options.destination, durable: true });
    const taskId = filedId(await app.file("core.coder", undefined, { maxAttempts: 2 }));
    await app.restore(taskId, (task) => {
      const { inputFilledFor: filledFor, ...metadata } = task.metadata ?? {};
      const stamped =
        stamp === "none" ? metadata : { ...metadata, inputFilledFor: stamp === "current" ? filledFor : { ...(filledFor as object), declaration: "an-older-declaration" } };
      // The task's own holds stay: the filing's release hold is what releasing the task takes off.
      const holds = [...(task.holds ?? []), ...((options.fields?.holds as unknown[] | undefined) ?? [])];
      return { ...task, ...options.fields, holds, input, metadata: stamped };
    });
    expect(await app.tool("updateTask_tasks", { id: taskId, status: "queued" })).toMatchObject({ ok: true });
    let task = (await app.stored(taskId)) as Stored;
    // Run to its end, or until a run that started waits on the user (a review of its changes).
    const settled = (task: Stored) => ["done", "failed", "cancelled"].includes(task.status) || (task.status === "waiting" && (task.attempts ?? 0) > 0);
    for (let n = 0; n < 500 && !settled(task); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = (await app.stored(taskId)) as Stored;
    }
    return { taskId, task, runs: await app.runModes(taskId) };
  }

  it.each([
    ["the agent and plan a server once filled", { mode: "answer", harness: "cursor", plan: false }],
    ["a mode and an issue", { mode: "implement", issue: "FIX-123" }],
    ["the old feature marker", { harnessFeature: { issue: "FIX-2165" } }],
    ["nothing", {}],
  ])("is refused at its claim when the coder flow never checked it, holding %s: nothing runs, and no retry is spent", async (_case, input) => {
    const { taskId, task, runs } = await runStored(input, "none");
    expect(task.status).toBe("failed");
    expect(task.attempts).toBe(1);
    expect(task.error).toContain("task_outdated: this task was stored before coding tasks were checked as they're filed");
    expect(task.error).toContain(`To carry on its work, file a follow-up with createTask({ followUpOf: "${taskId}" })`);
    expect(task.error).toMatch(/Nothing ran\.$/);
    expect(runs).toEqual([]);
  });

  it.each([
    ["only the mode the filing wrote", { mode: "answer" }],
    ["a mode and an issue", { mode: "implement", issue: "FIX-123" }],
  ])("runs when the coder flow checked it under an earlier declaration and it still fits, holding %s", async (_case, input) => {
    const { task, runs } = await runStored(input, "earlier");
    expect(task.error ?? "").not.toContain("task_outdated");
    expect(runs.map((run) => run.mode)).toEqual([input.mode]);
  });

  // Today's rules, not the stamp, decide whether a stored task still fits: the same stored task is refused, or runs, whatever declaration stamped it.
  it.each([
    ["the agent and plan a server once filled", "earlier", { mode: "answer", harness: "cursor", plan: false }, "harness_refused: a coding task takes no harness."],
    ["a mode this app no longer has", "earlier", { mode: "review" }, 'mode_unknown: this app has no mode "review".'],
    ["a mode this app no longer has", "current", { mode: "review" }, 'mode_unknown: this app has no mode "review".'],
    ["an issue that isn't a tracker issue", "earlier", { mode: "implement", issue: "the export bug" }, 'issue_malformed: issue "the export bug" isn\'t a tracker issue.'],
  ] as const)("is refused at its claim when it no longer fits what a coding task takes, holding %s (%s stamp): nothing runs, and no retry is spent", async (_case, stamp, input, why) => {
    const { taskId, task, runs } = await runStored(input, stamp);
    expect(task.status).toBe("failed");
    expect(task.attempts).toBe(1);
    expect(task.error).toContain(why);
    expect(task.error).not.toContain("Nothing was filed.");
    expect(task.error).toContain(`To carry on its work, file a follow-up with createTask({ followUpOf: "${taskId}" })`);
    expect(task.error).toMatch(/Nothing ran\.$/);
    expect(runs).toEqual([]);
  });

  // A model its agent stopped listing is the claim's model check's to settle, as for any task: it runs on the default.
  it.each(["current", "earlier"] as const)("runs on its agent's default when it names a model the agent no longer lists (%s stamp)", async (stamp) => {
    const codex: Partial<Harness> = { defaultModel: "m-1", models: async () => ({ status: "models", models: [{ id: "m-1", label: "M 1", isDefault: true }] as never }) };
    const { task, runs } = await runStored({ mode: "answer", model: "m-gone" }, stamp, { codex });
    expect(task.error ?? "").not.toContain("model_unlisted");
    expect(runs.map((run) => run.mode)).toEqual(["answer"]);
  });

  describe("that names a wider place than the app's default", () => {
    // Work stays on a local branch by default, so opening a pull request needs a teammate's task to get the user's yes.
    const destination = { workIn: "worktree", landOn: "local-branch" } as const;
    const prompt = "This task would open a pull request, and your tasks don't by default. Start it?";

    // `confirm` is not in the declaration's fingerprint: the filing that stamped an older task may never have asked.
    it("is refused at its first claim when it never got the yes today's filing asks for: nothing runs, and no retry is spent", async () => {
      const { task, runs } = await runStored({ mode: "answer", landOn: "pull-request" }, "earlier", { destination });
      expect(task.status).toBe("failed");
      expect(task.attempts).toBe(1);
      expect(task.error).toContain(`approval_needed: this task was filed before it had to wait for your yes, and it needs one now: ${prompt}`);
      expect(task.error).toMatch(/Nothing ran\.$/);
      expect(runs).toEqual([]);
    });

    it("runs when it carries the user's yes to those words", async () => {
      const fields = {
        holds: [{ id: "h1", actor: "user", openedAt: 1, source: { kind: "task", closedBy: [{ by: "answer" }] }, ask: { kind: "approval", prompt, onReject: "cancel" } }],
        steers: [{ id: "s1", message: "Yes.", from: "user", at: 2, answers: "h1" }],
      };
      const { task, runs } = await runStored({ mode: "answer", landOn: "pull-request" }, "earlier", { destination, fields });
      expect(task.error ?? "", JSON.stringify(task)).not.toContain("approval_needed");
      expect(runs.map((run) => run.mode), JSON.stringify(task)).toEqual(["answer"]);
    }, 30_000);
  });
});

describe("whether a stored task's fields were checked", () => {
  it("is true for a task the coder's filing check filed, under this declaration or an earlier one, and false once its stamp is gone or names another flow", async () => {
    const app = await boot();
    const filed = await app.stored(filedId(await app.file("core.coder", { mode: "implement", issue: "FIX-2165" })));
    expect(isCheckedCodingTask(filed)).toBe(true);
    const { inputFilledFor: stamp, ...unstamped } = filed.metadata ?? {};
    expect(isCheckedCodingTask({ metadata: { ...unstamped, inputFilledFor: { ...(stamp as object), declaration: "an-older-declaration" } } })).toBe(true);
    expect(isCheckedCodingTask({ metadata: unstamped })).toBe(false);
    expect(isCheckedCodingTask({ metadata: { ...unstamped, inputFilledFor: { ...(stamp as object), flow: "agent" } } })).toBe(false);
  });
});
