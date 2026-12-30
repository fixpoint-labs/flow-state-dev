/**
 * Goal check: in the Claude Code-style lab, a person tells a background task
 * that is working from one whose run has stopped, and sees how long each
 * running task has worked on this attempt, from the tasks pane alone. The
 * legs, controls and grading are `goals/lib/task-signals.mts`, shared with the
 * Workstation lab; this file says how to serve this lab, open its page, file on
 * the session's board and read a card's words. See goal.md for the contract.
 *
 * Run:      pnpm tsx goals/claude-code-style-lab/tells-a-stopped-task-from-a-working-one/run.mts
 * Controls: GOAL_CONTROL=task-clock | quiet-from-age | never-quiet, same command.
 *
 * The goal is declared here, on the goal DSL; task-signals adds its legs
 * (`clock`, `alive`, `quiet`), controls and setup, and runs it.
 */
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { Page } from "playwright";
import { NO_MODEL, runTaskSignals, STALE_THRESHOLD_MS, STEP_MS } from "../../lib/task-signals.mts";
import { goal } from "../../lib/goal.mts";
import { goalTmpDir, REPO_ROOT } from "../../lib/index.mts";
import { boardOf, buildPages, makeRepository, openSessionOn, startLab } from "../lab.mts";

const USER = "u_goal";
const repo = makeRepository(join(goalTmpDir("claude-code-style-task-signals-repo"), "repo"), { "NOTES.md": "# Notes\n" });

await runTaskSignals(goal("claude-code-style-lab › it tells a stopped task from a working one", { model: "n/a" }), {
  name: "claude-code-style",
  itemFile: join(REPO_ROOT, "packages", "ui", "registry", "components", "task-signals.tsx"),
  build: buildPages,
  serve: async (data, port) => {
    const env = { CLAUDE_CODE_STYLE_HARNESS: "stub", CLAUDE_CODE_STYLE_HARNESS_STEP_MS: String(STEP_MS), CLAUDE_CODE_STYLE_STALE_THRESHOLD_MS: String(STALE_THRESHOLD_MS), CLAUDE_CODE_STYLE_REPOSITORIES: repo, ...NO_MODEL };
    const lab = port === undefined ? await startLab(data, USER, env) : await startLab(data, USER, env, undefined, port);
    return { origin: lab.origin, child: lab.child };
  },
  store: (data) => join(data, "lab.db"),
  open: async (page: Page, origin: string) => {
    const fsd = createClient({ userId: USER, baseUrl: origin });
    await page.goto(origin);
    const session = await openSessionOn(page, fsd, USER, "Task signals", repo);
    const board = boardOf(fsd);
    const pane = page.getByRole("complementary", { name: "Background tasks" });
    return {
      rows: () => board.rows(session),
      file: (title, goal) => board.file(session, title, goal),
      act: (tool, input) => board.send(session, tool, input),
      words: async (title) => {
        const card = pane.locator("button[data-task-status]").filter({ hasText: title }).first();
        return (await card.count()) === 0 ? undefined : ((await card.textContent()) ?? undefined);
      },
      // The pane says `data-stale` while its last read of the rows failed: it keeps the last rows then.
      stale: async () => (await pane.getAttribute("data-stale")) !== null,
    };
  },
});
