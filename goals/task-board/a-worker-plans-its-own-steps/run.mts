/**
 * Goal check for FIX-3302 D2: a worker's own steps are tasks for `"self"` on
 * its board. Filed from a task turn and from a conversation turn, each step is
 * stored under the worker's id, started by the board once its deps end (a
 * delegate's task among them), and run in a session of its own; a task's
 * steps are its children, read back as a tree with `listTasks({ under })`,
 * and the task ends after them; a conversation is woken by its last step's
 * ending. The legs and what each must fail are in goal.md.
 *
 * Run: pnpm tsx goals/task-board/a-worker-plans-its-own-steps/run.mts
 * Legs: GOAL_LEGS=a,b,c (default: all)
 * Control: GOAL_CONTROL=deps-across (today's main: a step may not depend on a delegate's task)
 */
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { defineSessionBoard, workerConfigSchema, workerFlow, workerTaskEntry, type WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import {
  RUN_STAMP,
  actingAs,
  goalTmpDir,
  runGoal,
  runPatchedGoal,
  silentLogger,
  type ModulePatch,
  workforceFolders,
  workforceTree
} from "../../lib/index.mts";
import { sleep } from "../../lib/time.mts";

const USER_ID = "u_plans_its_steps";
const ORG_ID = "org_plans_its_steps";
const SCRATCH = goalTmpDir("a-worker-plans-its-own-steps");
const DESK = "crew.desk";
const WRITER = "crew.writer";
const RESEARCHER = "crew.researcher";
const QUIET_BUDGET_MS = 60_000;
/** How long the researcher's turn takes: long enough that a step depending on it would start first if nothing held it. */
const RESEARCH_MS = 1_500;

const CONTROL = process.env.GOAL_CONTROL ?? "";
const CONTROLS: Record<string, { patches: ModulePatch[]; assertions: string[] }> = {
  // Today's main: a step sits on a ledger of its own, and a step that depends on a
  // task for a delegate is refused `deps_across_ledgers`.
  "deps-across": {
    assertions: ["a:dep-after-delegate", "b:dep-after-delegate"],
    patches: [
      {
        module: "packages/workforce/src/conversation-board/board.ts",
        from: String.raw`      return \{ \.\.\.init, assignee: ownSteps \};`,
        to:
          '      if ((init.deps ?? []).some((dep) => ref.get(dep)?.assignee !== ownSteps)) throw new TaskWriteRefusedError("deps_across_ledgers", "a step depends only on steps. Nothing was filed.");\n' +
          "      return { ...init, assignee: ownSteps };"
      }
    ]
  }
};
if (CONTROL !== "" && CONTROLS[CONTROL] === undefined) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const control = CONTROL === "" ? undefined : CONTROLS[CONTROL]!;
if (control !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: control.patches, scratch: SCRATCH, label: `control ${CONTROL}:` }).status);
}

const legs = new Set((process.env.GOAL_LEGS ?? "a,b,c").split(",").map((s) => s.trim()).filter(Boolean));
const say = (s: string) => console.error(`[plans-its-steps ${new Date().toISOString().slice(11, 19)}] ${s}`);
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 600);
const word = (w: string) => `${w}-${RUN_STAMP}`;

/** A filing a turn makes: for the worker itself unless it names an assignee. `deps` name earlier filings by their `key`. */
type Filing = { key: string; goal: string; assignee?: string; deps?: string[] };

/**
 * What each turn files, by the goal of the task it works or the message that
 * opened it. A turn files only on its first run; a turn an ending woke
 * (`Task "..."`) answers FINAL with the endings it read.
 */
const SCRIPT = new Map<string, Filing[]>();
/** Every turn, as it ran: the worker, its session, and the message it was given. */
const TURNS: Array<{ worker: string; session: string; message: string }> = [];
/** The ids each filing was stored under, by its key. */
const FILED = new Map<string, string>();

function scriptedFlow(installation: WorkerInstallation) {
  const board = defineSessionBoard({ installation, flowKind: "scripted" });
  const doorInput = z.object({ message: z.string() });
  const ran = new Set<string>();
  const turn = handler({
    name: "plans-its-steps-turn",
    inputSchema: doorInput,
    outputSchema: z.unknown(),
    resources: { ...installation.resources, ...board.resources },
    execute: async (input, rawCtx) => {
      const ctx = rawCtx as unknown as BlockContext;
      const worker = String((ctx.session.state as Record<string, unknown>).workerId);
      TURNS.push({ worker, session: ctx.session.identity.id, message: input.message });
      if (input.message.startsWith('Task "')) return `FINAL after: ${input.message.slice(0, 200)}`;
      if (worker === RESEARCHER) {
        await sleep(RESEARCH_MS);
        return `FACT ${RUN_STAMP}`;
      }
      const key = [...SCRIPT.keys()].find((k) => input.message.includes(k));
      if (key === undefined || ran.has(key)) return `${input.message.slice(0, 80)}#done`;
      ran.add(key);
      const ref = await board.board.turnResolver(ctx as never);
      for (const filing of SCRIPT.get(key)!) {
        const deps = (filing.deps ?? []).map((dep) => FILED.get(dep)).filter((id): id is string => id !== undefined);
        try {
          const row = await ref!.createTask({ goal: filing.goal, assignee: filing.assignee ?? "self", ...(deps.length > 0 ? { deps } : {}) });
          FILED.set(filing.key, row.id);
        } catch (error) {
          say(`${worker}'s filing of ${filing.key} was refused: ${errorText(error)}`);
        }
      }
      return `${worker} filed ${SCRIPT.get(key)!.length}`;
    }
  });
  const planned = board.planned(turn);
  const resolveWorker = handler({
    name: "plans-its-steps-resolve-worker",
    inputSchema: z.unknown(),
    outputSchema: z.object({ worker: z.string() }),
    resources: { ...installation.resources },
    execute: async (_input, ctx) => ({ worker: (await installation.resolveWorker(ctx, "scripted")).id })
  });
  return defineFlow({
    kind: "scripted",
    configSchema: workerConfigSchema(),
    session: { ...installation.session(board.sessionStateShape), serverOwned: [...board.serverOwned] },
    resources: { ...installation.resources, ...board.resources },
    request: { hooks: { requestStarted: [resolveWorker] } },
    actions: {
      respond: { inputSchema: doorInput.strict(), block: planned, userMessage: (i: { message: string }) => i.message },
      ...board.actions
    },
    views: { ...board.views },
    internal: { actions: board.entries(planned) },
    task: { actions: { work: workerTaskEntry({ name: "plans-its-steps-task", turn: planned }) } }
  } as never);
}

const TREE = workforceTree([
  { id: DESK, declared: { flow: "scripted", description: "The person's desk.", delegates: [WRITER, RESEARCHER] }, body: "" },
  { id: WRITER, declared: { flow: "scripted", description: "Writes, a step at a time.", delegates: [RESEARCHER] }, body: "" },
  { id: RESEARCHER, declared: { flow: "scripted", description: "Finds facts." }, body: "" }
]);

function startHost(db: string) {
  return createFlowState({
    kits: [workforce()],
    folders: workforceFolders(TREE),
    fill: { [workforce.slots.workerFlows]: { scripted: workerFlow(scriptedFlow, { roles: ["contributor", "manager"] }) } },
    stores: { default: { primary: sqliteStores({ filename: db }) } },
    logger: silentLogger,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
    }
  } as never);
}

type Host = ReturnType<typeof startHost>;

async function quiet(host: Host): Promise<boolean> {
  const stores = (await host.getRuntime()).stores as any;
  const running = async () => (await stores.request.list({ status: "in_progress", orderBy: "none", limit: 1 })).length;
  for (const deadline = Date.now() + QUIET_BUDGET_MS; Date.now() < deadline; await sleep(100)) {
    if ((await running()) === 0) {
      await sleep(1_500);
      if ((await running()) === 0) return true;
    }
  }
  return false;
}

await runGoal(async (failures, tell) => {
  const db = join(SCRATCH, `${RUN_STAMP}.sqlite`);
  say(`store ${db}; legs ${[...legs].join(", ")}`);
  const host = startHost(db);
  const notes: string[] = [];
  try {
    const http = actingAs((await host.getRouter()) as any, USER_ID);
    /** A board as the person's app reads it: the board's `listTasks_tasks`, its whole list or the tree under a task. */
    const list = async (session: string, filter: Record<string, unknown> = {}): Promise<Task[]> =>
      ((await http.act("scripted", session, "listTasks_tasks", filter)) as { tasks?: Task[] }).tasks ?? [];
    const read = async (session: string, id: string | undefined): Promise<Task | undefined> => (await list(session)).find((row) => row.id === id);

    /** The person's own steps' checks: stored under the worker, run once each in a session of their own. */
    const claimedOnce = (leg: string, steps: Array<Task | undefined>, filer: string, filerSession: string) => {
      const bad = steps.filter((row) => row === undefined || row.assignee !== filer || row.attempts !== 1 || row.run?.sessionId === undefined || row.run.sessionId === filerSession);
      const sessions = new Set(steps.map((row) => row?.run?.sessionId));
      if (steps.length === 0 || bad.length > 0 || sessions.size !== steps.length) {
        failures.push(`${leg}:claimed-once — wanted each step for ${filer}, on attempt 1, in a session of its own; read ${show(steps.map((row) => row && [row.goal.slice(0, 30), row.assignee, row.attempts, row.run?.sessionId]))}`);
      }
    };
    const depAfterDelegate = (leg: string, step: Task | undefined, delegate: Task | undefined) => {
      if (step?.status !== "done" || delegate?.status !== "done" || (step.startedAt ?? 0) < (delegate.completedAt ?? Number.POSITIVE_INFINITY)) {
        failures.push(`${leg}:dep-after-delegate — wanted the dependent step to start after the delegate's task ended; step ${show(step && [step.status, step.startedAt])}, delegate's ${show(delegate && [delegate.status, delegate.completedAt])}`);
      }
    };

    // ---- a. from a task turn: the steps are the task's children ---------------------------
    if (legs.has("a")) {
      const desk = await http.open("scripted", { workerId: DESK });
      const task = word("a-write");
      SCRIPT.set(task, [
        { key: "a-research", goal: `${word("a-research")} find the fact`, assignee: RESEARCHER },
        { key: "a-outline", goal: word("a-outline") },
        { key: "a-draft", goal: word("a-draft"), deps: ["a-outline", "a-research"] }
      ]);
      // The outline's own turn files a step of its own: a third level.
      SCRIPT.set(word("a-outline"), [{ key: "a-sub", goal: word("a-sub") }]);
      const filed = await http.act("scripted", desk, "createTask_tasks", { goal: task, assignee: WRITER });
      if (filed?.ok !== true) throw new Error(`the desk's filing was refused: ${show(filed)}`);
      // The task's status while its children are open, sampled as the app reads it.
      const seen = new Set<string>();
      const sampling = (async () => {
        for (let i = 0; i < 600; i += 1) {
          const row = await read(desk, filed.taskId);
          if (row !== undefined) seen.add(row.status);
          if (row?.status === "done" || row?.status === "failed") return;
          await sleep(50);
        }
      })();
      if (!(await quiet(host))) failures.push(`a:quiet — the run didn't settle in ${QUIET_BUDGET_MS} ms`);
      await sampling;
      const top = await read(desk, filed.taskId);
      const tree = tell.over("a · the tree under the task, as listTasks reads it", await list(desk, { under: filed.taskId }));
      const byId = new Map(tree.map((row) => [row.id, row]));
      const [research, outline, draft, sub] = ["a-research", "a-outline", "a-draft", "a-sub"].map((key) => byId.get(FILED.get(key) ?? ""));
      const levels = (id: string | undefined): number => {
        let depth = 0;
        for (let at = id === undefined ? undefined : byId.get(id); at !== undefined; at = at.parent === undefined ? undefined : byId.get(at.parent)) depth += 1;
        return depth;
      };
      const want = [research, outline, draft, sub].map((row) => row?.id);
      if (tree.length !== 4 || want.some((id) => id === undefined || !byId.has(id)) || levels(FILED.get("a-sub")) !== 2 || outline?.parent !== filed.taskId) {
        failures.push(`a:tree — wanted listTasks under the task to read its four rows, three levels with the task; read ${show(tree.map((row) => [row.goal.slice(0, 30), row.parent]))}`);
      }
      depAfterDelegate("a", draft, research);
      claimedOnce("a", [outline, draft, sub], WRITER, top?.run?.sessionId ?? "");
      const lastChild = Math.max(...[research, outline, draft, sub].map((row) => row?.completedAt ?? Number.POSITIVE_INFINITY));
      if (!seen.has("waiting") || top?.status !== "done" || (top.completedAt ?? 0) < lastChild) {
        failures.push(`a:parent-ends-last — wanted the task to read waiting on its children and end after the last; it read ${show([...seen])}, ended ${top?.status} at ${top?.completedAt}, last child ${lastChild}`);
      }
      const result = ((await http.act("scripted", desk, "getTask_tasks", { id: filed.taskId })) as { task?: Task }).task?.output;
      if (typeof result !== "string" || !result.startsWith("FINAL")) {
        failures.push(`a:answers — wanted the task's result to be the turn its children's ending woke; read ${show(result)}`);
      }
      notes.push(`a: tree ${tree.length} rows; draft started ${(draft?.startedAt ?? 0) - (research?.completedAt ?? 0)} ms after the research ended; task read ${[...seen].join("/")}; result ${show(result)}`);
    }

    // ---- b and c. from a conversation turn, with no parent task: the last step wakes it ----
    const fromConversation = async (leg: "b" | "c", plan: Filing[], dependent: string, last: string, others: string[]) => {
      const writer = await http.open("scripted", { workerId: WRITER });
      const message = word(`${leg}-plan`);
      SCRIPT.set(message, plan);
      const before = TURNS.length;
      await http.act("scripted", writer, "respond", { message });
      if (!(await quiet(host))) failures.push(`${leg}:quiet — the run didn't settle in ${QUIET_BUDGET_MS} ms`);
      const board = await list(writer);
      const rows = plan.map((filing) => board.find((row) => row.id === FILED.get(filing.key)));
      const of = (key: string) => rows[plan.findIndex((filing) => filing.key === key)];
      const delegate = plan.find((filing) => filing.assignee !== undefined)!;
      depAfterDelegate(leg, of(dependent), of(delegate.key));
      const steps = plan.filter((filing) => filing.assignee === undefined).map((filing) => of(filing.key));
      claimedOnce(leg, steps, WRITER, writer);
      // Woken once by the last step's ending; another step's ending is a line. (A delegate's
      // task's ending wakes the turn or not by the conversation's own policy, as it always has.)
      const woken = tell.over(`${leg} · the turns its endings woke`, TURNS.slice(before).filter((t) => t.session === writer && t.message.startsWith('Task "')));
      const lastId = FILED.get(last);
      const othersWoke = woken.filter((t) => others.some((key) => FILED.get(key) !== undefined && t.message.includes(`(${FILED.get(key)})`)));
      if (lastId === undefined || woken.filter((t) => t.message.includes(`(${lastId})`)).length !== 1 || othersWoke.length !== 0) {
        failures.push(`${leg}:woken — wanted the conversation woken once, by its last step's ending; woken by ${show(woken.map((t) => t.message.slice(0, 80)))}`);
      }
      if (plan.some((filing) => of(filing.key)?.parent !== undefined)) failures.push(`${leg}:no-parent — a step filed from a conversation turn has a parent: ${show(rows.map((row) => row?.parent))}`);
      notes.push(`${leg}: ${steps.length} steps, ${woken.length} woken turn(s); dependent started ${(of(dependent)?.startedAt ?? 0) - (of(delegate.key)?.completedAt ?? 0)} ms after the delegate's task ended`);
    };
    if (legs.has("b")) {
      await fromConversation(
        "b",
        [
          { key: "b-research", goal: `${word("b-research")} find the fact`, assignee: RESEARCHER },
          { key: "b-outline", goal: word("b-outline") },
          { key: "b-draft", goal: word("b-draft"), deps: ["b-outline", "b-research"] }
        ],
        "b-draft",
        "b-draft",
        ["b-outline"]
      );
    }
    // A different shape: the delegate's task in the middle, and a step after both branches.
    if (legs.has("c")) {
      await fromConversation(
        "c",
        [
          { key: "c-one", goal: word("c-one") },
          { key: "c-research", goal: `${word("c-research")} find the fact`, assignee: RESEARCHER, deps: [] },
          { key: "c-two", goal: word("c-two"), deps: ["c-research"] },
          { key: "c-three", goal: word("c-three"), deps: ["c-one", "c-two"] }
        ],
        "c-two",
        "c-three",
        ["c-one", "c-two"]
      );
    }
  } finally {
    await host.dispose();
  }
  for (const note of notes) say(note);
  if (control !== undefined) {
    for (const assertion of control.assertions) {
      if (!legs.has(assertion.split(":")[0]!)) continue;
      const named = failures.some((f) => f.startsWith(`${assertion} `));
      failures.unshift(named ? `control ${CONTROL}: ${assertion} failed, as it must` : `control ${CONTROL}: ${assertion} did NOT fail, so the check can't see what the control removes`);
    }
  }
  return { failures, evidence: `n/a (scripted); ${notes.join(" | ")}` };
});
