/**
 * The closure's re-run: every child goal of the coder-selection epic, and the
 * goals that already route coding work, run again on this checkout, each
 * with its own verdict. A goal the spec lists that is absent here is named
 * with why, and fails the re-run unless the epic retired it.
 *
 * Run:  pnpm tsx goals/coder-selection/runs-on-the-coder-that-was-picked/rerun.mts
 *       GOAL_RERUN=<comma list of goal paths> runs only those
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { REPO_ROOT, runGoal } from "../../lib/index.mts";

/** Each goal the spec's re-run names, by its path under `goals/`. */
const GOALS = [
  "harness-manager/a-task-runs-on-its-own-coder",
  "shift-manager/its-coder-is-the-shared-flow",
  "teammates-lab/code-with-reaches-the-task",
  "workforce/a-task-fits-its-flow",
  "teammates-lab/routes-only-to-ready-harnesses",
  "devforce-lab/it-codes-in-the-projects-repository",
  "devforce-lab/it-names-the-project-a-coders-task-works-in",
  "devforce-lab/it-works-out-the-coder-and-project-itself",
  "shift-manager/it-opens-a-lab",
];

/** A listed goal that is not on the checkout, and why. `retired` is the epic's own doing, so it is not a failure. */
const ABSENT: Record<string, { why: string; retired: boolean }> = {
  "harness-manager/a-run-keeps-its-key-across-the-rename": {
    why: "deleted with the legacy run-key read it graded, when the epic was amended so an old record is abandoned, not read",
    retired: true,
  },
  "teammates-lab/one-default-picks-the-coder": {
    why: "never landed; its one-default signal is graded by the closure's own row a3",
    retired: false,
  },
};

const only = process.env.GOAL_RERUN?.split(",").map((s) => s.trim());

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];
  for (const [path, { why, retired }] of Object.entries(ABSENT)) {
    if (only !== undefined && !only.includes(path)) continue;
    if (existsSync(`${REPO_ROOT}/goals/${path}/run.mts`)) failures.push(`${path}: listed as absent, but it is on the checkout; re-run it`);
    else if (!retired) failures.push(`${path}: not re-run, absent (${why})`);
    else evidence.push(`${path}: absent, ${why}`);
  }
  for (const path of GOALS) {
    if (only !== undefined && !only.includes(path)) continue;
    const ran = spawnSync("pnpm", ["tsx", `goals/${path}/run.mts`], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      maxBuffer: 1 << 30,
      env: { ...process.env, GOAL_CONTROL: "", GOAL_MODULE_PATCH: undefined, GOAL_SCRATCH: undefined } as NodeJS.ProcessEnv,
    });
    const out = `${ran.stdout ?? ""}\n${ran.stderr ?? ""}`;
    const word = /^(PASS|FAIL|CAN'T TELL)\b.*$/m.exec(out);
    // A FAIL prints its failures on the lines below its verdict word: keep them.
    const named = [...out.matchAll(/^\s+- (.+)$/gm)].map((match) => match[1]!);
    const line = `${word?.[0] ?? `no verdict (exit ${ran.status})`} ${named.join(" | ")}`.trim().slice(0, 600);
    tell.over("goals re-run", [path]);
    if (word?.[1] !== "PASS" || /^FAIL\b/m.test(out)) failures.push(`${path}: ${line}`);
    else evidence.push(`${path}: PASS`);
  }
  return { failures, evidence: evidence.join(" · ") };
});
