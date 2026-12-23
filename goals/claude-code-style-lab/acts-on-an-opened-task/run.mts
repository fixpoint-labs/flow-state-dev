/**
 * Goal check: in the Claude Code-style lab, a person changes a background task
 * from its opened sheet, with no model turn: Steer, Cancel and Retry, each
 * graded on the board's row read back through the public client, and a failed
 * task's sheet shows the error the board recorded.
 *
 * One lab on `fsdev dev --app`, its coding tasks on harness-manager's scripted
 * coder (`CLAUDE_CODE_STYLE_HARNESS=stub`), so nothing here calls a model. The
 * tasks are filed on the session's board through its own `createTask` action,
 * as the main session would file them; the page is only clicked.
 *
 * One goal-DSL leg; its tags are bare (`steer`, `cancel`, `retry`, `rows`,
 * `error`, `page-errors`, `lab`).
 *
 * Controls (`GOAL_CONTROL=<name>`, same command). Each plants its change in
 * the lab's source for the run, rebuilds the pages, and puts both back:
 *   - `wrong-board`: the action row bound to board "plan" instead of "tasks". Must FAIL
 *     steer, cancel and retry: the rows unchanged, the board's refusal on the page.
 *   - `no-error`: the sheet's error drawn with nothing. Must FAIL error.
 *
 * Run: pnpm tsx goals/claude-code-style-lab/acts-on-an-opened-task/run.mts
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { Page } from "playwright";
import { loadFixture, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { boardOf, buildPages, LAB, labCheckout, makeRepository, openSessionOn, plant, sleep, startLab, until, type Plant } from "../lab.mts";

const fixture = loadFixture<{ project: string; failingProject: string; goal: string; failingGoal: string; steer: string }>(import.meta.url);
const USER = "u_goal";
/** How long a pressed action has to show on the board's row. */
const ROW_BOUND_MS = 15_000;
/** How long a cancelled run's request has to leave `in_progress`: the scripted coder's steps poll the row between them. */
const RUN_STOP_BOUND_MS = 30_000;
/** The pause before each of the scripted coder's five steps: long enough to steer and cancel a running task. */
const STEP_MS = 6_000;

/** What a control changes for its run. */
const PLANTS: Record<string, Plant[]> = {
  "wrong-board": [{ file: join(LAB, "src", "app", "calls.ts"), from: "sessionId, board: TASKS_BOARD })", to: 'sessionId, board: "plan" })' }],
  "no-error": [{ file: join(LAB, "src", "components", "TasksPane.tsx"), from: "<ErrorBody message={task.error} />", to: "<span />" }],
};

await goal("claude-code-style-lab › it acts on an opened task", { model: "n/a" })
  .control("wrong-board", { mustFail: ["steer", "cancel", "retry"] })
  .control("no-error", { mustFail: ["error"] })
  .it("Steer, Cancel and Retry from a task's sheet reach its row, and a failed task's sheet shows its error", async ({ control, scratch, defer, check, fail, over, evidence }) => {
    // Read before a control's plant, and again after it is put back.
    const labBefore = labCheckout();
    defer(() => check("lab", labCheckout() === labBefore, "the lab's own checkout changed"));
    const unplant = plant(PLANTS, control);
    defer(() => {
      unplant();
      // A control's pages are rebuilt from the restored source, so the next run serves the real ones.
      if (control !== "") buildPages();
    });
    const notes: string[] = [];
    // The pages `--app` serves are the lab's built ones, built after a control's plant.
    buildPages();
    const repo = makeRepository(join(scratch, "repo"), { "NOTES.md": "# Notes\n" });
    const gone = makeRepository(join(scratch, "gone"), { "NOTES.md": "# Notes\n" });
    const lab = await startLab(join(scratch, "data"), USER, {
      CLAUDE_CODE_STYLE_HARNESS: "stub",
      CLAUDE_CODE_STYLE_HARNESS_STEP_MS: String(STEP_MS),
      CLAUDE_CODE_STYLE_REPOSITORIES: [repo, gone].join(":"),
      // No model credential reaches the server: the main session's turn on a task's ending fails
      // instead of answering, so nothing here infers, and nothing graded waits on that turn.
      AI_GATEWAY_API_KEY: "",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      OPENROUTER_API_KEY: "",
    });
    defer(() => stopProcessGroup(lab.child));
    const fsd = createClient({ userId: USER, baseUrl: lab.origin });

    // ── The board, read through the public client: its rows, one task whole, and a filing.
    const { rows: rowsOf, task: taskOf, file, row: rowOf } = boardOf(fsd);
    const requestStatus = async (run: { sessionId: string; requestId: string }) =>
      (await fsd.sessions.requests(run.sessionId, { limit: 50 })).find((r) => r.id === run.requestId)?.status;

    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
    page.setDefaultTimeout(30_000);
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(lab.origin);

    const pane = () => page.getByRole("complementary", { name: "Background tasks" });
    /**
     * Open a task's sheet from its row in the pane, once the row shows `status`, so it doesn't move
     * between the groups under the click; the Done group is opened first when it sits there.
     */
    const openSheet = async (title: string, status: string) => {
      const row = pane().getByRole("button", { name: new RegExp(title), includeHidden: true }).and(pane().locator(`[data-task-status="${status}"]`));
      await row.waitFor({ state: "attached" });
      const done = pane().locator("details");
      if ((await done.count()) > 0 && (await done.getAttribute("open")) === null) await done.locator("summary").click();
      await row.click();
      return page.getByRole("dialog", { name: `Work: ${title}` });
    };
    const shownWords = async (sheet: ReturnType<Page["getByRole"]>) => {
      const refusal = sheet.getByTestId("task-action-refusal");
      return (await refusal.count()) > 0 ? `refused: ${(await refusal.textContent()) ?? ""}` : ((await sheet.getByTestId("task-action-outcome").textContent().catch(() => null)) ?? "nothing");
    };

    // ── Setup: one coding task running on the scripted coder.
    const session = await openSessionOn(page, fsd, USER, fixture.project, repo);
    const title = "Note the scripted run";
    const id = await file(session, title, fixture.goal);
    const running = await until(async () => {
      const row = await rowOf(session, id);
      return (row?.status === "running" || row?.status === "waiting") && row.run != null ? row : undefined;
    }, 60_000);
    if (running === undefined) throw new Error(`setup: task ${id} never started running: ${JSON.stringify(await rowOf(session, id))}`);
    const run = running.value.run as { sessionId: string; requestId: string };
    const attemptsBefore = running.value.attempts as number;
    const sheet = await openSheet(title, "in_progress");
    await sheet.getByTestId("task-action-row").waitFor();

    // ── steer: the words typed in the sheet's Steer box are on the row.
    await sheet.getByTestId("task-action-steer-input").fill(fixture.steer);
    await sheet.getByTestId("task-action-steer").click();
    await sheet.locator('[data-testid="task-action-outcome"], [data-testid="task-action-refusal"]').first().waitFor({ timeout: ROW_BOUND_MS });
    const steerShown = await shownWords(sheet);
    const steered = await until(async () => {
      const steers = over("steer · the row's steers, read once", [(await taskOf(session, id))?.steers ?? []])[0] as { message: string }[];
      return steers.some((s) => s.message === fixture.steer) ? steers.length : undefined;
    }, ROW_BOUND_MS, 1_000);
    if (steered === undefined) fail("steer", `the row's steers never held the words typed in the sheet (the page said ${steerShown})`);
    else notes.push(`steer: on the row after ${steered.afterMs} ms`);

    // ── cancel: one confirm, then the row reads cancelled and the run's request leaves in_progress.
    await sheet.getByTestId("task-action-cancel").click();
    if (!["running", "waiting"].includes((await rowOf(session, id))?.status)) fail("cancel", "the row changed before the confirm");
    await sheet.getByTestId("task-action-confirm-yes").click();
    await sheet.locator('[data-testid="task-action-outcome"], [data-testid="task-action-refusal"]').first().waitFor({ timeout: ROW_BOUND_MS });
    const cancelShown = await shownWords(sheet);
    const cancelled = await until(async () => ((await rowOf(session, id))?.status === "cancelled" ? true : undefined), ROW_BOUND_MS);
    if (cancelled === undefined) fail("cancel", `the row never read cancelled; it reads ${(await rowOf(session, id))?.status} (the page said ${cancelShown})`);
    else {
      const stopped = await until(async () => {
        const status = await requestStatus(run);
        return status !== undefined && status !== "in_progress" ? status : undefined;
      }, RUN_STOP_BOUND_MS);
      if (stopped === undefined) fail("cancel", `the run's request ${run.requestId} was still in_progress ${RUN_STOP_BOUND_MS} ms after the row read cancelled`);
      else notes.push(`cancel: row cancelled after ${cancelled.afterMs} ms; its run's request ${stopped.value} ${stopped.afterMs} ms later`);
      // The row stays cancelled once the run has stopped: the stop doesn't read as a failure.
      await sleep(STEP_MS);
      const after = (await rowOf(session, id))?.status;
      if (after !== "cancelled") fail("cancel", `the row read ${after} after its run stopped, not cancelled`);
    }

    // ── retry: Retry shows once the row is cancelled, and runs the same task again.
    const retry = sheet.getByTestId("task-action-retry");
    const offered = await retry.waitFor({ timeout: ROW_BOUND_MS }).then(() => true, () => false);
    if (!offered) fail("retry", `the sheet never offered Retry; the row reads ${(await rowOf(session, id))?.status}`);
    else {
      await retry.click();
      await sheet.locator('[data-testid="task-action-outcome"], [data-testid="task-action-refusal"]').first().waitFor({ timeout: ROW_BOUND_MS });
      const retryShown = await shownWords(sheet);
      const again = await until(async () => {
        const row = await rowOf(session, id);
        return row !== undefined && ["queued", "running", "waiting"].includes(row.status) && row.attempts > attemptsBefore ? row : undefined;
      }, ROW_BOUND_MS);
      if (again === undefined) {
        const row = await rowOf(session, id);
        fail("retry", `task ${id} never ran again (it reads ${row?.status}, attempts ${row?.attempts}; the page said ${retryShown})`);
      } else notes.push(`retry: the same task ${id} reads ${again.value.status}, attempt ${again.value.attempts} (was ${attemptsBefore})`);
    }
    if ((await rowsOf(session)).length !== 1) fail("rows", `the session's board holds ${(await rowsOf(session)).length} rows, not the one filed`);

    // ── error: a task whose run fails shows the error its row recorded, in its sheet.
    const failing = await openSessionOn(page, fsd, USER, fixture.failingProject, gone);
    rmSync(gone, { recursive: true, force: true });
    const failingTitle = "Note the gone repository";
    const failingId = await file(failing, failingTitle, fixture.failingGoal);
    const errored = await until(async () => ((await rowOf(failing, failingId))?.status === "failed" ? true : undefined), 120_000, 2_000);
    if (errored === undefined) throw new Error(`setup: the failing task never failed: ${JSON.stringify(await rowOf(failing, failingId))}`);
    const recorded = String((await taskOf(failing, failingId))?.error ?? "");
    over("error · the board's recorded error", recorded === "" ? [] : [recorded]);
    const failedSheet = await openSheet(failingTitle, "errored");
    const shownError = await until(async () => {
      const alert = failedSheet.getByRole("alert");
      const text = (await alert.count()) > 0 ? ((await alert.first().textContent()) ?? "") : "";
      return text.includes(recorded) ? text : undefined;
    }, ROW_BOUND_MS);
    if (shownError === undefined) fail("error", `the failed task's sheet doesn't show the error its row recorded: ${JSON.stringify(recorded.slice(0, 160))}`);
    else notes.push(`error: the sheet shows ${JSON.stringify(recorded.slice(0, 100))}`);

    check("page-errors", pageErrors.length === 0, pageErrors.join(" | "));
    if (control !== "") notes.push(`control ${control}: the page said ${[steerShown, cancelShown].join(" / ")}`);
    evidence(notes.join("; "));
  })
  .run();
