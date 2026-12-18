/**
 * The goal checks' controls on `support.help`, the coordinator (`GOAL_CONTROL`).
 *
 * - `no-route` serves a copy of the workforce folder in which every
 *   coordinator on `routing: best-fit` says `routing: everyone`, so every
 *   delegate hears every post. A check that one specialist answers and nobody
 *   else runs must FAIL under it.
 * - `answers-go-on` serves a copy in which every coordinator says `rounds: 1`,
 *   so each answer goes back out to the other delegates. A check that an
 *   answer wakes nobody must FAIL under it.
 * - `no-delivery` serves a copy in which every coordinator lists no
 *   delegates and no fallback, so a message reaches nobody. A check that the
 *   routed specialist runs must FAIL under it. (A coordinator whose delegates
 *   all take no task is refused when the tree registers, so the control takes
 *   the delegates away rather than the task entry.)
 *
 * Each changes what the app hands the package, never the package: the folder
 * the workforce kit reads, a copy, the app's own left as it is.
 *
 * Honoured only under `KITCHEN_SINK_TEST_MODE=1` (`goalControl`), so a control
 * can never reach a deployed build.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { goalControl } from "./goal-control";

/** A `WORKER.md`'s frontmatter and body, split at its closing `---`. */
const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;

/**
 * The workforce folder the app serves: `root` itself, or under `no-route`,
 * `answers-go-on` and `no-delivery` a copy of it with every coordinator's file changed.
 */
export function workforceFolderUnderControl(root: string): string {
  const control = goalControl();
  if (control !== "no-route" && control !== "answers-go-on" && control !== "no-delivery") return root;
  const parent = mkdtempSync(join(tmpdir(), "kitchen-sink-workforce-"));
  // The app reads the copy for as long as it runs, so it goes when the process does.
  process.once("exit", () => rmSync(parent, { recursive: true, force: true }));
  const copy = join(parent, "workforce");
  cpSync(root, copy, { recursive: true });
  for (const team of readdirSync(join(copy, "teams"))) {
    for (const worker of readdirSync(join(copy, "teams", team, "workers"))) {
      const file = join(copy, "teams", team, "workers", worker, "WORKER.md");
      const text = readFileSync(file, "utf8");
      const front = FRONTMATTER.exec(text)?.[1];
      if (front === undefined || !/^flow: coordinator$/m.test(front)) continue;
      const changed =
        control === "answers-go-on"
          ? `${front.replace(/^rounds:.*\n?/m, "")}\nrounds: 1`
          : control === "no-delivery"
            ? front.replace(/^(delegates|fallback):.*\n?/gm, "").replace(/\n$/, "")
            : front.replace(/^routing: best-fit$/m, "routing: everyone");
      writeFileSync(file, text.replace(front, changed));
    }
  }
  return copy;
}
