/**
 * Goal check — a team declared entirely in files has work filed by one worker
 * and run to completion by another, with nothing in a file declaring a board.
 *
 * **Model-free on purpose.** Nothing here is a judgment call: a task is filed,
 * a board runs it, a side effect happens or it does not. Putting a model in
 * the loop would add a way to fail that has nothing to do with the claim.
 *
 * What the tree contributes, and the code does not: who files (the worker
 * whose file names `delegates:`), whom it files for, and which flow each runs
 * on. No file declares a board, and none names where the work is kept: the
 * board is the filer's own conversation's, kept in that conversation's session,
 * which is why leg 0 greps the whole tree for its id and fails if it is there.
 *
 * Legs:
 *   0  the tree declares no board, and never names where the work is kept
 *   a  the tree alone produces the roster and the workers' flows
 *   b  the filer's conversation lists its delegate as taking a task
 *   c  the filer files one task through its own conversation's action
 *   d  the conversation's board hands it to the delegate, whose run really ran
 *   e  the task is completed on the filer's own conversation's board, read
 *      straight out of storage, and nowhere at org scope
 *
 * Built on the goal DSL. Leg a reads the tree and starts the app, and the
 * legs after it read what it left; leg 0 runs last, since its second half
 * looks for the conversation's session id. A tree that does not load ends the
 * run there.
 *
 * Controls (GOAL_CONTROL=...), each perturbing THIS FILE, never the tree:
 *   no-delegates  the kit reads a copy of the tree whose filer's file has
 *                 no `delegates:` line, written here (the tree is untouched).
 *                 Must fail b:listed and c:filed: nothing grants it the task
 *                 tools, so its filing is refused; d:ran and e:one-row follow.
 *   hollow-run    the delegate's run writes nothing outside the board. Must
 *                 fail d:ran only: the board still reports the task done.
 *
 * Run: pnpm tsx goals/coordinator-boards/it-runs-a-row-a-file-declared-board-holds/run.mts
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import {
  workerConfigSchema,
  workerFlow,
  workerMessagesResources,
  workerTaskEntry,
  type WorkerInstallation
} from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { goalTmpDir, actingAs, hearsMessages, readTree, silentLogger, untilIdle, workforceTree, workforceFolders } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { sessionBoardRows } from "../../lib/session-boards.mts";
import { errorText } from "@flow-state-dev/core/helpers";

const TREE = fileURLToPath(new URL("./fixtures/workforce", import.meta.url));
const USER_ID = "u_mailbox_boards";
const ORG_ID = "org_mailbox_boards";

/** Where the delegate's run leaves its proof. A real file, not a counter. */
const OUTBOX = join(goalTmpDir("coordinator-boards"), "ran.txt");

/** Every file in the tree, so leg 0 can look for what no file may say. */
function treeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? treeFiles(path) : [path];
  });
}

/** What leg a leaves for the legs after it. */
interface Started {
  filer: { id: string };
  delegate: { id: string };
  filerKind: string;
  delegateKind: string;
  runtime: Awaited<ReturnType<ReturnType<typeof createFlowState>["getRuntime"]>>;
  act: ReturnType<typeof actingAs>["act"];
  conversation: string;
  /** The goal leg c files. */
  goal?: string;
  takes?: string;
  only?: { board: string; row: Task };
}

await goal("coordinator-boards › it runs a row a file-declared board holds", { model: "n/a" })
  .control("no-delegates", { mustFail: ["b:listed", "c:filed"], alsoRed: ["d:ran", "e:one-row"] })
  .control("hollow-run", { mustFail: ["d:ran"] })
  .setup(() => {
    mkdirSync(join(OUTBOX, ".."), { recursive: true });
    writeFileSync(OUTBOX, "", "utf8");
    return { started: {} as Started };
  })
  .leg("a", "the tree alone produces the roster and the workers' flows", async ({ control, started, defer }) => {
    // The kit's own reader; whether the whole tree loads is graded by the app's start below.
    const roster = await readTree(TREE);
    // The folder the app installs: the tree, or under the control a copy whose
    // files carry no `delegates:` line.
    const directory =
      control === "no-delegates"
        ? workforceTree(
            roster.workers.map((w) => {
              const { delegates: _dropped, ...declared } = w.declared as Record<string, unknown>;
              return { ...w, declared };
            }),
            {},
            [TREE]
          )
        : TREE;
    // Read off the FILES, never hardcoded: the filer is the worker whose file
    // names delegates, and its first delegate is the one it files for.
    const filer = roster.workers.find((w) => Array.isArray(w.declared.delegates) && (w.declared.delegates as unknown[]).length > 0);
    if (filer === undefined) throw new Error("a: no worker file in the tree names delegates");
    const delegate = roster.workers.find((w) => w.id === (filer.declared.delegates as string[])[0]);
    if (delegate === undefined) throw new Error("a: the filer's delegate is declared by no file");
    const filerKind = String(filer.declared.flow);
    const delegateKind = String(delegate.declared.flow);

    // ---- the two flows. Neither names a ledger, a board or a partition. -------
    const doorInput = z.object({ message: z.string() });

    const filerTurn = handler({ name: "row-goal-filer-turn", inputSchema: doorInput, execute: async () => "Noted." });
    // The board is the builder's: the filer declares its turns, and a task's ending lands as a line.
    const filerFlow = (installation: WorkerInstallation) => ({
      kind: filerKind,
      configSchema: workerConfigSchema(),
      session: installation.session(),
      resources: { ...installation.resources },
      actions: {
        respond: { inputSchema: doorInput.strict(), block: filerTurn, userMessage: (input: { message: string }) => input.message }
      },
      onMessageReceived: filerTurn
    });

    const delegateTurn = handler({
      name: "row-goal-delegate-turn",
      inputSchema: doorInput,
      execute: async (input) => {
        // A real side effect: proving "it ran" by a file rather than by the
        // board's own report, which the board would produce either way.
        if (control !== "hollow-run") writeFileSync(OUTBOX, `${input.message}\n`, { flag: "a" });
        return `done: ${input.message}`;
      }
    });
    const delegateFlow = (installation: WorkerInstallation) =>
      defineFlow({
        kind: delegateKind,
        configSchema: workerConfigSchema(),
        session: installation.session(),
        resources: { ...installation.resources, ...workerMessagesResources },
        actions: { respond: { inputSchema: doorInput, block: delegateTurn, userMessage: (input: { message: string }) => input.message } },
        internal: { actions: hearsMessages(installation, delegateKind) },
        task: { actions: { onTaskReceived: workerTaskEntry({ name: "row-goal-delegate-task", turn: delegateTurn }) } }
      } as never);

    const state = createFlowState({
      kits: [workforce()], folders: workforceFolders(directory),
      fill: {
        [workforce.slots.workerFlows]: {
          [filerKind]: workerFlow(filerFlow),
          [delegateKind]: workerFlow(delegateFlow, { roles: ["contributor"] })
        }
      },
      stores: { default: { primary: inMemoryStores() } },
      logger: silentLogger,
      resolvePrincipal: (context: any) => {
        const user = context.request?.headers.get("x-user");
        return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
      }
    } as never);
    defer(() => state.dispose());

    // The app's start: the kit reads the whole folder, and refuses a file it can't load.
    const failed = await state.ready().then(
      () => undefined,
      (error: unknown) => errorText(error)
    );
    if (failed !== undefined) throw new Error(`a: the app did not start on the tree: ${failed}`);

    const runtime = await state.getRuntime();
    const { act, open } = actingAs(await state.getRouter(), USER_ID);
    const conversation = await open(filerKind, { workerId: filer.id });
    Object.assign(started, { filer, delegate, filerKind, delegateKind, runtime, act, conversation });
  })
  .leg("b", "the filer's conversation lists its delegate as taking a task", async ({ started, check }) => {
    const { act, filerKind, conversation, delegate } = started;
    const listed = await act(filerKind, conversation, "listDelegates", {});
    const entry = ((listed?.delegates ?? []) as Array<{ worker: string; takes: string }>).find((d) => d.worker === delegate.id);
    started.takes = entry?.takes;
    check(
      "listed",
      entry !== undefined && (entry.takes === "tasks" || entry.takes === "both"),
      `the conversation lists ${delegate.id} as ${entry === undefined ? "absent" : `taking ${entry.takes}`}, not as taking a task`,
    );
  })
  .leg("c", "the filer files one task, through its own conversation", async ({ started, check }) => {
    const { act, filerKind, conversation, delegate, filer, runtime } = started;
    started.goal = `wire the ${delegate.id} feature end to end`;
    const filed = await act(filerKind, conversation, "createTask_tasks", { goal: started.goal, assignee: delegate.id });
    check("filed", filed?.ok === true, `${filer.id}'s conversation could not file a task: ${JSON.stringify(filed)}`);
    await untilIdle(runtime.stores);
  })
  .leg("d", "the conversation's board hands it to the delegate, whose run really ran", ({ started, check }) => {
    // Nothing here names the task, the assignee or the worker to a board run:
    // the filing started it.
    const outbox = readFileSync(OUTBOX, "utf8").trim();
    check("ran", outbox.includes(started.goal!), `the work did not run: the outbox holds ${JSON.stringify(outbox)}`);
  })
  .leg("e", "the task is completed on the filer's own conversation's board, and nowhere at org scope", async ({ started, check }) => {
    // Read from the store rather than from the board's report, which would say
    // "completed" whatever it actually wrote.
    const { runtime, conversation, delegate } = started;
    const rows = (await sessionBoardRows<Task>(runtime.stores as never, USER_ID, ORG_ID)).map((row) => ({ board: row.board, row }));
    check("one-row", rows.length === 1, `expected exactly one task in ${USER_ID}'s store, found ${rows.length}`);
    const only = (started.only = rows[0]);
    if (only !== undefined) {
      check("done", only.row.status === "done", `the task is ${only.row.status}, not completed`);
      check("goal", only.row.goal === started.goal, `the task's goal is ${JSON.stringify(only.row.goal)}`);
      check("assignee", only.row.assignee === delegate.id, `the task names ${only.row.assignee}, not ${delegate.id}`);
      check("board", only.board === conversation, `the task is kept on session ${only.board}'s board, not the conversation's (${conversation})`);
    }
    const atOrg = await runtime.stores.resourceState.getByPrefix("org", ORG_ID, "");
    check("org-scope", !Object.keys(atOrg).some((key) => key.includes(only?.row.id ?? "\u0000")), "the task is also kept at org scope");
  })
  .leg("0", "the tree declares no board, and never names where the work is kept", ({ started, check, evidence }) => {
    const { filer, filerKind, delegate, delegateKind, conversation, only } = started;
    for (const path of treeFiles(TREE)) {
      const text = readFileSync(path, "utf8");
      check("no-board", !/^(boards|boardActions|filing):/m.test(text), `${path} declares a board or a grant; a worker files through its delegates`);
      check("no-partition", !text.includes(conversation), `${path} names the conversation's session "${conversation}"`);
    }
    evidence(
      `one tree at ${TREE}: ${filer.id} (flow ${filerKind}) names ${delegate.id} (flow ${delegateKind}) as its ` +
        `delegate, and no file declares a board. Its conversation listed ${delegate.id} as taking ${started.takes}, ` +
        `dispatched one task through its own createTask_tasks, and the board handed it to ${delegate.id}'s task entry, ` +
        `which ran it: proved by ${OUTBOX}, a side effect the board could not have produced by reporting. The task ` +
        `reads ${only?.row.status} out of ${USER_ID}'s own store on session ${only?.board}'s board, the conversation's, ` +
        `which no file names, and nothing of it is at org scope.`
    );
  })
  .run();
