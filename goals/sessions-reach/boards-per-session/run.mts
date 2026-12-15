/**
 * Goal check: boards are per session (FIX-2946). em files a task in one
 * conversation on a real model; coder works it in its own session and files a
 * sub-task there, on its own session's board; coder's task settles on the
 * conversation's board; em's turn starts once; and Shift Manager's screens,
 * opened before any of it, show the task and the late sub-task. The rows, the
 * assertions and what the control fails are in goal.md.
 *
 * Per store (SQLite, Postgres): a real `serve()` host on a bound port with
 * push, the workforce kit (em on its built-in `agent` flow, coder and tester on
 * goal-local flows) and the harness kit (for the coding board view). The
 * person is one verified user; every action goes through the host's door.
 * Every screen is the client's own `watchView` (poll off) over its own socket,
 * on the views Shift Manager reads: the Inbox view (its Tasks board and Inbox),
 * the conversation board view (its TASKS panel and a task's screen), the
 * coding board view. em's turns are the session turns view's answer. No grade
 * reads a filing's or a settle's return.
 *
 * Run: pnpm tsx goals/sessions-reach/boards-per-session/run.mts
 * Fixture: GOAL_FIXTURE=<file in fixtures/> (default `default.json`)
 * Stores: GOAL_STORES=sqlite,postgres (default both)
 * Attempts: GOAL_ATTEMPTS=<n> fresh hosts per store until em's first turn files (default 3)
 * Controls: GOAL_CONTROL=topic-off, applied as a scratch patch as this process
 *   loads its modules (`goals/lib/module-patch.mts`).
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { createModelResolver, defineFlow, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { createClient, type Client } from "@flow-state-dev/client";
import { watchView } from "@flow-state-dev/client/internal";
import { createFlowState, type FlowState, type StoreAdapter } from "@flow-state-dev/engine";
import { serve, type ServeHandle } from "@flow-state-dev/node";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { postgresStores } from "@flow-state-dev/store-postgres";
import { scriptedHarness } from "@flow-state-dev/harness-manager";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { codingBoardViewRef } from "@flow-state-dev/harness-manager/browser";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import {
  defineSessionBoard,
  messageReceivedEntry,
  workerConfigSchema,
  workerFlow,
  workerMessagesResources,
  workerTaskEntry,
  type WorkerInstallation,
  type WorkerManifest
} from "@flow-state-dev/workforce";
import { conversationBoardViewRef, inboxViewRef, sessionTurnsViewRef } from "@flow-state-dev/workforce/browser";
import { workforce } from "@flow-state-dev/workforce/kit";
import { startPostgres, type RunningPostgres } from "../../lib/postgres.mts";
import {
  REPO_ROOT,
  RUN_STAMP,
  gatewayModel,
  goalModel,
  goalTmpDir,
  keysServing,
  loadFixture,
  runGoal,
  runPatchedGoal,
  silentLogger,
  sleep,
  stripIntentOverrides,
  workforceTree,
  type ModulePatch,
  workforceFolders,
} from "../../lib/index.mts";

stripIntentOverrides();

const SCRATCH = goalTmpDir("boards-per-session");
const CONTROL = process.env.GOAL_CONTROL ?? "";

/** Each control swaps one rule for the wrong one, and must fail the assertion goal.md names. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // No write publishes on the owner's change topic: a read across sessions hears no row filed after it answered.
  "topic-off": [
    {
      module: "packages/engine/src/bus/scope-changes.ts",
      from: String.raw`if \(bus !== undefined && change\.hostHasViews && !change\.lineageShared && change\.storageKey !== undefined && change\.ownerFlowId !== undefined\) \{`,
      to: "if (false) {"
    }
  ]
};
if (CONTROL !== "" && CONTROLS[CONTROL] === undefined) {
  console.error(`unknown GOAL_CONTROL ${JSON.stringify(CONTROL)}; known: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
if (CONTROL !== "" && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: CONTROLS[CONTROL]!, scratch: SCRATCH, label: `control ${CONTROL}:` }).status);
}

const fixture = z.object({ ask: z.string().min(1), subTask: z.string().min(1) }).parse(loadFixture(import.meta.url, process.env.GOAL_FIXTURE ?? "default.json"));
const STORES = (process.env.GOAL_STORES ?? "sqlite,postgres").split(",").map((s) => s.trim()).filter(Boolean) as Array<"sqlite" | "postgres">;
const ATTEMPTS = Number(process.env.GOAL_ATTEMPTS ?? 3);
const MODEL = gatewayModel(goalModel());
const ORG = "acme";
const PERSON = `alice-${RUN_STAMP}`;
/** How soon a screen must show a row after it was filed. */
const SHOWN_WITHIN_MS = 2_000;
/** How long tester holds its answer: the window the late sub-task is graded in, before anything else moves. */
const TESTER_HOLD_MS = 5_000;
/** How long the run waits for em's work to end. */
const QUIET_BUDGET_MS = 240_000;
/** A pause after quiet, so a notice delivered late is counted. */
const GRACE_MS = 5_000;

/**
 * The Vercel AI Gateway's factory, loaded from the package's own entry: under
 * tsx, both a bare import and the resolver's own lookup reach its `.d.ts`.
 */
const { createGateway } = (await import(
  pathToFileURL(join(dirname(createRequire(import.meta.resolve("@flow-state-dev/core")).resolve("@ai-sdk/gateway/package.json")), "dist", "index.js")).href
)) as { createGateway: (options: { apiKey: string }) => unknown };

const EM = "eng.em";
const CODER = "eng.coder";
const TESTER = "eng.tester";
const say = (s: string) => console.error(`[boards-per-session ${new Date().toISOString().slice(11, 19)}] ${s}`);
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 400);

// ── the app ─────────────────────────────────────────────────────────────────

const WORKERS: WorkerManifest[] = [
  {
    id: EM,
    declared: { description: "Hands each feature to the coder as a task.", model: "goal/real", delegates: [CODER] },
    body:
      "You are the engineering manager. When the person asks for a feature, hand it to the coder: file exactly one task " +
      `for \`${CODER}\` with \`createTask\`, its goal the feature in a few words, and do not wait on it. Then end your turn ` +
      "with one line saying you handed it over. Never do the work yourself. When you are told a task ended, tell the person in one line.",
    skills: []
  },
  {
    id: CODER,
    declared: { description: "Builds what a task asks for.", flow: "builder", delegates: [TESTER] },
    body: "",
    skills: []
  },
  { id: TESTER, declared: { description: "Tests what the coder built.", flow: "tester" }, body: "", skills: [] }
];
const TREE = workforceTree(WORKERS);

/**
 * The host over `stores`: the workforce kit (em on its built-in `agent` flow,
 * on the real model; coder on `builder`; tester on `tester`) and the harness
 * kit, which serves the coding board view. No task runs on a harness.
 *
 * coder's turn, on its task: the first files a sub-task for tester on its own
 * session's board and ends; the turn that piece's ending wakes answers, which
 * settles coder's task on the conversation's board.
 */
function buildHost(stores: StoreAdapter): FlowState {
  const doorInput = z.object({ message: z.string() });

  const builderFlow = (installation: WorkerInstallation) => {
    const board = defineSessionBoard({ installation, flowKind: "builder" });
    const turn = handler({
      name: "boards-per-session-builder-turn",
      inputSchema: doorInput,
      outputSchema: z.unknown(),
      resources: { ...installation.resources, ...board.resources },
      execute: async (_input, rawCtx) => {
        const ctx = rawCtx as unknown as BlockContext;
        // This session's own board: the sub-task goes here, never on the conversation's.
        const own = await board.board.resolver(ctx as never);
        if (own === undefined) throw new Error("coder's task session has no board of its own");
        if (own.list().length > 0) return "The CSV export is built, and its tests pass.";
        await own.createTask({ goal: fixture.subTask, assignee: TESTER });
        return "Built it; its tests are filed.";
      }
    });
    return defineFlow({
      kind: "builder",
      configSchema: workerConfigSchema(),
      session: { ...installation.session(board.sessionStateShape), serverOwned: [...board.serverOwned] },
      resources: { ...installation.resources, ...board.resources },
      request: {
        hooks: { requestStarted: [handler({
          name: "boards-per-session-builder-worker",
          inputSchema: z.unknown(),
          outputSchema: z.object({ worker: z.string() }),
          resources: { ...installation.resources },
          execute: async (_input, ctx) => ({ worker: (await installation.resolveWorker(ctx, "builder")).id })
        })] }
      },
      actions: { respond: { inputSchema: doorInput.strict(), block: turn, userMessage: (i: { message: string }) => i.message }, ...board.actions },
      views: { ...board.views },
      internal: { actions: board.entries(turn as never) },
      task: { actions: { work: workerTaskEntry({ name: "boards-per-session-builder-task", turn: turn as never }) } }
    } as never);
  };

  const testerFlow = (installation: WorkerInstallation) => {
    const turn = handler({
      name: "boards-per-session-tester-turn",
      inputSchema: doorInput,
      execute: async () => {
        await sleep(TESTER_HOLD_MS);
        return "The tests pass.";
      }
    });
    const messageTurn = handler({
      name: "boards-per-session-tester-message",
      inputSchema: z.object({ from: z.string(), text: z.string() }).passthrough(),
      execute: async () => "I only test what a task names."
    });
    return defineFlow({
      kind: "tester",
      configSchema: workerConfigSchema(),
      session: installation.session(),
      resources: { ...installation.resources, ...workerMessagesResources },
      actions: { respond: { inputSchema: doorInput, block: turn, userMessage: (i: { message: string }) => i.message } },
      internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "tester", turn: messageTurn }) } },
      task: { actions: { work: workerTaskEntry({ name: "boards-per-session-tester-task", turn }) } }
    } as never);
  };

  // The gateway handed in, not found by the resolver: under tsx its lookup reaches the package's types.
  const real = createModelResolver({ gateways: { vercel: createGateway({ apiKey: process.env.AI_GATEWAY_API_KEY ?? "" }) as never } }) as unknown as (id: string, block?: string) => unknown;
  const modelResolver = Object.assign((id: string, block?: string) => real(id === "goal/real" ? MODEL : id, block), {
    resolveId: (id: string) => (id === "goal/real" ? MODEL : id)
  });
  const workspace = localWorkspaceHost({ root: join(tmpdir(), "boards-per-session-runs"), remotes: { allow: [] }, source: () => ({ kind: "repo", repo: tmpdir() }) });
  const coder = { id: "codex", label: "Codex", agent: scriptedHarness({ stepEveryMs: 1 }).slot, readiness: async () => ({ ready: true }), pass: [] };

  return createFlowState({
    kits: [harnesses({ workspace, logReadiness: false }), workforce({ agent: {} })], folders: workforceFolders(TREE),
    fill: {
      [harnesses.slots.harnesses]: [coder],
      [workforce.slots.workerFlows]: {
        builder: workerFlow(builderFlow, { roles: ["contributor", "manager"] }),
        tester: workerFlow(testerFlow, { roles: ["contributor"] })
      }
    },
    stores: { default: { primary: stores } },
    logger: silentLogger,
    modelResolver,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : null;
    }
  } as never);
}

// ── one store ───────────────────────────────────────────────────────────────

let postgres: RunningPostgres | undefined;

async function storesFor(name: "sqlite" | "postgres", attempt: number): Promise<StoreAdapter> {
  if (name === "sqlite") return sqliteStores({ filename: join(SCRATCH, `${RUN_STAMP}-${CONTROL || "plain"}-${attempt}.db`) });
  postgres ??= await startPostgres({ slug: "boards-per-session" });
  await postgres.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  return postgresStores({ connectionString: postgres.url });
}

/** One board row as the Inbox view answers it: what the Tasks board draws. */
type BoardRow = { id: string; boardRef: string; ownerSessionId: string; assignee: string | null; status: string; createdAt: number | null; completedAt: number | null };
/** What a screen showed, each time it changed. */
type Seen<T> = Array<{ at: number; value: T }>;

/** Watch `ref` with `input` on its own socket, poll off: every answer the screen got, timed. */
function screen<T>(client: Client, ref: Parameters<typeof watchView>[1], input: unknown): { seen: Seen<T>; stop(): void } {
  const seen: Seen<T> = [];
  const stop = watchView(client as never, ref, input, { onValue: (value: unknown) => seen.push({ at: Date.now(), value: value as T }) }, { pollIntervalMs: null });
  return { seen, stop };
}

/** When a screen first showed a row `match` picks, or `undefined`. */
function firstShown<T>(seen: Seen<T>, rowsOf: (value: T) => readonly BoardRow[], match: (row: BoardRow) => boolean): { at: number; row: BoardRow } | undefined {
  for (const answer of seen) {
    const row = rowsOf(answer.value).find(match);
    if (row !== undefined) return { at: answer.at, row };
  }
  return undefined;
}

type Leg = { failures: string[]; evidence: string; filed: boolean };

async function runLeg(name: "sqlite" | "postgres", attempt: number): Promise<Leg> {
  const tag = (assertion: string) => `${assertion}:${name}`;
  const failures: string[] = [];
  const state = buildHost(await storesFor(name, attempt));
  const runtime = await state.getRuntime();
  const handle: ServeHandle = await serve(await state.getRouter(), { port: 0, host: "127.0.0.1", handleSignals: false, shutdownGraceMs: 200 });
  const base = `http://127.0.0.1:${handle.port}`;
  const client = (): Client =>
    createClient({
      userId: PERSON,
      baseUrl: base,
      fetcher: (input, init) => fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), "x-user": PERSON } })
    });
  const running = async () => (await runtime.stores.request.list({ status: "in_progress", orderBy: "none", limit: 1 } as never)).length;
  const screens: Array<{ stop(): void }> = [];
  try {
    const person = client();
    const launch = (await person.flow("agent").createSession({ state: { workerId: EM } })).id;

    // Shift Manager's Tasks board, open before anything is filed, on its own client and socket.
    const boardOpenedAt = Date.now();
    const tasksBoard = screen<{ tasks: BoardRow[] }>(client(), inboxViewRef, {});
    screens.push(tasksBoard);
    for (let i = 0; i < 500 && tasksBoard.seen.length === 0; i += 1) await sleep(10);
    if (tasksBoard.seen.length === 0) throw new Error("setup: the Tasks board never answered");
    // Let its socket settle on its topics before anything is filed.
    await sleep(500);

    say(`${name} #${attempt}: asking em in ${launch}`);
    await person.flow("agent").send("respond", { message: fixture.ask }, { sessionId: launch });

    // em's work ends: its filing turn, coder's task and its sub-task, and em's woken turn.
    const deadline = Date.now() + QUIET_BUDGET_MS;
    for (;;) {
      if ((await running()) === 0) {
        await sleep(GRACE_MS);
        if ((await running()) === 0) break;
      }
      if (Date.now() > deadline) throw new Error("setup: em's work never ended");
      await sleep(250);
    }

    // Each screen's answer now, read afresh over HTTP: the TASKS panel, the coding board, and the Tasks board with done rows.
    const panel = (await person.view(conversationBoardViewRef, { sessionId: launch })).value;
    const coding = (await person.view(codingBoardViewRef(), { sessionId: launch })).value;
    const everyRow = (await person.view(inboxViewRef, { done: true })).value.tasks;
    const emTask = panel.find((row) => row.assignee === CODER);
    // Whether em's first turn filed at all: a model miss, retried, not a board's fault.
    if (emTask === undefined) {
      failures.push(`${tag("em-filed")} · em's turn filed no task for ${CODER}; the TASKS panel shows ${show(panel)}`);
      return { failures, evidence: "", filed: false };
    }

    // task-shown: em's task on the launch chat's board, on Shift Manager's Tasks board within 2 s of its filing.
    const rowsOf = (value: { tasks: BoardRow[] }) => value.tasks;
    const task = firstShown(tasksBoard.seen, rowsOf, (row) => row.id === emTask.id && row.boardRef === `${launch}.tasks`);
    if (task === undefined || task.row.createdAt === null || task.at - task.row.createdAt > SHOWN_WITHIN_MS) {
      failures.push(`${tag("task-shown")} · wanted em's task on the Tasks board within ${SHOWN_WITHIN_MS} ms of its filing; ${task === undefined ? "never shown" : `shown ${task.at - (task.row.createdAt ?? 0)} ms after`}`);
    }

    // late-subtask-shown: coder's sub-task, on the board of a session made after the board opened, within 2 s.
    const sub = firstShown(tasksBoard.seen, rowsOf, (row) => row.assignee === TESTER);
    let subSession: { id: string; createdAt: number } | undefined;
    if (sub !== undefined) {
      const read = await person.sessions.get(sub.row.ownerSessionId);
      subSession = { id: read.id, createdAt: read.createdAt };
    }
    if (sub === undefined || sub.row.createdAt === null || sub.at - sub.row.createdAt > SHOWN_WITHIN_MS) {
      const stored = everyRow.find((row) => row.assignee === TESTER);
      failures.push(
        `${tag("late-subtask-shown")} · wanted coder's sub-task on the Tasks board within ${SHOWN_WITHIN_MS} ms of its filing; ` +
          `${sub === undefined ? `never shown (a fresh read holds ${show(stored === undefined ? null : { id: stored.id, board: stored.boardRef })})` : `shown ${sub.at - (sub.row.createdAt ?? 0)} ms after`}`
      );
    } else if (subSession === undefined || subSession.id === launch || subSession.createdAt <= boardOpenedAt) {
      failures.push(`${tag("late-subtask-shown")} · the sub-task's board is ${show(subSession)}, not a session made after the board opened at ${boardOpenedAt}`);
    }

    // same-task-on-every-screen: the Tasks board (and the Inbox, its one answer), the TASKS panel and the coding board.
    const onBoard = everyRow.some((row) => row.id === emTask.id);
    const onCoding = coding.some((row) => row.id === emTask.id);
    if (!onBoard || !onCoding) failures.push(`${tag("same-task-on-every-screen")} · task ${emTask.id}: Tasks board ${onBoard}, TASKS panel true, coding board ${onCoding}`);

    // settled-once: the task completed, and em's turn after its ending started exactly once.
    const turns = (await person.view(sessionTurnsViewRef(), { sessionId: launch })).value;
    const after = emTask.completedAt === undefined ? [] : turns.filter((turn) => turn.startedAt >= emTask.completedAt!);
    if (emTask.status !== "completed" || after.length !== 1) {
      failures.push(`${tag("settled-once")} · wanted the task completed and one turn of em's after it; task ${show(emTask)}, turns ${show(turns.map((t) => [t.action, t.startedAt]))}`);
    }

    const evidence =
      `${name} #${attempt}: task shown ${task === undefined ? "-" : task.at - (task.row.createdAt ?? 0)} ms, ` +
      `sub-task shown ${sub === undefined ? "-" : sub.at - (sub.row.createdAt ?? 0)} ms (its board ${subSession?.id}, made ${subSession === undefined ? "-" : subSession.createdAt - boardOpenedAt} ms after the board opened), ` +
      `em's turns after the settle ${after.length} (of ${turns.length})`;
    return { failures, evidence, filed: true };
  } finally {
    for (const s of screens) s.stop();
    await handle.close().catch(() => {});
    await state.dispose().catch(() => {});
  }
}

// ── the static sweep ────────────────────────────────────────────────────────

/** Every `.ts`/`.tsx` file under `dir`, from the checkout root. */
function sourcesUnder(dir: string): string[] {
  const root = join(REPO_ROOT, dir);
  if (!existsSync(root)) return [];
  if (statSync(root).isFile()) return [dir];
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => join(dir, file));
}

/** The files under `dirs` whose text `pattern` matches. */
function filesMatching(dirs: readonly string[], pattern: RegExp): string[] {
  return dirs.flatMap(sourcesUnder).filter((file) => pattern.test(readFileSync(join(REPO_ROOT, file), "utf8")));
}

function staticSweep(failures: string[], tell: { over<T>(name: string, list: T[], options?: { emptyIs: string }): T[] }): string {
  const boardSources = ["packages/orchestration/src/tasks", "packages/orchestration/src/task-board", "packages/workforce/src/conversation-board/ledger.ts", "packages/workforce/src/conversation-board/plan.ts"];
  tell.over("no-partition-left · board sources read", boardSources.flatMap(sourcesUnder));
  // A declaration names it as a key; the refusal that names it by its old name (BP-034) only reads it.
  const declared = tell.over("no-partition-left · a board declaring partitionBy", filesMatching(boardSources, /\bpartitionBy\s*:/), { emptyIs: "the claim: no board declares a partition" });
  const named = tell.over(
    "no-partition-left · the partition's helpers named in package source",
    filesMatching(["packages"].flatMap((p) => readdirSync(join(REPO_ROOT, p)).map((pkg) => `${p}/${pkg}/src`)), /\b(findTaskPartitions|boardAboveOf)\b/),
    { emptyIs: "the claim: the partition's helpers are gone" }
  );
  const index = tell.over("no-partition-left · the byTaskId index in orchestration", filesMatching(["packages/orchestration/src"], /\bbyTaskId\b/), { emptyIs: "the claim: no task-id index" });
  if (declared.length + named.length + index.length > 0) failures.push(`no-partition-left · ${show({ declared, named, index })}`);

  // A Shift Manager screen reads a board through a session: the board's session view.
  tell.over("screens-read-across-sessions · Shift Manager sources read", sourcesUnder("packages/shift-manager/src"));
  const throughSession = tell.over("screens-read-across-sessions · a board read through a session", filesMatching(["packages/shift-manager/src"], /\btaskListViewRef\b/), {
    emptyIs: "the claim: no screen reads a board through a session"
  });
  if (throughSession.length > 0) failures.push(`screens-read-across-sessions · ${throughSession.join(", ")} read a board through a session`);
  return `no partition left; no Shift Manager screen reads a board through a session`;
}

// ── the run ─────────────────────────────────────────────────────────────────

await runGoal(async (failures, tell) => {
  const key = keysServing(MODEL).find((k) => (process.env[k] ?? "") !== "");
  if (key === undefined) return { failures: [`blocked: no key here serves ${MODEL}; none of ${keysServing(MODEL).join(", ")} is set`], evidence: "" };
  const evidence: string[] = [staticSweep(failures, tell)];
  try {
    for (const name of STORES) {
      let leg: Leg | undefined;
      for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        leg = await runLeg(name, attempt);
        if (leg.filed) break;
        say(`${name} #${attempt}: em filed nothing; ${attempt < ATTEMPTS ? "again on a fresh host" : "no attempts left"}`);
      }
      failures.push(...leg!.failures);
      if (leg!.evidence !== "") evidence.push(leg!.evidence);
    }
  } finally {
    await postgres?.stop();
  }
  return { failures, evidence: `model ${MODEL}; ${evidence.join(" · ")}` };
});
