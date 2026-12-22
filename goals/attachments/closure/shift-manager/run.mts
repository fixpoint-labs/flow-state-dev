/**
 * The closure's legs in Shift Manager (FIX-2565), over the DevTeam Lab:
 *
 * - the Shift Coordinator's conversation (a generator worker), legs a, b and
 *   c by `../legs.mts` → `walkSurface`;
 * - the team that files a task with a screenshot: two fresh images sent to
 *   the Shift Coordinator with a line asking it to file a task for the Coder
 *   (a Claude Code run). The task's page shows the run naming both words;
 *   Retry runs it again, and the re-run names both too (ER-7: a task's files
 *   are its brief's, for every run). Failures are `sm:task-run` and
 *   `sm:re-run`.
 *
 * All of it is one goal-DSL leg tagged `sm`.
 *
 * Not walked here: deleting the task (its file's read 404, a sibling's files
 * kept). Nothing deletes a task; the sweeps name it as blocked.
 *
 *   Host:  Shift Manager's own command over `teams/devteam/fsdev.config.mts`,
 *          its pages built with Vite, `DEVTEAM_STORE` a scratch SQLite file,
 *          `DEVFORCE_LAB_HARNESS=claude-code`. The restart stops the command's
 *          process group and starts it again from the same working directory
 *          (the default blob folder) on the same store; the page reopens the
 *          conversation at the new origin.
 *   Model: the Shift Coordinator's own (its `WORKER.md`), the Coder on Claude
 *          Code's own sign-in. Not run, and a FAIL at `sm:host`, when either
 *          can't run here.
 *
 * Control: `GOAL_CONTROL=strip-file-parts`, planted by the run itself, must
 * fail `names-both`, `code-word`, `task-run` and `re-run`.
 *
 * Run:  PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/attachments/closure/shift-manager/run.mts
 *       GOAL_CONTROL=strip-file-parts
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { sleep } from "../../../lib/index.mts";
import { goal } from "../../../lib/goal.mts";
import { launchChromium } from "../../../lib/playwright.mts";
import {
  SHIFT_MANAGER,
  buildShiftManagerPages,
  devteamShiftCoordinatorModel,
  openShiftManager,
  startShiftManager,
  type ServedShiftManager,
} from "../../../lib/shift-manager.mts";
import { STRIP_FILE_PARTS, draw, drawWords, harnessReadiness, missingModel, paste, pick, plantControl, readUntilNamed, refuseStubs, sendLine, stripFileParts, TURN_MS, walkSurface, type Surface } from "../legs.mts";
import { wordPng } from "../../reach-the-model/png.mts";

refuseStubs();
const CONFIG = join(SHIFT_MANAGER, "teams", "devteam", "fsdev.config.mts");

const box = (page: Page) => page.locator('[data-testid$="-composer-input"]:visible').first();

/** How often `word` occurs in `text`. */
const count = (text: string, word: string) => text.split(word.toUpperCase()).length - 1;

/** Poll `scope` until each of `words` occurs more often than in `before`, or {@link TURN_MS} passes; the words that did. */
async function readUntilAdded(scope: Locator, words: readonly string[], before: string): Promise<string[]> {
  let added: string[] = [];
  for (const end = Date.now() + TURN_MS; Date.now() < end; await sleep(1_000)) {
    const text = (await scope.innerText().catch(() => "")).toUpperCase();
    added = words.filter((w) => count(text, w) > count(before, w));
    if (added.length === words.length) break;
  }
  return added;
}

await goal("attachments › closure › it walks Shift Manager", { model: devteamShiftCoordinatorModel(), issue: "FIX-2565" })
  .control(STRIP_FILE_PARTS, { mustFail: stripFileParts("sm", "task-run", "re-run") })
  .leg("sm", "the Shift Coordinator takes images and a PDF, and a task filed with two images runs, and re-runs, on them", async (ctx) => {
    const { control, scratch, fail, over, evidence, defer, say } = ctx;
    const blocked = [missingModel(devteamShiftCoordinatorModel()), (await harnessReadiness())["claude-code"]].filter((r): r is string => r !== undefined);
    if (blocked.length > 0) return void blocked.forEach((r) => fail("host", `not run: ${r}`));
    defer(plantControl(control));
    const ENV = { DEVTEAM_STORE: join(scratch, "devteam.sqlite"), DEVFORCE_LAB_HARNESS: "claude-code" };
    const d = draw();
    const pages = await buildShiftManagerPages(join(scratch, "pages"));
    let served: ServedShiftManager = await startShiftManager({ scratch, label: "devteam", config: CONFIG, pages, env: ENV });
    defer(() => served.stop());
    const workDir = served.workDir;
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
    const surface: Surface = {
      tag: "sm",
      label: "Shift Manager",
      box,
      origin: () => served.origin,
      reopenPath: () => "/shift-coordinator",
      async open(p) {
        await openShiftManager(p, served.origin, "/shift-coordinator");
        await box(p).waitFor({ timeout: 60_000 });
      },
      async restart() {
        await served.stop();
        served = await startShiftManager({ scratch, label: "devteam", config: CONFIG, pages, env: ENV, workDir });
      },
    };
    say("the Shift Coordinator: legs a, b, c");
    await walkSurface(page, surface, d, ctx);

    // ---- a task filed with two images: its run names both. A second task is cancelled mid-run and Retried:
    // the board offers Retry only on a failed or cancelled task, so that is the re-run a person has.
    say("a task filed with two images: its run, then a cancelled task's Retry");
    const fileTask = async (marker: string, words: readonly string[]) => {
      await surface.open(page);
      await paste(box(page), "bug-1.png", "image/png", wordPng(words[0]));
      await pick(page, [{ name: "bug-2.png", mimeType: "image/png", buffer: Buffer.from(wordPng(words[1])) }]);
      // Wait for the send itself: leaving the page first can abort an upload or the action request.
      if ((await sendLine(page, surface, `File a task for the Coder titled "${marker}" with the two attached images. The task: report the word written on each image, and change no file.`)) === null) return false;
      await openShiftManager(page, served.origin, "/tasks");
      const row = page.getByText(marker).first();
      if (!(await row.waitFor({ timeout: 300_000 }).then(() => true, () => false))) return false;
      await row.click();
      return true;
    };
    const status = page.getByTestId("task-action-row");
    const session = page.getByTestId("task-slot");
    // The brief is the Shift Coordinator's own writing, and it saw the images: a word it copied there proves nothing of the run.
    const briefNames = async (words: readonly string[]) => {
      await page.locator('[role="tab"][data-tab="brief"]').click();
      await page.getByTestId("task-brief").waitFor({ timeout: 30_000 }).catch(() => undefined);
      const brief = (await page.getByTestId("task-brief").innerText().catch(() => "")).toUpperCase();
      await page.locator('[role="tab"][data-tab="session"]').click();
      return words.filter((w) => brief.includes(w));
    };
    const reaches = (state: string, timeout: number) =>
      page.locator(`[data-testid="task-action-row"][data-status="${state}"]`).waitFor({ timeout }).then(() => true, () => false);

    const words = drawWords(d.words);
    const marker = `closure-${randomBytes(3).toString("hex")}`;
    const leakedFirst = (await fileTask(marker, words)) ? await briefNames(words) : undefined;
    if (leakedFirst === undefined) fail("task-run", `no task "${marker}" was filed from the line`);
    else if (leakedFirst.length > 0) fail("task-run", `the brief itself names ${leakedFirst.join(", ")}: its run can't show it read the images`);
    else {
      const first = await readUntilNamed(session, words);
      const named = over("task-run", words).filter((w) => first.includes(w));
      if (named.length !== 2) fail("task-run", `the task's run names ${named.length} of ${words.join(", ")}: ${JSON.stringify(first.slice(-300))}`);
      evidence(`task ${marker} ${words.join("/")}`);
    }

    const again = drawWords(d.words);
    const second = `closure-${randomBytes(3).toString("hex")}`;
    const leakedAgain = (await fileTask(second, again)) ? await briefNames(again) : undefined;
    if (leakedAgain === undefined) fail("re-run", `no task "${second}" was filed from the line`);
    else if (leakedAgain.length > 0) fail("re-run", `the brief itself names ${leakedAgain.join(", ")}: its Retry can't show it read the images`);
    else if (!(await reaches("in_progress", 300_000))) fail("re-run", `"${second}" never started running (status ${await status.getAttribute("data-status").catch(() => "none")})`);
    else {
      await page.getByTestId("task-action-cancel").click();
      await page.getByTestId("task-action-confirm-yes").click();
      if (!(await reaches("cancelled", 60_000))) fail("re-run", `"${second}" didn't end as cancelled`);
      else {
        // Each word must be drawn in the task's session more times than before Retry, so what the cancelled
        // run already wrote can't pass the re-run, wherever the page draws it.
        const before = (await session.innerText()).toUpperCase();
        await page.getByTestId("task-action-retry").click();
        if (!(await reaches("in_progress", 60_000))) fail("re-run", "Retry never started a second run");
        else {
          const added = await readUntilAdded(session, again, before);
          const renamed = over("re-run", again).filter((w) => added.includes(w));
          if (renamed.length !== 2) fail("re-run", `the Retry names ${renamed.length} of ${again.join(", ")}: its brief's images didn't reach it`);
        }
      }
      evidence(`re-run ${second} ${again.join("/")}`);
    }
  })
  .run();
