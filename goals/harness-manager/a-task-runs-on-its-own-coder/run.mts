/**
 * Goal check — harness-manager › a task runs on its own coder (FIX-2878).
 *
 * **Model-free.** A real `createFlowState` host on the harness kit and
 * workforce, Lead's conversation filing through the router a client files
 * with, and three scripted harnesses (`harnessStub`) under different ids that
 * all report one source: `alpha` (the kit's default), `beta`, and `planner`, a
 * read-only one. Every grade reads the run record the manager wrote, or the
 * report each scripted harness keeps of what it was handed (which harness ran,
 * on which model, with which access, resuming which session, on which
 * prompt). Never the task's stored input, and never what a filing tool said it
 * filed: a refusal's words are read from the refusal, and that nothing was
 * filed from the board's own rows.
 *
 * Signals (each failure is tagged `<Signal>:<assertion>`): Inherit, Freeze,
 * Default, Review, Order, Legacy, Plan, Lock, Postcheck, Resume, No-pick,
 * Mode, Mode lock, Legacy feature, Legacy write, Mode update (`goal.md`).
 *
 * Controls: `GOAL_CONTROL=<name>` (`./controls.mts`) runs this file again with
 * one scratch patch applied to the code under test as it loads
 * (`goals/lib/module-patch.mts`); each must FAIL the signal `goal.md` names.
 *
 * Run: pnpm tsx goals/harness-manager/a-task-runs-on-its-own-coder/run.mts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_ORG_ID, handler, sequencer } from "@flow-state-dev/core";
import { harnessRunInputSchema, type Harness, type HarnessFeeds, type HarnessModel } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import {
  ASK_MARKER_IGNORE_RULE,
  commitScriptedWork,
  harnessStub,
  type CompletionRunContext,
  type HarnessStub,
  type PromptRunContext,
  type StubRun,
} from "@flow-state-dev/harness-manager";
import { harnesses, type CoderFlowOptions } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { filingConversationBoard, workerConfigOf } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { goalTmpDir, runGoal, runPatchedGoal } from "../../lib/index.mts";
import { sleep } from "../../lib/time.mts";
import { PATCHES } from "./controls.mts";

const CONTROL = process.env.GOAL_CONTROL ?? "";
const SCRATCH = process.env.GOAL_SCRATCH ?? goalTmpDir("own-coder");
/** Where each app's repository, team and checkouts go; the control's patch mark stays beside it in SCRATCH. */
const APPS = join(SCRATCH, "apps");

if (CONTROL !== "" && PATCHES[CONTROL] === undefined) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(PATCHES).join(", ")}`);
  process.exit(2);
}
// A control runs this same file again with its patch applied as it loads.
if (CONTROL !== "" && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: PATCHES[CONTROL]!, scratch: SCRATCH, label: `control ${CONTROL}:`, env: { GOAL_SCRATCH: SCRATCH } }).status);
}

const USER = "alice";
const USER_KEY = `${USER}:~org:${DEFAULT_ORG_ID}`;
const ENDED = ["completed", "errored", "failed", "cancelled"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
const worker = (name: string, extra = "") => `---\nname: ${name}\ndescription: ${name}.\nflow: coder\n${extra}---\nYou are ${name}.`;

/** What one scripted harness reported it was handed, with the harness it is. */
type Ran = StubRun & { harness: string };
type Row = { id: string; status: string; assignee?: string; error?: string; run?: { sessionId?: string }; metadata?: Record<string, unknown> };
type Filed = { ok: true; taskId: string } | { ok: false; error: string };

interface BootOptions {
  /** Coding workers by id, each its frontmatter beyond `flow: coder`. */
  workers: Record<string, string>;
  defaultHarness?: "alpha" | "planner";
  /** `shift`: `implement` (needs `issue`) and `answer`; `kit`: the kit's one mode. */
  modes?: "shift" | "kit";
  defaultMode?: string;
  implementRequires?: ("issue" | "project")[];
  alpha?: Partial<Harness>;
  /** The planner's vendor limit failed: its runs do their `during` work though fed read-only. */
  leakyPlanner?: boolean;
  /** Each run commits a file, so a run reads as one that changed something. */
  commits?: boolean;
  /** Started again over an earlier app's stores, folders and conversation, as after a redeploy. */
  again?: { root: string; primary: ReturnType<typeof inMemoryStores>; conversation: string };
}

/** Hooks a leg sets before it files, read by the scripted harnesses as they run. */
const hooks: { during?: (run: StubRun) => void | Promise<void>; child?: { when: string; assignee: string; goal: string; input: Record<string, unknown> } } = {};

async function boot(options: BootOptions) {
  const root = options.again?.root ?? join(APPS, `app-${Math.random().toString(36).slice(2, 8)}`);
  const repo = join(root, "repo");
  const team = join(root, "team");
  if (options.again === undefined) {
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "--initial-branch=main", ".");
    writeFileSync(join(repo, "tracked.txt"), "content\n");
    writeFileSync(join(repo, ".gitignore"), `${ASK_MARKER_IGNORE_RULE}\n`);
    git(repo, "add", ".");
    git(repo, "-c", "user.email=g@example.test", "-c", "user.name=g", "commit", "-q", "-m", "root");
  }
  rmSync(team, { recursive: true, force: true });
  const ids = Object.keys(options.workers);
  const files: Record<string, string> = {
    "teams/core/workers/lead/WORKER.md": `---\nname: Lead\ndescription: Lead.\ndelegates:\n${ids.map((id) => `  - core.${id}\n`).join("")}---\nYou are Lead.`,
  };
  for (const [id, extra] of Object.entries(options.workers)) files[`teams/core/workers/${id}/WORKER.md`] = worker(`Coder ${id}`, extra);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(team, file, ".."), { recursive: true });
    writeFileSync(join(team, file), body);
  }

  const reports: Ran[] = [];
  const stub = (id: string): HarnessStub => {
    const made = harnessStub({
      duringRun: async (run) => {
        await hooks.during?.(run);
        if (options.commits === true) await commitScriptedWork(run);
      },
    });
    // Each harness's report, in one list, naming the harness that ran.
    const runs = made.runs;
    runs.push = (...added: StubRun[]) => {
      reports.push(...added.map((run) => Object.assign(run, { harness: id })));
      return Array.prototype.push.apply(runs, added);
    };
    return made;
  };
  const alpha = stub("alpha");
  const beta = stub("beta");
  const planner = stub("planner");
  // A run on alpha may file a task from inside itself, as a worker splitting its work does.
  const fileChild = handler({
    name: "goal-file-child",
    inputSchema: harnessRunInputSchema,
    outputSchema: z.unknown(),
    execute: async (input, ctx) => {
      const child = hooks.child;
      if (child === undefined || !input.prompt.includes(child.when)) return {};
      hooks.child = undefined;
      const board = await filingConversationBoard(ctx as never);
      if (board === undefined) throw new Error("setup: the coding run found no board to file on");
      await board.tasks.createTask({ goal: child.goal, assignee: child.assignee, input: child.input });
      return {};
    },
  });
  const harness = (id: string, made: HarnessStub, extra: Partial<Harness> = {}, leaks = false): Harness => ({
    ...extra,
    id,
    label: id,
    agent:
      id === "alpha"
        ? (feeds: HarnessFeeds) =>
            Object.assign(sequencer({ name: "goal-alpha", inputSchema: harnessRunInputSchema }).tap(fileChild).step(made.slot(feeds)), { enforcesAccess: ["read-only", "contained", "full"] }) as never
        : leaks
          ? (feeds: HarnessFeeds) => made.slot({ ...feeds, access: undefined })
          : made.slot,
    readiness: async () => ({ ready: true as const }),
    pass: [],
  });
  // What a run is handed names its mode, task, issue and worker, so its report says them.
  const prompt = (mode: string) => (run: PromptRunContext) =>
    `mode ${mode} | ${run.task.goal} | issue ${String((run.task.input as { issue?: unknown } | undefined)?.issue)} | ${String(workerConfigOf(run.ctx).instructions ?? "")}`;
  const finished = (run: CompletionRunContext) => run.stopReport === "finished";
  const modes: Pick<CoderFlowOptions, "modes" | "defaultMode"> =
    options.modes === "kit"
      ? { modes: { default: { instructions: prompt("default") } } }
      : {
          modes: {
            implement: { instructions: prompt("implement"), doneWhen: finished, requires: options.implementRequires ?? ["issue"] },
            answer: { instructions: prompt("answer"), doneWhen: finished },
          },
          defaultMode: options.defaultMode ?? "answer",
        };
  const primary = options.again?.primary ?? inMemoryStores();
  const state: FlowState = createFlowState({
    kits: [
      harnesses({
        workspace: localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) }),
        defaultHarness: options.defaultHarness ?? "alpha",
        judge: false,
        ...modes,
      }),
      workforce({ directory: team }),
    ],
    fill: {
      [harnesses.slots.harnesses]: [
        harness("alpha", alpha, options.alpha),
        harness("beta", beta),
        harness("planner", planner, { access: "read-only" }, options.leakyPlanner === true),
      ],
    },
    stores: { default: { primary } },
  });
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
  const settle = async (requestId: string) => {
    for (let n = 0; n < 1000 && (await stores.request.get(requestId))?.status === "in_progress"; n++) await sleep(10);
    return stores.request.get(requestId);
  };
  const conversation =
    options.again?.conversation ??
    (await (async () => {
      const created = await post(["agent", "sessions"], { userId: USER, state: { workerId: "core.lead" } });
      if (created.status !== 201) throw new Error(`setup: no conversation: ${JSON.stringify(created.body)}`);
      return created.body.session.id as string;
    })());

  /** Run one of the conversation's actions as the user, and answer its output, or its error. */
  const act = async (action: string, input: Record<string, unknown>): Promise<any> => {
    const sent = await post(["agent", conversation, "actions", action], { userId: USER, input });
    if (sent.status !== 202) return { ok: false, error: JSON.stringify(sent.body) };
    const done = await settle(sent.body.request.id);
    return done?.result?.output ?? { ok: false, error: JSON.stringify(done?.result?.error) };
  };
  const rows = async () =>
    Object.entries(await stores.resourceState.getByPrefix("session", conversation, "tasks/")).map(([key, entry]) => ({ key, row: entry.state as Row & Record<string, unknown> }));
  const row = async (id: string) => (await rows()).find((entry) => entry.row.id === id)?.row;
  /** Rewrite a stored task as an older build, or another writer, left it. */
  const rewrite = async (id: string, change: (row: Record<string, any>) => Record<string, unknown>) => {
    const found = (await rows()).find((entry) => entry.row.id === id);
    if (found === undefined) throw new Error(`setup: no task ${id} to rewrite`);
    await stores.resourceState.set("session", conversation, found.key, change(found.row) as never, "any");
  };
  /** Wait for a task to leave pending and in-progress, or for the wait to run out. */
  const ended = async (id: string) => {
    let found = await row(id);
    for (let n = 0; n < 400 && (found === undefined || !ENDED.includes(found.status)); n++) {
      await sleep(15);
      found = await row(id);
    }
    return found;
  };
  let filings = 0;
  /** File a task to `assignee` from Lead's conversation, the filer's `input` as sent. */
  const file = async (assignee: string, input?: Record<string, unknown>, extra: { goal?: string; held?: boolean } = {}): Promise<Filed> =>
    act("createTask_tasks", { goal: extra.goal ?? `task ${(filings += 1)} for ${assignee}`, assignee, ...(extra.held === true ? { held: true } : {}), ...(input === undefined ? {} : { input }) });
  /** File a task and wait for it to end; answers its id, or the refusal. */
  const run = async (assignee: string, input?: Record<string, unknown>, goal?: string) => {
    const filed = await file(assignee, input, goal === undefined ? {} : { goal });
    if (!filed.ok) return filed;
    await ended(filed.taskId);
    return filed;
  };
  /** Run the board's pass, which claims anything pending, by filing and waiting for one more task. */
  const kick = async () => {
    const filed = await run(`core.${ids[0]}`, { issue: "FIX-99" }, `kick ${(filings += 1)}`);
    if (!filed.ok) throw new Error(`setup: the kick was refused: ${filed.error}`);
  };
  /** Release a held (or ended) task, its row changed first, and let the board claim it. */
  const release = async (id: string, change: (row: Record<string, any>) => Record<string, unknown> = (r) => r) => {
    await rewrite(id, (stored) => {
      const { output: _o, completedAt: _c, leaseUntil: _l, error: _e, ...rest } = stored;
      return { ...change(rest), status: "pending" };
    });
    await kick();
    return ended(id);
  };
  /** The run records a task's run wrote, by key. */
  const records = async (id: string) =>
    Object.entries(await stores.resourceState.getByPrefix("user", USER_KEY, "runs/"))
      .filter(([key]) => key.includes(id) || key.includes(id.replace(/_/g, "-")))
      .map(([key, entry]): Record<string, any> & { key: string } => ({ ...(entry.state as Record<string, any>), key }));
  /** Every report naming `goal` in its prompt. */
  const ran = (goal: string) => reports.filter((report) => report.prompt.includes(goal));
  /** A line typed in a run's own session, through its door. */
  const say = async (sessionId: string, message: string) => {
    const sent = await post(["coder", sessionId, "actions", "respond"], { userId: USER, input: { message } });
    if (sent.status !== 202) return JSON.stringify(sent.body);
    const done = await settle(sent.body.request.id);
    return done?.result?.error === undefined ? undefined : JSON.stringify(done.result.error);
  };
  return { root, primary, conversation, state, stores, reports, ran, file, run, act, row, rows, rewrite, release, kick, records, say, ended };
}

/** A filed task's id, or a setup throw naming the refusal. */
const idOf = (filed: Filed, what: string): string => {
  if (!filed.ok) throw new Error(`setup: ${what} was refused: ${filed.error}`);
  return filed.taskId;
};
/** A stored row as a build before the filing check left it: no stamp. */
const unstamped = (row: Record<string, any>, input: Record<string, unknown>) => {
  const metadata = Object.fromEntries(Object.entries(row.metadata ?? {}).filter(([, value]) => !(typeof value === "object" && value !== null && "declaration" in value)));
  return { ...row, metadata, input };
};
const label = (model: HarnessModel | undefined | null) => (model === undefined || model === null ? String(model) : typeof model === "string" ? model : JSON.stringify(model));

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];
  const graded = new Map<string, number>();
  const check = (signal: string, ok: boolean, what: string) => {
    graded.set(signal, (graded.get(signal) ?? 0) + 1);
    if (!ok) failures.push(`${signal}:${what}`);
  };
  rmSync(APPS, { recursive: true, force: true });

  // ── The main app: alpha the default, beta another vendor, Shift Manager's two modes. ──
  // alpha names no default model; its list marks one, which moves later (Default).
  let listedDefault = "alpha-m1";
  const workers = {
    a: "harness: alpha\n",
    b: "harness: beta\n",
    plain: "",
    lockedb: "harness: beta\nlock:\n  harness: beta\n",
    explainer: "lock:\n  mode: answer\n",
    reviewer: "harness: alpha\n",
  };
  const app = await boot({
    workers,
    commits: true,
    alpha: { models: async () => ({ status: "models", models: [listedDefault, "alpha-m2"].map((id) => ({ id, label: id, isDefault: id === listedDefault })) }) },
  });

  // Inherit + Mode (a child it files with no mode): a run on worker a, in implement, files to worker b,
  // whose own harness is beta, naming beta in its input and no mode.
  hooks.child = { when: "parent-run", assignee: "core.b", goal: "child-run", input: { harness: "beta", plan: true, issue: "FIX-21" } };
  idOf(await app.run("core.a", { mode: "implement", issue: "FIX-1" }, "parent-run"), "the parent");
  await app.kick();
  const child = (await app.rows()).find((entry) => entry.row.assignee === "core.b" && entry.row.goal === "child-run")?.row;
  if (child === undefined) failures.push("Inherit:the parent's run filed no child");
  else {
    await app.ended(child.id);
    const runs = tell.over("Inherit child runs", app.ran("child-run"));
    const [record] = await app.records(child.id);
    evidence.push(`child ran on ${runs.map((r) => `${r.harness}/${label(r.model)}`).join(",")} frozen ${record?.frozenHarness}/${label(record?.frozenModel)}/${record?.frozenPlan}`);
    check("Inherit", runs.length > 0 && runs.every((r) => r.harness === "alpha" && r.model === "alpha-m1"), `the child runs on the filing run's harness and model (ran ${runs.map((r) => `${r.harness}/${label(r.model)}`).join(", ")})`);
    check("Inherit", runs.some((r) => r.prompt.includes("You are Coder b.")), "the child runs as worker b, the assignee its filer chose");
    check("Inherit", record?.frozenHarness === "alpha" && record?.frozenModel === "alpha-m1" && record?.frozenPlan === false, `the child's run record freezes alpha, alpha-m1, plan false (froze ${record?.frozenHarness}, ${label(record?.frozenModel)}, ${record?.frozenPlan})`);
    check("Mode", runs.some((r) => r.prompt.startsWith("mode answer")), "a child filed with no mode runs in the app's default, not its parent's implement");

    // Freeze: a door talk and a message reach the run's frozen harness, though worker b's own is beta.
    const session = (await app.row(child.id))?.run?.sessionId;
    if (session === undefined) failures.push("Freeze:the child's run has no session to talk to");
    else {
      const said = await app.say(session, "door-line: and the archived rows?");
      const talk = app.reports.filter((r) => r.prompt.includes("door-line"));
      check("Freeze", said === undefined && talk.length === 1 && talk[0]!.harness === "alpha", `a door talk runs on alpha (said ${said}, ran ${talk.map((r) => r.harness).join(",")})`);
    }
  }

  // No-pick: no pick, outside any coding run, to worker b (own harness beta): lands on b, runs alpha's default.
  const nopick = idOf(await app.run("core.b", undefined, "nopick-run"), "the no-pick filing");
  {
    const runs = tell.over("No-pick runs", app.ran("nopick-run"));
    const [record] = await app.records(nopick);
    check("No-pick", runs.length === 1 && runs[0]!.harness === "alpha" && runs[0]!.model === "alpha-m1" && runs[0]!.prompt.includes("You are Coder b."), `lands on worker b and runs alpha on alpha-m1 (ran ${runs.map((r) => `${r.harness}/${label(r.model)}`).join(",")})`);
    check("No-pick", record?.frozenPlan === false, `the plan setting alpha implies is frozen (${record?.frozenPlan})`);
  }
  // No-pick and Lock: the same filing to a worker locked to beta is refused at filing, naming both, and nothing is filed.
  {
    const before = (await app.rows()).length;
    const refused = await app.file("core.lockedb", { harness: "beta" });
    const named = !refused.ok && /harness_locked: worker "core\.lockedb" always runs with harness beta; this task asked for alpha\..*File it to a worker that isn't locked, or ask the user/.test(refused.error);
    check("No-pick", named, `a filing to a worker locked to beta is refused naming both (${JSON.stringify(refused)})`);
    check("Lock", named && (await app.rows()).length === before, "a filing that would put alpha on a worker locked to beta is refused at filing, and nothing is filed");
  }
  // Lock: a stored task that reaches the locked worker is refused at claim, and nothing runs.
  {
    const held = idOf(await app.file("core.a", undefined, { goal: "moved-to-locked", held: true }), "the held task");
    const refused = await app.release(held, (stored) => ({ ...stored, assignee: "core.lockedb" }));
    check("Lock", refused?.status !== "completed" && /harness_locked/.test(refused?.error ?? "") && app.ran("moved-to-locked").length === 0, `a stored task reaching a locked worker is refused at claim (${refused?.status}: ${refused?.error})`);
  }

  // Default: the no-pick task is claimed again after alpha's listed default moved; it keeps alpha-m1.
  listedDefault = "alpha-m2";
  await app.release(nopick);
  {
    const runs = app.ran("nopick-run");
    const fresh = app.ran("kick").at(-1);
    check("Default", runs.length === 2 && runs[1]!.model === "alpha-m1", `a retry runs the frozen model alpha-m1 (ran ${runs.map((r) => label(r.model)).join(",")})`);
    check("Default", fresh?.model === "alpha-m2", `the default did move: a fresh task runs alpha-m2 (${label(fresh?.model)})`);
  }

  // Order: a task with nothing on it, to a worker with no harness, runs on the kit's default.
  {
    const held = idOf(await app.file("core.plain", undefined, { goal: "order-run", held: true }), "the order task");
    await app.release(held, (stored) => unstamped(stored, {}));
    const runs = tell.over("Order runs", app.ran("order-run"));
    check("Order", runs.length === 1 && runs[0]!.harness === "alpha", `runs on the kit's defaultHarness alpha (ran ${runs.map((r) => r.harness).join(",")})`);
  }
  // Legacy: a task in today's shape, unmarked, input.harness beta, claimed by worker a: runs on alpha.
  {
    const held = idOf(await app.file("core.a", undefined, { goal: "legacy-run", held: true }), "the legacy task");
    await app.release(held, (stored) => unstamped(stored, { harness: "beta", model: "beta-m9" }));
    const runs = tell.over("Legacy runs", app.ran("legacy-run"));
    check("Legacy", runs.length === 1 && runs[0]!.harness === "alpha" && runs[0]!.model !== "beta-m9", `an unmarked stored harness is inert: runs on alpha (ran ${runs.map((r) => `${r.harness}/${label(r.model)}`).join(",")})`);
  }
  // Plan: plan true on a harness with no plan mode fails the claim by name.
  {
    const held = idOf(await app.file("core.a", undefined, { goal: "plan-on-alpha", held: true }), "the plan task");
    const refused = await app.release(held, (stored) => ({ ...stored, input: { ...stored.input, plan: true } }));
    check("Plan", /plan_unsupported: .*harness "alpha" isn't a plan harness/.test(refused?.error ?? "") && app.ran("plan-on-alpha").length === 0, `plan true on alpha fails the claim by name (${refused?.error})`);
  }
  // Resume: a row with a session and no frozen settings starts fresh, and a door talk on it is refused by name.
  {
    const done = idOf(await app.run("core.a", undefined, "resume-run"), "the resume task");
    const session = (await app.row(done))?.run?.sessionId;
    const stripped = async () => {
      for (const record of await app.records(done)) {
        const { key, ...state } = record;
        await app.stores.resourceState.set("user", USER_KEY, key, { ...state, frozenHarness: null, frozenModel: null, frozenPlan: null, frozenReview: null, frozenMode: null } as never, "any");
      }
    };
    await stripped();
    const said = session === undefined ? "no session" : await app.say(session, "resume-door-line");
    check("Resume", said !== undefined && /ran before its coder was recorded with it/.test(said) && !app.reports.some((r) => r.prompt.includes("resume-door-line")), `a door talk on a pre-freeze run is refused by name (${said})`);
    await app.release(done);
    const runs = app.ran("resume-run");
    check("Resume", runs.length === 2 && runs[1]!.resume === null, `the next claim starts a fresh session (resumed ${runs.map((r) => r.resume).join(",")})`);
  }

  // Mode, at filing.
  {
    const before = (await app.rows()).length;
    for (const mode of ["review", "constructor", "toString"]) {
      const refused = await app.file("core.a", { mode });
      check("Mode", !refused.ok && new RegExp(`mode_unknown: this app has no mode "${mode}"\\. Its modes are "implement" and "answer"`).test(refused.error), `mode ${mode} is refused at filing, naming it and the modes (${JSON.stringify(refused)})`);
    }
    const noIssue = await app.file("core.a", { mode: "implement" });
    check("Mode", !noIssue.ok && /mode_needs_input: mode "implement" needs "issue"/.test(noIssue.error), `implement with no issue is refused naming issue (${JSON.stringify(noIssue)})`);
    check("Mode", (await app.rows()).length === before, "nothing refused was filed");
  }
  // Mode lock, at filing and at claim, with the app's default answer.
  {
    const refused = await app.file("core.explainer", { mode: "implement", issue: "FIX-2" });
    check("Mode lock", !refused.ok && /^mode_locked: worker "core\.explainer" always runs with mode answer; this task asked for implement\./.test(refused.error), `implement to a worker locked to answer is refused (${JSON.stringify(refused)})`);
    const agrees = await app.file("core.explainer", { issue: "FIX-2" }, { held: true });
    check("Mode lock", agrees.ok, `with no mode, while the default agrees with the lock, the filing is accepted (${JSON.stringify(agrees)})`);
    const moved = idOf(await app.file("core.a", { mode: "implement", issue: "FIX-3" }, { goal: "moved-to-explainer", held: true }), "the implement task");
    const atClaim = await app.release(moved, (stored) => ({ ...stored, assignee: "core.explainer" }));
    check("Mode lock", /mode_locked/.test(atClaim?.error ?? "") && app.ran("moved-to-explainer").length === 0, `a stored implement task reaching it is refused at claim (${atClaim?.error})`);
    const marker = idOf(await app.file("core.explainer", undefined, { goal: "marker-to-explainer", held: true }), "the marker task");
    const legacy = await app.release(marker, (stored) => unstamped(stored, { harnessFeature: { issue: "FIX-4" } }));
    check("Mode lock", /mode_locked/.test(legacy?.error ?? "") && app.ran("marker-to-explainer").length === 0, `a stored harnessFeature row reaching it is refused at claim, read as implement first (${legacy?.error})`);
  }
  // Legacy feature, as Shift Manager registers its modes.
  {
    for (const [goal, marker] of [["feature-nophase", { issue: "FIX-5" }], ["feature-implement", { issue: "FIX-6", phase: "implement" }]] as const) {
      const held = idOf(await app.file("core.a", undefined, { goal, held: true }), goal);
      await app.release(held, (stored) => unstamped(stored, { harnessFeature: marker }));
      const runs = app.ran(goal);
      const [record] = await app.records(held);
      check("Legacy feature", runs.length === 1 && runs[0]!.prompt.startsWith("mode implement"), `${goal} runs as implement (ran ${runs.map((r) => r.prompt.split(" |")[0]).join(",")})`);
      check("Legacy feature", record?.frozenMode === "implement" && runs.some((r) => r.prompt.includes(`issue ${marker.issue} `)), `${goal} freezes implement and works on ${marker.issue} (froze ${record?.frozenMode}, handed ${runs.map((r) => r.prompt).join(",")})`);
    }
    for (const [goal, input] of [
      ["feature-review", { harnessFeature: { issue: "FIX-7", phase: "review" } }],
      ["feature-noissue", { harnessFeature: { phase: "implement" } }],
      ["feature-and-mode", { harnessFeature: { issue: "FIX-8" }, mode: "answer" }],
    ] as const) {
      const held = idOf(await app.file("core.a", undefined, { goal, held: true }), goal);
      const refused = await app.release(held, (stored) => unstamped(stored, input));
      const opened = await app.records(held);
      check("Legacy feature", /^legacy task names /.test(refused?.error ?? "") && app.ran(goal).length === 0 && opened.length === 0, `${goal} is refused at claim by name, no run and no checkout (${refused?.status}: ${refused?.error}; ran ${app.ran(goal).length}, records ${opened.map((r) => r.key).join(",")})`);
    }
  }
  // Legacy write: a filing and an update that send harnessFeature are refused, and nothing changes.
  {
    const before = (await app.rows()).length;
    const plain = await app.file("core.a", { harnessFeature: { issue: "FIX-9" } });
    const locked = await app.file("core.explainer", { mode: "answer", harnessFeature: { issue: "FIX-9" } });
    check("Legacy write", [plain, locked].every((f) => !f.ok && /^legacy_marker: /.test(f.error)) && (await app.rows()).length === before, `filings sending harnessFeature are refused, nothing filed (${JSON.stringify([plain, locked])})`);
    const held = idOf(await app.file("core.explainer", undefined, { goal: "update-marker", held: true }), "the update task");
    const update = await app.act("updateTask_tasks", { id: held, input: { harnessFeature: { issue: "FIX-9" } } });
    check("Legacy write", update?.ok === false && /^legacy_marker: /.test(update.error), `an update sending harnessFeature is refused (${JSON.stringify(update)})`);
    await app.release(held);
    check("Legacy write", app.ran("update-marker").some((r) => r.prompt.startsWith("mode answer")), "the task refused the update still runs as answer");
  }
  // Mode update: before the first claim, an update is checked as a filing is; after it, the mode is frozen.
  {
    const held = idOf(await app.file("core.explainer", undefined, { goal: "mode-update", held: true }), "the update task");
    for (const [input, code] of [
      [{ mode: "review" }, "mode_unknown"],
      [{ mode: "implement" }, "mode_needs_input"],
      [{ mode: "implement", issue: "FIX-10" }, "mode_locked"],
    ] as const) {
      const update = await app.act("updateTask_tasks", { id: held, input });
      check("Mode update", update?.ok === false && update.error.startsWith(`${code}: `), `updating to ${JSON.stringify(input)} is refused with ${code} (${JSON.stringify(update)})`);
    }
    await app.release(held);
    const frozen = idOf(await app.run("core.a", undefined, "mode-frozen"), "the frozen task");
    await app.act("updateTask_tasks", { id: frozen, input: { mode: "implement", issue: "FIX-11" } });
    await app.release(frozen);
    const runs = app.ran("mode-frozen");
    check("Mode update", runs.length === 2 && runs.every((r) => r.prompt.startsWith("mode answer")), `after the first claim the mode stays the frozen answer (ran ${runs.map((r) => r.prompt.split(" |")[0]).join(",")})`);
  }

  // A held no-mode task for the redeploy, and a task claimed once in answer, before the default changes.
  const heldAnswer = idOf(await app.file("core.a", undefined, { goal: "held-before-default", held: true }), "the held task");
  const claimedAnswer = idOf(await app.run("core.a", undefined, "claimed-before-default"), "the claimed task");
  const reviewed = idOf(await app.run("core.reviewer", undefined, "review-flip"), "the review task");
  await app.state.dispose();

  // ── Redeployed: the default mode is implement, and the reviewer's file turns review on. ──
  const again = await boot({ workers: { ...workers, reviewer: "harness: alpha\nreview: true\n" }, commits: true, defaultMode: "implement", again: app });
  {
    const noIssue = await again.file("core.a");
    check("Mode", !noIssue.ok && /mode_needs_input: mode "implement" needs "issue"/.test(noIssue.error), `with an implement default, a filing with no mode and no issue is refused (${JSON.stringify(noIssue)})`);
    const locked = await again.file("core.explainer", { issue: "FIX-12" });
    check("Mode lock", !locked.ok && /^mode_locked: .*this task asked for implement\./.test(locked.error), `with an implement default, a no-mode filing to a worker locked to answer is refused (${JSON.stringify(locked)})`);
    await again.release(heldAnswer);
    check("Mode", again.ran("held-before-default").some((r) => r.prompt.startsWith("mode answer")), "a task filed while the default was answer keeps answer at its first claim");
    await again.release(claimedAnswer);
    check("Mode", again.ran("claimed-before-default").some((r) => r.prompt.startsWith("mode answer")), "a task claimed in answer runs answer again after the default changed");
    // Review: claimed again after the worker's review flipped, it keeps the review its first claim froze.
    const kept = await again.release(reviewed);
    const fresh = await again.run("core.reviewer", { issue: "FIX-20" }, "review-fresh");
    const freshRow = fresh.ok ? await again.ended(fresh.taskId) : undefined;
    check("Review", kept?.status === "completed", `a retry after review flipped on runs the frozen review off (${kept?.status})`);
    check("Review", freshRow !== undefined && freshRow.status !== "completed", `the flip took: a fresh task on the reviewer waits for review (${freshRow?.status})`);
  }
  await again.state.dispose();

  // ── A task stored in implement whose mode then requires a field it lacks. ──
  {
    const first = await boot({ workers: { a: "harness: alpha\n" } });
    const held = idOf(await first.file("core.a", { mode: "implement", issue: "FIX-13" }, { goal: "requires-gained", held: true }), "the implement task");
    await first.state.dispose();
    const second = await boot({ workers: { a: "harness: alpha\n" }, implementRequires: ["issue", "project"], again: first });
    const refused = await second.release(held);
    check("Mode", /mode_needs_input: mode "implement" needs "project"/.test(refused?.error ?? "") && second.ran("requires-gained").length === 0, `refused at claim, naming the field (${refused?.error})`);
    await second.state.dispose();
  }

  // ── A model lock with params: alpha's default is grok-5 at low effort. ──
  {
    const models = await boot({
      workers: { low: "lock:\n  model:\n    id: grok-5\n    params:\n      effort: low\n", high: "lock:\n  model:\n    id: grok-5\n    params:\n      effort: high\n" },
      alpha: { defaultModel: { id: "grok-5", params: { effort: "low" } } },
    });
    const high = await models.file("core.high");
    check("Lock", !high.ok && /^model_locked: worker "core\.high" always runs with model grok-5 \(effort high\); this task asked for grok-5 \(effort low\)\./.test(high.error), `a lock on grok-5 high refuses grok-5 low (${JSON.stringify(high)})`);
    const low = await models.run("core.low", undefined, "model-lock-exact");
    check("Lock", low.ok && models.ran("model-lock-exact").length === 1, `a lock on the exact selection takes it (${JSON.stringify(low)})`);
    await models.state.dispose();
  }

  // ── Plan: the planner, read-only, is the default. ──
  {
    const plans = await boot({ workers: { p: "" }, defaultHarness: "planner" });
    const flipped = idOf(await plans.run("core.p", { plan: false }, "plan-filed-false"), "the plan filing");
    const updated = idOf(await plans.file("core.p", undefined, { goal: "plan-updated-false", held: true }), "the plan task");
    await plans.act("updateTask_tasks", { id: updated, input: { plan: false } });
    await plans.release(updated);
    const stored = idOf(await plans.file("core.p", undefined, { goal: "plan-stored-false", held: true }), "the stored plan task");
    await plans.release(stored, (row) => ({ ...row, input: { ...row.input, plan: false } }));
    for (const [id, goal] of [[flipped, "plan-filed-false"], [updated, "plan-updated-false"], [stored, "plan-stored-false"]] as const) {
      const runs = plans.ran(goal);
      const [record] = await plans.records(id);
      check("Plan", runs.length === 1 && runs[0]!.harness === "planner" && runs[0]!.access === "read-only" && record?.frozenPlan === true, `${goal} runs as a plan run (ran ${runs.map((r) => `${r.harness}/${r.access}`).join(",")}, frozen plan ${record?.frozenPlan})`);
    }
    await plans.state.dispose();
  }

  // ── Postcheck: the planner's vendor limit failed, so its runs do what they're told. ──
  {
    const leaky = await boot({ workers: { p: "" }, defaultHarness: "planner", leakyPlanner: true });
    const cases: [string, (run: StubRun) => void, RegExp | null][] = [
      ["writes-a-file", (run) => writeFileSync(join(run.cwd, "notes.md"), "a plan\n"), /plan run wrote .*notes\.md/],
      ["switches-branch", (run) => void git(run.cwd, "checkout", "-q", "-B", "my-plan"), /plan run switched its checkout to refs\/heads\/my-plan/],
      ["moves-its-branch", (run) => void git(run.cwd, "-c", "user.email=a@b.c", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "plan"), /plan run moved refs\/heads\//],
      [
        "others-move",
        (run) => {
          // Origin moves on; the shared repository fetches it, another task branches there, and git packs.
          const upstream = join(leaky.root, "repo");
          writeFileSync(join(upstream, "later.txt"), "later\n");
          git(upstream, "add", "later.txt");
          git(upstream, "-c", "user.email=g@example.test", "-c", "user.name=g", "commit", "-q", "-m", "later");
          git(run.cwd, "fetch", "-q", upstream, "+refs/heads/main:refs/remotes/upstream/main");
          const common = git(run.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
          git(common, "--git-dir", common, "branch", "-f", "fsd/another-task", "refs/remotes/upstream/main");
          git(run.cwd, "gc", "-q");
        },
        null,
      ],
    ];
    for (const [goal, during, refusal] of cases) {
      hooks.during = (run) => (run.prompt.includes(goal) ? during(run) : undefined);
      const filed = await leaky.run("core.p", undefined, goal);
      const ended = filed.ok ? await leaky.row(filed.taskId) : undefined;
      if (refusal === null) check("Postcheck", ended?.status === "completed", `${goal}: a plan run while another task branches and git fetches and packs passes (${ended?.status}: ${ended?.error})`);
      else check("Postcheck", ended?.status !== "completed" && refusal.test(ended?.error ?? ""), `${goal}: fails by name (${ended?.status}: ${ended?.error})`);
    }
    hooks.during = undefined;
    await leaky.state.dispose();
  }

  // ── Legacy feature on a kit app that registers only `default` (formerly `code`). ──
  {
    const kit = await boot({ workers: { a: "harness: alpha\n" }, modes: "kit" });
    for (const [goal, marker] of [["kit-code", { issue: "FIX-14", phase: "code" }], ["kit-nophase", { issue: "FIX-15" }]] as const) {
      const held = idOf(await kit.file("core.a", undefined, { goal, held: true }), goal);
      await kit.release(held, (stored) => unstamped(stored, { harnessFeature: marker }));
      const runs = kit.ran(goal);
      const [record] = await kit.records(held);
      check("Legacy feature", runs.length === 1 && runs[0]!.prompt.startsWith("mode default") && record?.frozenMode === "default", `${goal} runs as default and freezes it (ran ${runs.map((r) => r.prompt.split(" |")[0]).join(",")}, froze ${record?.frozenMode})`);
    }
    await kit.state.dispose();
  }

  rmSync(APPS, { recursive: true, force: true });
  evidence.unshift(`${[...graded.values()].reduce((a, b) => a + b, 0)} assertions over ${graded.size} signals (${[...graded].map(([signal, n]) => `${signal} ${n}`).join(", ")})`);
  return { failures, evidence: evidence.join(" · ") };
});
