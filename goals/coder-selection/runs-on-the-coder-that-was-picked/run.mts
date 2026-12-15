/**
 * Goal check — coder selection › a coding task runs on the coder that was
 * picked, the closure of the coder-selection epic. See goal.md for the rows.
 *
 * Each row's failures are tagged `<row>:`. A row is graded on the closure's
 * own host or lab (`legs/`), by a child's goal run again here (`rows.mts` →
 * roll-ups), or both.
 *
 * Run:      pnpm tsx goals/coder-selection/runs-on-the-coder-that-was-picked/run.mts
 *           GOAL_LEG=a|b|c|d (a comma list; default all four)
 *           GOAL_OWN=1 grades only the rows the closure builds itself, and runs no child goal
 * Controls: GOAL_CONTROL=<name>. One of the closure's own, or the own-coder goal's, is a scratch patch
 *           applied as the code loads, and the host legs run under it. Any other name is
 *           handed to the child goals, which know their own.
 */
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { goalTmpDir, REPO_ROOT, runGoal, runPatchedGoal } from "../../lib/index.mts";
import { CLOSURE, HOST_CONTROLS } from "./controls/patches.mts";
import { CHILD_GOALS, ROWS, type ChildGoal, type Leg, type LegName } from "./rows.mts";

const CONTROL = process.env.GOAL_CONTROL ?? "";
/** A child's control an own leg applies itself, in its driver: leg a sends the composer's old text line under `text-line`. */
const OWN_LEG_CONTROLS = new Set(["text-line"]);
const SCRATCH = process.env.GOAL_SCRATCH ?? goalTmpDir("coder-selection");
/** Where the legs build their apps; a control's patch mark stays beside it in SCRATCH. */
const APPS = `${SCRATCH}/apps`;
const LEGS = (process.env.GOAL_LEG ?? "a,b,c,d").split(",").map((leg) => leg.trim()) as LegName[];
const OWN_ONLY = process.env.GOAL_OWN === "1";
const unknown = LEGS.filter((leg) => !["a", "b", "c", "d"].includes(leg));
if (unknown.length > 0) {
  console.error(`unknown GOAL_LEG "${unknown.join(",")}"; known: a, b, c, d`);
  process.exit(2);
}

// A host control runs this same file again with its patch applied as it loads.
const patches = Object.hasOwn(HOST_CONTROLS, CONTROL) ? HOST_CONTROLS[CONTROL]! : undefined;
if (patches !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches, scratch: SCRATCH, label: `control ${CONTROL}:`, env: { GOAL_SCRATCH: SCRATCH } }).status);
}

/** A child goal run again on this checkout: its verdict word, and each failure line it printed. */
interface ChildVerdict {
  verdict: "PASS" | "FAIL" | "CAN'T TELL" | "NONE";
  failures: string[];
  line: string;
}
const children = new Map<ChildGoal, ChildVerdict>();
function childVerdict(goal: ChildGoal): ChildVerdict {
  const known = children.get(goal);
  if (known !== undefined) return known;
  const { path, env } = CHILD_GOALS[goal];
  // A control the closure owns is patched into this process only; a child's own control is the child's to apply.
  const ownControl = Object.hasOwn(CLOSURE, CONTROL);
  const ran = spawnSync("pnpm", ["tsx", `goals/${path}`], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    env: { ...process.env, ...env, GOAL_CONTROL: ownControl ? "" : CONTROL, GOAL_MODULE_PATCH: undefined, GOAL_SCRATCH: undefined } as NodeJS.ProcessEnv,
  });
  const out = `${ran.stdout ?? ""}\n${ran.stderr ?? ""}`;
  const word = /^(PASS|FAIL|CAN'T TELL)\b.*$/m.exec(out);
  const verdict: ChildVerdict = {
    verdict: /^FAIL\b/m.test(out) ? "FAIL" : ((word?.[1] as ChildVerdict["verdict"] | undefined) ?? "NONE"),
    failures: [...out.matchAll(/^\s+- (.+)$/gm)].map((match) => match[1]!),
    line: (word?.[0] ?? `no verdict (exit ${ran.status}): ${out.trim().split("\n").at(-1) ?? ""}`).slice(0, 400),
  };
  children.set(goal, verdict);
  return verdict;
}

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];
  const graded = new Map<string, number>();
  const check = (row: string, ok: boolean, what: string) => {
    graded.set(row, (graded.get(row) ?? 0) + 1);
    if (!ok) failures.push(`${row}:${what}`);
  };
  rmSync(APPS, { recursive: true, force: true });
  const own: Record<LegName, () => Promise<Leg>> = {
    a: async () => (await import("./legs/a.mts")).legA,
    b: async () => (await import("./legs/b.mts")).legB,
    c: async () => (await import("./legs/c.mts")).legC,
    d: async () => (await import("./legs/d.mts")).legD,
  };
  for (const leg of LEGS) {
    const run = await own[leg]();
    // Under a child's own control only the child goals run it, unless an own leg applies it too (leg a sends the old text line under `text-line`).
    if (CONTROL === "" || patches !== undefined || OWN_LEG_CONTROLS.has(CONTROL)) await run({ check, tell, dir: `${APPS}/leg-${leg}`, evidence });
    if (OWN_ONLY || (patches !== undefined && Object.hasOwn(CLOSURE, CONTROL))) continue;
    for (const [row, spec] of Object.entries(ROWS)) {
      if (spec.leg !== leg) continue;
      for (const rollUp of spec.rollUps) {
        const child = childVerdict(rollUp.goal);
        const named = child.failures.filter((line) => rollUp.signal.test(line));
        if (child.verdict === "NONE" || child.verdict === "CAN'T TELL") check(row, false, `${CHILD_GOALS[rollUp.goal].path} gave no verdict to read ${rollUp.named} from: ${child.line}`);
        else check(row, named.length === 0, `${rollUp.named} of ${CHILD_GOALS[rollUp.goal].path} failed: ${named.join(" | ").slice(0, 600)}`);
      }
    }
  }
  for (const [goal, child] of children) evidence.push(`${goal}: ${child.line.slice(0, 160)}`);
  rmSync(APPS, { recursive: true, force: true });
  tell.over("rows graded", [...graded.keys()]);
  evidence.unshift(`legs ${LEGS.join(", ")}: ${[...graded.values()].reduce((a, b) => a + b, 0)} assertions over ${graded.size} rows (${[...graded].map(([row, n]) => `${row} ${n}`).join(", ")})`);
  return { failures, evidence: evidence.join(" · ") };
});
