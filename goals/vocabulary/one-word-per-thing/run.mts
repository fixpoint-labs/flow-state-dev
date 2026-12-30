/**
 * Goal check — one word per thing: no tracked file uses a retired name or a
 * retired meaning, and the sweep that says so can still fail.
 *
 * Two legs over the same `sweep.mjs`, each in its own `node` child:
 *
 * - **a, the tree.** Every git-tracked file is scanned or
 *   excluded by a named rule, and every hit is kept for a stated reason or
 *   marked `retired-name-refusal` on its line. One open line fails the goal.
 * - **b, the control.** `--control` plants `parkOnAsk`, FIX-2070's `messageWorker` and
 *   `replyTo`, and `isInProcessDispatcher` in a contributor doc and a skill, in files the
 *   sweep reads, each to be reported by its own rule.
 *   If the sweep doesn't report it, leg a's PASS proves nothing.
 *
 * Built on the goal DSL (`goals/lib/goal.mts`). Model-free and network-free;
 * CI's Process guards run `sweep.mjs` directly.
 *
 * Run: pnpm tsx goals/vocabulary/one-word-per-thing/run.mts
 */
import { spawnSync } from "node:child_process";
import { goal, here } from "../../lib/goal.mts";

const SWEEP = here(import.meta.url, "sweep.mjs");

function sweep(args: string[]): { status: number | null; out: string } {
  const run = spawnSync(process.execPath, [SWEEP, ...args], { encoding: "utf8" });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

await goal("vocabulary › one word per thing", { model: "n/a" })
  .leg("a", "every tracked file is ruled, and every hit is kept or refused", ({ check, evidence }) => {
    const tree = sweep(["--list"]);
    check("tree", tree.status === 0, `the sweep found open lines or unruled files\n${tree.out}`);
    evidence(/hits: .*/.exec(tree.out)?.[0] ?? "no summary line");
  })
  .leg("b", "the sweep reports every planted retired name", ({ check, evidence }) => {
    const control = sweep(["--control"]);
    if (check("planted", control.status === 0 && control.out.includes("CONTROL OK"), `a planted name was not reported\n${control.out}`)) {
      evidence("every planted hit was caught");
    }
  })
  .run();
