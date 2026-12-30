/** What this run proves is `goal.md` beside this file. */
import { z } from "zod";
import { dispatcher, handler } from "@flow-state-dev/core";
import { defineTaskCollection, type TaskWorker } from "@flow-state-dev/orchestration/tasks";
import { goalSeekLoop, taskBoard, taskWorkerInputSchema, type Verdict } from "@flow-state-dev/orchestration/task-board";
import { errorText } from "@flow-state-dev/core/helpers";
import { goal } from "../../lib/goal.mts";

const inline = (name: string) =>
  handler({ name, inputSchema: taskWorkerInputSchema, outputSchema: z.unknown(), execute: (task) => task.goal }) as TaskWorker;
let count = 0;
const handsOff = (wait?: boolean) =>
  dispatcher({ name: `hand-off-${++count}`, type: "task", action: "work", session: "per-task", ...(wait !== undefined ? { wait } : {}) }) as unknown as TaskWorker;
const ledger = (id: string) => defineTaskCollection({ id, scope: "user" });
const judge = () => ({ decision: "done", reason: "ok" }) as Verdict;
const delegation = (name: string, workers: Record<string, TaskWorker>) =>
  taskBoard({ name, boardId: name, mode: "delegation", collection: ledger(name), workers });

/** One board as an author would write it, the setting its refusal must name, and the fix it must give. */
const WRONG: Array<{ name: string; build: () => unknown; setting: RegExp; fix: RegExp }> = [
  // FIX-2082: a plan board waits on the rows it hands over, so the refusal is
  // of a dispatcher that says otherwise, on either kind of board.
  {
    name: "a plan board whose dispatcher won't wait",
    build: () => taskBoard({ name: "issue-work", boardId: "issue-work", collection: ledger("issue-work"), workers: { implement: handsOff(false) } }),
    setting: /is a plan board.*assignee:implement says `wait: false`/s,
    fix: /declare `mode: "delegation"`/,
  },
  {
    name: "a delegation board whose dispatcher waits",
    build: () => delegation("waiting-work", { implement: handsOff(true) }),
    setting: /is a delegation board, and its dispatcher at assignee:implement says `wait: true`/,
    fix: /drop `mode` for a plan board/,
  },
  {
    name: "a delegation board with an inline assignee",
    build: () => delegation("mixed-work", { implement: handsOff(), summarize: inline("summarize") }),
    setting: /is a delegation board, and assignee:summarize runs in the drain/,
    fix: /Put a `dispatcher\(\{ action, session \}\)` there, or move the inline work to a plan board \(drop `mode`\)/,
  },
  {
    name: "a delegation board with no dispatcher",
    build: () => taskBoard({ name: "empty-work", mode: "delegation", workers: {} }),
    setting: /is a delegation board with no dispatcher/,
    fix: /drop `mode` for a plan board/,
  },
  {
    name: "a goal-seek loop over a delegation board",
    build: () => goalSeekLoop({ name: "seek-over-delegation", maxIterations: 3, judge, board: delegation("handed-off", { implement: handsOff() }) }),
    setting: /"handed-off", a delegation board/,
    fix: /Loop over a plan board/,
  },
];

/** The message `build` throws, or undefined when it builds. */
function refusalOf(build: () => unknown): string | undefined {
  try {
    build();
    return undefined;
  } catch (error) {
    return errorText(error);
  }
}

await goal("task-board › it refuses a board built wrong", { model: "n/a", issue: "FIX-2076" })
  .control("no-fence", {
    // Skip the board's mode check and the loop's delegation guard.
    patches: [
      {
        module: "packages/orchestration/src/task-board/board-mode.ts",
        from: String.raw`const \{ name, mode, dispatchers, inline, uniformInline, floorInline \} = options;`,
        to: "const { name, mode, dispatchers, inline, uniformInline, floorInline } = options; return;",
      },
      { module: "packages/orchestration/src/task-board/goal-seek-loop.ts", from: String.raw`if \(board\.mode === "delegation"\) \{`, to: "if (false) {" },
    ],
    mustFail: ["b:refused"],
  })
  .leg("b", "a board built wrong is refused at build, naming the setting and the fix", ({ over, fail, check, evidence }) => {
    for (const board of over("the wrong boards", WRONG)) {
      const message = refusalOf(board.build);
      if (message === undefined) {
        fail("refused", `${board.name}: built, with no refusal`);
        continue;
      }
      check("names-the-setting", board.setting.test(message), `${board.name}: ${message}`);
      check("names-the-fix", board.fix.test(message), `${board.name}: ${message}`);
    }
    // The same boards, declared right, build: the fence refuses only the contradiction.
    const right = refusalOf(() => {
      delegation("issue-work-right", { implement: handsOff() });
      // A plan board that hands a row over and waits on it (FIX-2082).
      taskBoard({ name: "plan-hands-over", boardId: "plan-hands-over", collection: ledger("plan-hands-over"), workers: { implement: handsOff() } });
      goalSeekLoop({ name: "seek-right", maxIterations: 3, judge, board: taskBoard({ name: "plan-right", workers: inline("plan-right-w") }) });
    });
    check("right-builds", right === undefined, right ?? "");
    evidence(`${WRONG.length} boards refused at build, each naming its setting and fix`);
  })
  .run();
