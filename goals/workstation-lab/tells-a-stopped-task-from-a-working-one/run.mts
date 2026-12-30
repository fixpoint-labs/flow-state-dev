/**
 * Goal check: in the Workstation lab, a person tells a task that is working from
 * one whose run has stopped, and sees how long each running task has worked
 * on this attempt, from the teammate's panel alone. The legs, controls and
 * grading are `goals/lib/task-signals.mts`, shared with the Claude Code-style
 * lab; this file says how to serve this lab, open its page, file on Lead's
 * board and read a panel row's words. See goal.md for the contract.
 *
 * Run:      pnpm tsx goals/workstation-lab/tells-a-stopped-task-from-a-working-one/run.mts
 * Controls: GOAL_CONTROL=task-clock | quiet-from-age | never-quiet, same command.
 *
 * The goal is declared here, on the goal DSL; task-signals adds its legs
 * (`clock`, `alive`, `quiet`), controls and setup, and runs it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ClientHttpError, createClient } from "@flow-state-dev/client";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Page } from "playwright";
import { goalTmpDir, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { NO_MODEL, runTaskSignals } from "../../lib/task-signals.mts";
import { goal } from "../../lib/goal.mts";
import { startWorkstation, workstationStore } from "../lab.mts";

const USER = "u_goal";
/** The teammate whose conversation files the tasks, its name in the list, and the coding worker they go to. */
const FILER = { id: "teammates.chief-of-staff", name: "Chief of Staff" };
const CODER = "teammates.cursor";
const BOARD = "tasks";
const CONFIG = repoPath("goals", "workstation-lab", "tells-a-stopped-task-from-a-working-one", "lab.config.mts");

// A checkout with one commit, so a run has a HEAD to cut its branch from, that ignores `.flow-state/data/`.
const workdir = join(goalTmpDir("workstation-task-signals-workdir"), "workdir");
mkdirSync(workdir, { recursive: true });
writeFileSync(join(workdir, "README.md"), "# Team\n");
writeFileSync(join(workdir, ".gitignore"), ".flow-state/data/\n");
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
git("init", "-q", "-b", "main");
git("add", ".");
git("commit", "-q", "-m", "Start the README");

await runTaskSignals(goal("workstation-lab › it tells a stopped task from a working one", { model: "n/a" }), {
  name: "workstation",
  itemFile: repoPath("packages", "ui", "registry", "components", "task-signals.tsx"),
  // The card's clock is the lab's own, so the run's start is read past here.
  clock: { file: repoPath("packages", "workstation", "src", "lib", "task.ts"), from: "number | undefined => task.run?.startedAt ?? task.startedAt;", to: "number | undefined => task.startedAt;" },
  build: () => execFileSync("pnpm", ["--filter", "@flow-state-dev/workstation", "build"], { cwd: REPO_ROOT, stdio: "ignore" }),
  serve: async (data, port) => {
    mkdirSync(data, { recursive: true });
    return startWorkstation(data, USER, NO_MODEL, workdir, undefined, port, CONFIG);
  },
  store: () => workstationStore(workdir),
  open: async (page: Page, origin: string) => {
    const fsd = createClient({ userId: USER, baseUrl: origin });
    const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: FILER.id });
    const flow = session.flowId ?? session.flowKind;
    const act = async (action: "createTask" | "updateTask" | "retryTask", input: Record<string, unknown>) => {
      const sent = await fsd.flow(flow).send(taskActionName(action, BOARD), input, { sessionId: session.id });
      await sent.wait({ timeoutMs: 60_000 });
      const requests = (await fsd.sessions.requests(session.id, { limit: 100, includeResultOutput: true })) as Array<{ id: string; result?: { output?: any } }>;
      return requests.find((request) => request.id === sent.id)?.result?.output;
    };
    await page.goto(origin);
    await page.locator(`nav[aria-label="Workers"] button[data-worker="${FILER.name}"]`).click();
    const panel = page.locator(`aside[aria-label="${FILER.name}'s panel"]`);
    await panel.waitFor();
    return {
      rows: async () => {
        try {
          return (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value as any[];
        } catch (error) {
          // A conversation nothing was ever filed on has no board yet: it holds no rows.
          if (error instanceof ClientHttpError && error.status === 422) return [];
          throw error;
        }
      },
      file: async (title, goal) => {
        const out = await act("createTask", { assignee: CODER, title, goal });
        if (typeof out?.taskId !== "string") throw new Error(`setup: the board didn't file "${title}": ${JSON.stringify(out)}`);
        return out.taskId;
      },
      act: (tool, input) => act(tool, input),
      words: async (title) => {
        const row = panel.locator("li button").filter({ hasText: title }).first();
        if ((await row.count()) === 0) return undefined;
        const text = async (mark: string) => ((await row.locator(mark).count()) === 0 ? undefined : ((await row.locator(mark).first().textContent()) ?? undefined));
        // A running card says it works by its clock alone, and wears a chip once its run is quiet.
        const [status, clock] = [await text("[data-status]"), await text("[data-elapsed]")];
        return status ?? (clock === undefined ? "" : `working · ${clock}`);
      },
      // The panel greys a card (the registry's STALE_CLASS) while its feed has lost the server.
      stale: async (title) => {
        const card = panel.locator("li button").filter({ hasText: title }).first();
        return (await card.count()) > 0 && /\bgrayscale\b/.test((await card.getAttribute("class")) ?? "");
      },
    };
  },
});
