/**
 * Goal check: a coding task runs on the coder it is assigned to, settled once
 * at its first claim.
 *
 * **Model-free.** A real `createFlowState` host on the harness kit and
 * workforce, Lead's conversation filing through the router a client files
 * with, and three scripted harnesses (`harnessStub`) under different ids that
 * all report one source: `alpha`, `beta`, and `planner`, a read-only one, each
 * run by a coder of its own. Every grade reads the run record the manager
 * wrote, or the report each scripted harness keeps of what it was handed
 * (which harness ran, on which model, with which access, resuming which
 * session, on which prompt). Never the task's stored input, and never what a
 * filing tool said it filed: a refusal's words are read from the refusal, and
 * that nothing was filed from the board's own rows.
 *
 * Signals (each failure is tagged `<Signal>:<assertion>`): Coder, Freeze,
 * Model, Default, Review, Outdated, Refused, Plan, Postcheck, Resume, Mode,
 * Mode update (`goal.md`). Built on the goal DSL as one `.it`: the signals
 * share one app and interleave, so they are tags, not legs (the
 * coder-selection closure reads them as `<Signal>:`).
 *
 * Controls: `GOAL_CONTROL=<name>` (`./controls.mts`) runs this file again with
 * one scratch patch applied to the code under test as it loads
 * (`goals/lib/module-patch.mts`); each must FAIL the signal `goal.md` names,
 * as the tags `GRADES` lists. `--list` prints them.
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
  commitScriptedWork,
  harnessStub,
  type CompletionRunContext,
  type HarnessStub,
  type PromptRunContext,
  type StubRun,
} from "@flow-state-dev/harness-manager";
import { harnesses, type CoderFlowOptions } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { filingTaskBoard, workerConfigOf } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { goalTmpDir, workforceFolders } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { sleep } from "../../lib/time.mts";
import { GRADES, PATCHES } from "./controls.mts";

const SCRATCH = process.env.GOAL_SCRATCH ?? goalTmpDir("own-coder");
/** Where each app's repository, team and checkouts go; the control's patch mark stays beside it in SCRATCH. */
const APPS = join(SCRATCH, "apps");

const USER = "alice";
const USER_KEY = `${USER}:~org:${DEFAULT_ORG_ID}`;
const ENDED = ["done", "failed", "cancelled"];
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
const worker = (name: string, extra = "") => `---\nname: ${name}\ndescription: ${name}.\nflow: coder\n${extra}---\nYou are ${name}.`;

/** What one scripted harness reported it was handed, with the harness it is. */
type Ran = StubRun & { harness: string };
type Row = { id: string; status: string; assignee?: string; error?: string; run?: { sessionId?: string }; metadata?: Record<string, unknown> };
type Filed = { ok: true; taskId: string } | { ok: false; error: string };

interface BootOptions {
  /** Coding workers by id, each its frontmatter beyond `flow: coder`. */
  workers: Record<string, string>;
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
  const team = join(root, "workforce");
  if (options.again === undefined) {
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "--initial-branch=main", ".");
    writeFileSync(join(repo, "tracked.txt"), "content\n");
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
      const board = await filingTaskBoard(ctx as never);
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
  const modes: Pick<CoderFlowOptions, "modes" | "defaultMode"> = {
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
        ...modes,
      }),
      workforce(),
    ],
    folders: workforceFolders(team),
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
      // Queued, its filer's release hold closed: an open hold keeps any task from being claimed.
      const holds = ((rest.holds ?? []) as Array<{ source?: { kind?: string }; ask?: { kind?: string } }>).filter((h) => !(h.source?.kind === "board" && h.ask?.kind === "release"));
      return { ...change({ ...rest, holds }), status: "queued" };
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

const declared = goal("harness-manager › a task runs on its own coder", { model: "n/a", issue: "FIX-2878" });
// Each control is one scratch patch (`./controls.mts`), and must fail the signal `goal.md` names for it.
for (const [name, patches] of Object.entries(PATCHES)) declared.control(name, { patches, ...GRADES[name]! });
await declared
  .it("each task runs on the coder it is assigned to, settled once at its first claim", async (ctx) => {
  const tell = { over: ctx.over };
  const evidence: string[] = [];
  const graded = new Map<string, number>();
  /** Grade one assertion of a signal, tagged `<Signal>:<assertion>`. */
  const check = (signal: string, assertion: string, ok: boolean, what: string) => {
    graded.set(signal, (graded.get(signal) ?? 0) + 1);
    return ctx.check(`${signal}:${assertion}`, ok, what);
  };
  rmSync(APPS, { recursive: true, force: true });

  // ── The main app: a coder on alpha, one on beta (another vendor), a reviewer, two modes. ──
  // alpha names no default model; its list marks one, which moves later (Default).
  let listedDefault = "alpha-m1";
  const workers = {
    a: "harness: alpha\n",
    b: "harness: beta\n",
    reviewer: "harness: alpha\n",
  };
  const app = await boot({
    workers,
    commits: true,
    alpha: { models: async () => ({ status: "models", models: [listedDefault, "alpha-m2"].map((id) => ({ id, label: id, isDefault: id === listedDefault })) }) },
  });

  // Coder + Mode (a child it files with no mode): a run on worker a, in implement, files to worker b on beta.
  hooks.child = { when: "parent-run", assignee: "core.b", goal: "child-run", input: { issue: "FIX-21" } };
  idOf(await app.run("core.a", { mode: "implement", issue: "FIX-1" }, "parent-run"), "the parent");
  await app.kick();
  const child = (await app.rows()).find((entry) => entry.row.assignee === "core.b" && entry.row.goal === "child-run")?.row;
  if (child === undefined) check("Coder", "child-filed", false, "the parent's run filed no child");
  else {
    await app.ended(child.id);
    const runs = tell.over("Coder child runs", app.ran("child-run"));
    const [record] = await app.records(child.id);
    evidence.push(`child ran on ${runs.map((r) => r.harness).join(",")} frozen ${record?.frozenHarness}/${record?.frozenPlan}`);
    check("Coder", "child-own", runs.length === 1 && runs[0]!.harness === "beta" && runs[0]!.prompt.includes("You are Coder b."), `the child runs on its own coder's beta, not the filing run's alpha (ran ${runs.map((r) => r.harness).join(", ")})`);
    check("Coder", "child-frozen", record?.frozenHarness === "beta" && record?.frozenPlan === false, `the child's run record freezes beta, plan false (froze ${record?.frozenHarness}, ${record?.frozenPlan})`);
    check("Mode", "child-default", runs.some((r) => r.prompt.startsWith("mode answer")), "a child filed with no mode runs in the app's default, not its parent's implement");
  }

  // Coder: a filing from the conversation, and a held task moved from a's alpha to b, both run on b's beta.
  {
    idOf(await app.run("core.b", undefined, "direct-run"), "the filing to b");
    const held = idOf(await app.file("core.a", undefined, { goal: "moved-run", held: true }), "the held task");
    const moved = await app.act("updateTask_tasks", { id: held, assignee: "core.b" });
    if (moved?.ok !== true) throw new Error(`setup: the move was refused: ${JSON.stringify(moved)}`);
    await app.release(held);
    for (const [goal, assertion] of [["direct-run", "assigned"], ["moved-run", "moved"]] as const) {
      const runs = tell.over(`Coder ${goal}s`, app.ran(goal));
      check("Coder", assertion, runs.length === 1 && runs[0]!.harness === "beta" && runs[0]!.prompt.includes("You are Coder b."), `${goal} runs on worker b's beta (ran ${runs.map((r) => r.harness).join(",")})`);
    }
  }
  // Refused: a filing or an edit that sends an agent, a plan setting or the old feature marker, by name; nothing changes.
  {
    const before = (await app.rows()).length;
    const held = idOf(await app.file("core.a", undefined, { goal: "refused-edit", held: true }), "the task to edit");
    for (const [field, value] of [["harness", "beta"], ["plan", true], ["harnessFeature", { issue: "FIX-9" }]] as const) {
      const named = new RegExp(`^${field}_refused: a coding task takes no ${field}\\.`);
      const filed = await app.file("core.a", { [field]: value });
      check("Refused", "filing", !filed.ok && named.test(filed.error), `a filing sending ${field} is refused by name (${JSON.stringify(filed)})`);
      const update = await app.act("updateTask_tasks", { id: held, input: { [field]: value } });
      check("Refused", "update", update?.ok === false && named.test(update.error), `an update sending ${field} is refused by name (${JSON.stringify(update)})`);
    }
    check("Refused", "nothing-filed", (await app.rows()).length === before + 1, "nothing refused was filed");
  }
  // Model: one the coder's agent lists runs, and is frozen; one it doesn't is refused with those it does.
  {
    const asked = idOf(await app.run("core.a", { model: "alpha-m2" }, "model-run"), "the task naming a model");
    const runs = tell.over("Model runs", app.ran("model-run"));
    const [record] = await app.records(asked);
    check("Model", "runs", runs.length === 1 && runs[0]!.model === "alpha-m2" && record?.frozenModel === "alpha-m2", `a listed model runs and is frozen (ran ${runs.map((r) => label(r.model)).join(",")}, froze ${label(record?.frozenModel)})`);
    const unlisted = await app.file("core.a", { model: "beta-m9" }, { goal: "model-unlisted" });
    check("Model", "unlisted", !unlisted.ok && /^model_unlisted: .*beta-m9.*"alpha-m1" and "alpha-m2"/.test(unlisted.error) && app.ran("model-unlisted").length === 0, `a model alpha doesn't list is refused naming those it does (${JSON.stringify(unlisted)})`);
  }

  // Default: a task naming no model, claimed again after alpha's listed default moved, keeps alpha-m1.
  const unnamed = idOf(await app.run("core.a", undefined, "default-run"), "the filing with no model");
  listedDefault = "alpha-m2";
  await app.release(unnamed);
  {
    const runs = app.ran("default-run");
    const fresh = app.ran("kick").at(-1);
    check("Default", "retry-frozen", runs.length === 2 && runs[1]!.model === "alpha-m1", `a retry runs the frozen model alpha-m1 (ran ${runs.map((r) => label(r.model)).join(",")})`);
    check("Default", "moved", fresh?.model === "alpha-m2", `the default did move: a fresh task runs alpha-m2 (${label(fresh?.model)})`);
  }

  // Outdated: a task the filing check never stamped, as an earlier build left it, is refused at its claim by name.
  {
    const held = idOf(await app.file("core.a", undefined, { goal: "outdated-run", held: true }), "the outdated task");
    const refused = await app.release(held, (stored) => unstamped(stored, { harness: "beta", model: "beta-m9" }));
    check("Outdated", "refused", /was filed before a coding task took its agent/.test(refused?.error ?? "") && app.ran("outdated-run").length === 0, `an unstamped task is refused by name, and nothing runs (${refused?.status}: ${refused?.error})`);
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
    check("Resume", "door-refused", said !== undefined && /ran before its coder was recorded with it/.test(said) && !app.reports.some((r) => r.prompt.includes("resume-door-line")), `a door talk on a pre-freeze run is refused by name (${said})`);
    await app.release(done);
    const runs = app.ran("resume-run");
    check("Resume", "fresh-session", runs.length === 2 && runs[1]!.resume === null, `the next claim starts a fresh session (resumed ${runs.map((r) => r.resume).join(",")})`);
  }

  // Mode, at filing.
  {
    const before = (await app.rows()).length;
    for (const mode of ["review", "constructor", "toString"]) {
      const refused = await app.file("core.a", { mode });
      check("Mode", "unknown", !refused.ok && new RegExp(`mode_unknown: this app has no mode "${mode}"\\. Its modes are "implement" and "answer"`).test(refused.error), `mode ${mode} is refused at filing, naming it and the modes (${JSON.stringify(refused)})`);
    }
    const noIssue = await app.file("core.a", { mode: "implement" });
    check("Mode", "needs-issue", !noIssue.ok && /mode_needs_input: mode "implement" needs "issue"/.test(noIssue.error), `implement with no issue is refused naming issue (${JSON.stringify(noIssue)})`);
    check("Mode", "nothing-filed", (await app.rows()).length === before, "nothing refused was filed");
  }
  // Mode update: before the first claim, an update is checked as a filing is; after it, the mode is frozen.
  {
    const held = idOf(await app.file("core.a", { mode: "answer" }, { goal: "mode-update", held: true }), "the update task");
    for (const [input, code] of [
      [{ mode: "review" }, "mode_unknown"],
      [{ mode: "implement" }, "mode_needs_input"],
    ] as const) {
      const update = await app.act("updateTask_tasks", { id: held, input });
      check("Mode update", "refused", update?.ok === false && update.error.startsWith(`${code}: `), `updating to ${JSON.stringify(input)} is refused with ${code} (${JSON.stringify(update)})`);
    }
    await app.release(held);
    const frozen = idOf(await app.run("core.a", undefined, "mode-frozen"), "the frozen task");
    await app.act("updateTask_tasks", { id: frozen, input: { mode: "implement", issue: "FIX-11" } });
    await app.release(frozen);
    const runs = app.ran("mode-frozen");
    check("Mode update", "frozen", runs.length === 2 && runs.every((r) => r.prompt.startsWith("mode answer")), `after the first claim the mode stays the frozen answer (ran ${runs.map((r) => r.prompt.split(" |")[0]).join(",")})`);
  }

  // A held no-mode task for the redeploy, and a task claimed once in answer, before the default changes.
  const heldAnswer = idOf(await app.file("core.a", undefined, { goal: "held-before-default", held: true }), "the held task");
  const claimedAnswer = idOf(await app.run("core.a", undefined, "claimed-before-default"), "the claimed task");
  const onBeta = idOf(await app.run("core.b", undefined, "coder-moves"), "the task on beta");
  const reviewed = idOf(await app.run("core.reviewer", undefined, "review-flip"), "the review task");
  await app.state.dispose();

  // ── Redeployed: the default mode is implement, worker b's file names alpha, and the reviewer's turns review on. ──
  const again = await boot({ workers: { ...workers, b: "harness: alpha\n", reviewer: "harness: alpha\nreview: true\n" }, commits: true, defaultMode: "implement", again: app });
  {
    const noIssue = await again.file("core.a");
    check("Mode", "default-needs-issue", !noIssue.ok && /mode_needs_input: mode "implement" needs "issue"/.test(noIssue.error), `with an implement default, a filing with no mode and no issue is refused (${JSON.stringify(noIssue)})`);
    await again.release(heldAnswer);
    check("Mode", "held-keeps", again.ran("held-before-default").some((r) => r.prompt.startsWith("mode answer")), "a task filed while the default was answer keeps answer at its first claim");
    await again.release(claimedAnswer);
    check("Mode", "claimed-keeps", again.ran("claimed-before-default").some((r) => r.prompt.startsWith("mode answer")), "a task claimed in answer runs answer again after the default changed");
    // Freeze: a task claimed on beta before its worker's file named alpha keeps beta, for a line in its session and a retry.
    const session = (await again.row(onBeta))?.run?.sessionId;
    const said = session === undefined ? "no session" : await again.say(session, "door-line: and the archived rows?");
    const talk = again.reports.filter((r) => r.prompt.includes("door-line"));
    check("Freeze", "door-talk", said === undefined && talk.length === 1 && talk[0]!.harness === "beta", `a line in its session runs on beta (said ${said}, ran ${talk.map((r) => r.harness).join(",")})`);
    await again.release(onBeta);
    const retried = again.ran("coder-moves");
    check("Freeze", "retry", retried.length === 1 && retried[0]!.harness === "beta", `a retry runs on beta (ran ${retried.map((r) => r.harness).join(",")})`);
    const now = await again.run("core.b", { issue: "FIX-14" }, "coder-moved");
    check("Freeze", "file-moved", now.ok && again.ran("coder-moved")[0]?.harness === "alpha", `the file did move: a fresh task on worker b runs on alpha (${JSON.stringify(now)}, ran ${again.ran("coder-moved").map((r) => r.harness).join(",")})`);
    // Review: claimed again after the worker's review flipped, it keeps the review its first claim froze.
    const kept = await again.release(reviewed);
    const fresh = await again.run("core.reviewer", { issue: "FIX-20" }, "review-fresh");
    const freshRow = fresh.ok ? await again.ended(fresh.taskId) : undefined;
    check("Review", "frozen", kept?.status === "done", `a retry after review flipped on runs the frozen review off (${kept?.status})`);
    check("Review", "flipped", freshRow !== undefined && freshRow.status !== "done", `the flip took: a fresh task on the reviewer waits for review (${freshRow?.status})`);
  }
  await again.state.dispose();

  // ── A task stored in implement whose mode then requires a field it lacks. ──
  {
    const first = await boot({ workers: { a: "harness: alpha\n" } });
    const held = idOf(await first.file("core.a", { mode: "implement", issue: "FIX-13" }, { goal: "requires-gained", held: true }), "the implement task");
    await first.state.dispose();
    const second = await boot({ workers: { a: "harness: alpha\n" }, implementRequires: ["issue", "project"], again: first });
    const refused = await second.release(held);
    check("Mode", "requires-gained", /mode_needs_input: mode "implement" needs "project"/.test(refused?.error ?? "") && second.ran("requires-gained").length === 0, `refused at claim, naming the field (${refused?.error})`);
    await second.state.dispose();
  }

  // ── Plan: a coder on the read-only planner only plans. ──
  {
    const plans = await boot({ workers: { p: "harness: planner\n" } });
    const planned = idOf(await plans.run("core.p", undefined, "plan-run"), "the plan filing");
    const runs = plans.ran("plan-run");
    const [record] = await plans.records(planned);
    check("Plan", "planner", runs.length === 1 && runs[0]!.harness === "planner" && runs[0]!.access === "read-only" && record?.frozenPlan === true, `it runs as a plan run (ran ${runs.map((r) => `${r.harness}/${r.access}`).join(",")}, frozen plan ${record?.frozenPlan})`);
    await plans.state.dispose();
  }

  // ── Postcheck: the planner's vendor limit failed, so its runs do what they're told. ──
  {
    const leaky = await boot({ workers: { p: "harness: planner\n" }, leakyPlanner: true });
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
      if (refusal === null) check("Postcheck", "others-move", ended?.status === "done", `${goal}: a plan run while another task branches and git fetches and packs passes (${ended?.status}: ${ended?.error})`);
      else check("Postcheck", "by-name", ended?.status !== "done" && refusal.test(ended?.error ?? ""), `${goal}: fails by name (${ended?.status}: ${ended?.error})`);
    }
    hooks.during = undefined;
    await leaky.state.dispose();
  }

  rmSync(APPS, { recursive: true, force: true });
  evidence.unshift(`${[...graded.values()].reduce((a, b) => a + b, 0)} assertions over ${graded.size} signals (${[...graded].map(([signal, n]) => `${signal} ${n}`).join(", ")})`);
  ctx.evidence(evidence.join(" · "));
  })
  .run();
