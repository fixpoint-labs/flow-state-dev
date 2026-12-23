/**
 * The closure's verdict for one pass, over the four apps' sheets
 * (`<app>/run.mts` writes each one; `closure.mts` → `sheetFile`):
 *
 * - **control**: each ask fails at least one run in at least one app it
 *   counts in. An ask whose control never failed is a failure line here and
 *   goes to the cut run like any other (epic ER-7).
 * - **cut**: which asks pass 3 of 3 in every app they count in, so which
 *   layers the coordinator may cancel (FIX-2541 D1, epic ER-6). Not pass/fail:
 *   the evidence lists the cells, and an app with no sheet is a failure.
 * - **wrap**: every ask passes 3 of 3 in every app it counts in, and the
 *   sweep finds no date or "done" guidance an app wrote in its own
 *   WORKER.md files (epic ER-3). The sweep is reported on every pass.
 *
 * On every pass, before the pass's own rule: every cell the pass counts must
 * hold exactly 3 runs (`asks.mts` → `coverageProblems`), and each result must
 * have run on the pass's own tree; a result with no commit, from another
 * commit, or sheets that mix commits fail the verdict (`sheetCommitProblems`).
 * The same for models: a result with no model recorded, or sheets that mix
 * each app's own models and Haiku, fail it (`sheetModelProblems`).
 *
 * One goal-DSL leg; a failure is tagged with the app whose sheet is missing,
 * or with its rule (`sheets`, `coverage`, `control`, `wrap`, `sweep`).
 *
 * Run:  GOAL_PASS=wrap pnpm tsx goals/closure-smarter-agents/verdict/run.mts
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { goal } from "../../lib/goal.mts";
import { ALL_APPS, ASKS, cellsFor, controlFails, coverageProblems, passesEverywhere, RUNS, sheetCommitProblems, sheetModelProblems, sweepGuidance, type App, type Sheet, type SheetStamp } from "../asks.mts";
import { closurePass, sheetFile, type SheetFile } from "../closure.mts";

/** Each app's workers' tree, under the served root. */
const TREES: Record<App, string[]> = {
  "claude-code-style": ["labs", "claude-code-style", "workforce"],
  teammates: ["labs", "teammates", "workforce"],
  "kitchen-sink": ["apps", "kitchen-sink", "workforce"],
  "shift-manager": ["packages", "shift-manager", "teams", "devteam", "workforce"],
};

/** Every WORKER.md under `dir`, by path from `root`. */
function workerFiles(root: string, dir: string, out: Record<string, string> = {}): Record<string, string> {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) workerFiles(root, path, out);
    else if (name === "WORKER.md") out[relative(root, path)] = readFileSync(path, "utf8");
  }
  return out;
}

const p = closurePass();

await goal("closure-smarter-agents › its verdict", { model: "n/a" })
  .it("the pass's sheets hold its rule", ({ fail, over, evidence }) => {
    const sheet: Sheet = {};
    const stamps: SheetStamp[] = [];
    const missing: App[] = [];
    for (const app of ALL_APPS) {
      const file = sheetFile(p.pass, app);
      if (!existsSync(file)) {
        missing.push(app);
        continue;
      }
      const written = JSON.parse(readFileSync(file, "utf8")) as SheetFile;
      for (const ask of ASKS) {
        const runs = written.sheet?.[ask]?.[app];
        if (runs === undefined) continue;
        (sheet[ask] ??= {})[app] = runs;
        stamps.push({
          app,
          ask,
          ...(written.commits?.[ask] === undefined ? {} : { commit: written.commits[ask] }),
          ...(written.models?.[ask] === undefined ? {} : { model: written.models[ask] }),
        });
      }
    }
    for (const app of missing) fail(app, `no ${p.pass} sheet (run ${app}/run.mts with GOAL_PASS=${p.pass})`);
    // Every result must have run on the pass's own tree (the control's is 0df5c85, resolved).
    for (const line of sheetCommitProblems(stamps, p.commit)) fail("sheets", `${line}`);
    // And on one model: each app's own throughout, or Haiku throughout.
    for (const line of sheetModelProblems(stamps)) fail("sheets", `${line}`);
    const models = [...new Set(stamps.map((s) => s.model ?? "(none)"))].join(", ");
    // Before any pass's own rule: every cell the pass counts, with exactly its runs.
    for (const line of coverageProblems(sheet, p.pass)) fail("coverage", `${line}`);

    const cells = over(
      "graded cells",
      ASKS.flatMap((ask) => cellsFor(p.pass, ask).flatMap((app) => (sheet[ask]?.[app] === undefined ? [] : [{ ask, app }]))),
    );
    const rows = ASKS.map((ask) => {
      const per = cellsFor(p.pass, ask).map((app) => {
        const runs = sheet[ask]?.[app] ?? [];
        return `${app} ${runs.filter((r) => r.length === 0).length}/${runs.length}`;
      });
      return { ask, per: per.join(", ") };
  });

    const swept = sweepGuidance(Object.assign({}, ...ALL_APPS.map((app) => workerFiles(p.root, join(p.root, ...TREES[app])))));

    if (p.pass === "control") {
      for (const ask of ASKS) if (!controlFails(sheet, ask)) fail("control", `${ask} never failed (${rows.find((r) => r.ask === ask)!.per})`);
    } else if (p.pass === "wrap") {
      for (const ask of ASKS) if (!passesEverywhere(sheet, ask, "wrap")) fail("wrap", `${ask} does not pass ${RUNS} of ${RUNS} everywhere (${rows.find((r) => r.ask === ask)!.per})`);
      for (const line of swept) fail("sweep", `${line}`);
    }
    const cut = p.pass === "cut" ? ASKS.filter((ask) => passesEverywhere(sheet, ask, "cut")) : [];
    const lines = [
      `${p.pass} pass on ${p.describe}, models ${models || "(no sheets)"}: ${cells.length} cells`,
      ...rows.map((r) => `${r.ask}: ${r.per}${p.pass === "cut" ? (cut.includes(r.ask) ? " → passes everywhere (its layer may be cut)" : " → keeps its layer") : ""}`),
      `sweep: ${swept.length === 0 ? "no app-written date or done guidance" : swept.join("; ")}`,
    ];
    evidence(lines.join("\n"));
  })
  .run();
