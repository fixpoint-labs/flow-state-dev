/**
 * Goal check — the seat a file declared commits work its own brief described.
 *
 * **The honesty half.** Its model-free sibling,
 * `it-wakes-the-worker-a-file-declared`, drives this same tree, the same hire and
 * the same wiring with a scripted stub in the harness slot, and grades what the
 * plumbing carried. It cannot reach one leg: that a *real* coding agent, handed
 * the prompt the manager built out of the seat's own files, working in the
 * checkout the row derived, leaves a commit the base ref does not have.
 *
 * One expression differs between the two checks — the harness slot. That is D2,
 * and it is why the `coder` kind takes a slot rather than naming an agent.
 *
 * ## What it grades, and what it deliberately does not
 *
 * - **The prompt**, for the same held-out tokens the gate grades, asserted
 *   *before* any verdict is read. The tokens live one per convention file and
 *   in none of the lab's code, so a prompt carrying them is a prompt built out
 *   of the seat's own files.
 * - **A commit on the run's branch that the base ref does not have**, read out
 *   of the scratch repository with git.
 *
 * It does **not** grade what the run wrote. A model writes a plausible
 * greeting module without reading anything, so the file's contents are not
 * evidence that a document was read — the prompt is. That asymmetry is the
 * whole reason the two halves exist.
 *
 * ## It runs against a repository this check made
 *
 * A fresh git repository under the OS temp directory, with one commit. Not the
 * developer's tree: this check's side effects would otherwise be somebody's
 * working copy. The done-condition here is a commit rather than a pull request
 * — which is what keeps this re-runnable a year from now.
 *
 * Requires a signed-in Claude Code Agent SDK. There is no stub fallback and
 * there deliberately is not one: a model-backed check that silently degrades to
 * a scripted run is the failure its sibling exists to detect.
 *
 * One leg; its tags are bare: `held-out`, `filed`, `completed`, `one-branch`,
 * `ahead`, `prompt-built`, `prompt-carries`. No controls.
 *
 * Run: pnpm tsx goals/devforce-lab/it-commits-from-the-workers-own-file/run.mts
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { handler, sequencer } from "@flow-state-dev/core";
import { harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import { inMemoryStores } from "@flow-state-dev/engine";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { z } from "zod";
import { GIT_TIMEOUT_MS } from "@flow-state-dev/workspace";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { CODER_BRANCH_PREFIX, LAB_TREE, openLab } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { BASE_REF, createScratchRepo } from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { claudeCodeHarness, readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { sleep } from "../../lib/time.mts";

stripIntentOverrides();

/** The seat the board's `coder` assignee is addressed to, and the row it is handed. */
const ASSIGNED_SEAT = "eng.coder";
const COORDINATOR_SEAT = "eng.em";
const ROW = { issue: "greeting-module", goal: "Add a greeting module to the repository." };

/**
 * The tokens the prompt must carry, and the file each one lives in.
 *
 * Read off the tree at run time rather than restated here: the claim is that
 * the prompt carried what the seat's own files say, and a list this check typed
 * out would be a list this check could get right while the tree changed.
 */
const PROMPT_TOKEN_HOMES = {
  "CODER-INSTRUCTIONS-B42D9": "teams/eng/workers/coder/WORKER.md",
  "FEATURE-BRIEF-E61B8": "teams/eng/resources/feature-brief.md",
  "COMMIT-STYLE-F70C4": "teams/eng/skills/commit-style/SKILL.md",
  "BRANCH-NAMING-1B9E7": "teams/eng/workers/coder/skills/branch-naming/SKILL.md",
} as const;

const LAB_ROOT = fileURLToPath(new URL("../../../packages/shift-manager/teams/devteam", import.meta.url));

const RUN_TIMEOUT_MS = 10 * 60_000;
const SETTLE_TIMEOUT_MS = 12 * 60_000;

/** Every file under a directory, recursively, as [relative path, contents]. */
function filesUnder(root: string, prefix = ""): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    const rel = prefix === "" ? entry : `${prefix}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...filesUnder(full, rel));
    else out.push([rel, readFileSync(full, "utf8")]);
  }
  return out;
}

await goal("devforce-lab › it commits from the worker's own file", { model: "Claude Code (signed in)" })
  .it("a real coding agent, handed the prompt the manager built from the seat's own files, leaves a commit the base ref does not have", async ({ fail, evidence }) => {
    let red = 0;
    const note = (tag: string, why: string): void => {
      red += 1;
      fail(tag, why);
    };

    // The held-out half, first and separately: a token the lab's own code could
    // have produced proves nothing about a file being read.
    {
      const tree = filesUnder(LAB_TREE);
      const code = filesUnder(LAB_ROOT).filter(([path]) => path.endsWith(".mts"));
      for (const [token, home] of Object.entries(PROMPT_TOKEN_HOMES)) {
        const carriers = tree.filter(([, text]) => text.includes(token)).map(([path]) => path);
        if (carriers.length !== 1 || carriers[0] !== home) {
          note("held-out", `token ${token} should live only in ${home}; found in ${carriers.join(", ")}`);
        }
        if (code.some(([, text]) => text.includes(token))) {
          note("held-out", `token ${token} appears in the lab's own code`);
        }
      }
    }
    if (red > 0) return;

    const dirs = createScratchRepo("honesty");
    const git = (...args: string[]): string =>
      execFileSync("git", args, { cwd: dirs.sourceRepo, encoding: "utf8", timeout: GIT_TIMEOUT_MS });

    /** Every prompt the manager built, so the anti-game reads what was actually sent. */
    const prompts: string[] = [];

    /**
     * Record the prompt on its way into the harness.
     *
     * A `.tap()` in front of the agent rather than a hook on the phase: the claim
     * is about what the *manager* handed the run, and re-running this check's own
     * copy of `buildPrompt` would grade a string this file produced. The tap sees
     * the block input the agent is about to receive, which is the same string by
     * construction. Its composition is exercised model-free by the sibling gate's
     * own stub, so a change that breaks the wrap does not first show up here.
     */
    const recordPrompt = handler({
      name: "devforce-record-prompt",
      inputSchema: harnessRunInputSchema,
      outputSchema: z.object({ recorded: z.number() }),
      execute: (input: { prompt: string }) => ({ recorded: prompts.push(input.prompt) }),
    });

    const lab = await openLab({
      stores: inMemoryStores(),
      workspace: { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF },
      coderWorkerId: ASSIGNED_SEAT,
      runTimeoutMs: RUN_TIMEOUT_MS,
      logger: silentLogger,
      // ---- the one expression that differs from the contract gate ----
      //
      // Claude Code as the lab's `claudeCodeHarness` sets it up — the same agent
      // a served Lab runs under `DEVFORCE_LAB_HARNESS=claude-code` — with the
      // prompt-recording tap in front of it.
      harnesses: [
        readyHarness(
          (feeds) =>
            sequencer({
              name: "devforce-lab-recorded-harness",
              inputSchema: harnessRunInputSchema,
              outputSchema: harnessRunHandleSchema,
            })
              .tap(recordPrompt)
              .step(claudeCodeHarness(feeds) as never) as unknown as HarnessBlock,
          "claude-code",
          "Claude Code",
        ),
      ],
    });

    try {
      const filed = await lab.file(COORDINATOR_SEAT, { issue: ROW.issue, goal: ROW.goal });
      if (filed.error !== undefined) return note("filed", `filing refused — ${filed.error}`);

      await lab.drain(COORDINATOR_SEAT);

      const deadline = Date.now() + SETTLE_TIMEOUT_MS;
      let row: Task | undefined;
      while (Date.now() < deadline) {
        row = await lab.featureRow(ROW.issue);
        if (row !== undefined && row.status !== "running" && row.status !== "queued" && row.status !== "waiting") break;
        await sleep(1_000);
      }

      if (row?.status !== "done") {
        note(
          "completed",
          `the row settled "${row?.status ?? "never"}"; wanted "completed"` +
            `${row?.feedback === undefined ? "" : ` — ${row.feedback}`}`,
        );
      }

      // The branch the run worked on, and whether it carries anything the base
      // does not. Read out of the SOURCE repository: a worktree's commits are in
      // the same object store, so the branch is visible from here and the check
      // does not depend on the checkout still existing.
      const branches = git("branch", "--list", `${CODER_BRANCH_PREFIX}*`, "--format=%(refname:short)")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (branches.length !== 1) {
        note("one-branch", `the run left ${branches.length} branches under ${CODER_BRANCH_PREFIX}, wanted 1`);
      }
      const branch = branches[0];
      if (branch !== undefined) {
        const ahead = Number.parseInt(
          git("rev-list", "--count", `${BASE_REF}..${branch}`).trim(),
          10,
        );
        if (ahead < 1) {
          note("ahead", `branch ${branch} carries no commit that ${BASE_REF} does not have`);
        }
        evidence(`branch ${branch} is ${ahead} commit(s) ahead of ${BASE_REF}`);
      }

      // The anti-game, on the prompt that was actually sent.
      const prompt = prompts[0];
      if (prompt === undefined) {
        note("prompt-built", "the manager built no prompt, so the run was never reached");
      } else {
        for (const [token, home] of Object.entries(PROMPT_TOKEN_HOMES)) {
          if (!prompt.includes(token)) {
            note("prompt-carries", `the prompt does not carry ${token}, which lives only in ${home}`);
          }
        }
        evidence(
          `the prompt that produced it carried all ${Object.keys(PROMPT_TOKEN_HOMES).length} ` +
            `held-out tokens from the seat's own instructions, brief and skills`,
        );
      }

    } finally {
      await lab.dispose();
    }
  })
  .run();
