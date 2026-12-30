/**
 * The Workstation lab's screenshot command: `pnpm --filter @flow-state-dev/workstation screenshots`.
 *
 * Photographs the lab's own screens into the folder `FSD_SCREENSHOTS_DIR` names, one PNG per screen,
 * under the same names wherever it runs, so a coding run's review can show each screen before and
 * after the run (harness-manager's `commandCheck` `screenshots`). The package script prepares the tree
 * first (install, then the pages' build); this file then boots the lab the way its goal checks do
 * (`goals/workstation-lab/lab.mts`'s `startWorkstation`, a fresh store, every coding worker on the scripted
 * harness, no model), files one coding task so a conversation holds a review waiting on you, and
 * photographs, in headless Chromium:
 *
 * - `sidebar`: the list of workers.
 * - `conversation`: the conversation of the worker that files tasks (the one whose `WORKER.md` says
 *   `delegates:`), with the review waiting in it.
 * - `review-card`: that review's card.
 * - `open-review`: the review Open review opens.
 * - `teammate-conversation`: the conversation of a worker that hands nothing to a coder (Researcher), whose
 *   header counts no coders.
 *
 * The page's clock is fixed and its motion reduced, and what the server writes fresh on every boot (the
 * run's branch, which carries its id, and the run's time) is masked, so a screen a run didn't touch comes
 * out byte for byte the same and reads as unchanged.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR, FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import { createClient } from "@flow-state-dev/client";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { stopProcessGroup } from "../../goals/lib/index.mts";
import { launchChromium } from "../../goals/lib/playwright.mts";
import { sleep, startWorkstation } from "../../goals/workstation-lab/lab.mts";

const OUT = process.env.FSD_SCREENSHOTS_DIR;
if (OUT === undefined || OUT === "") throw new Error("screenshots: FSD_SCREENSHOTS_DIR is not set; it names the folder the PNGs go in.");
const USER = "u_screens";
const WORKERS = new URL("./workforce/teams/teammates/workers/", import.meta.url);
/** The worker that files tasks: the team's one `WORKER.md` that names `delegates:`, by its id and its name. */
const FILER = (() => {
  for (const folder of readdirSync(WORKERS)) {
    const text = readFileSync(new URL(`${folder}/WORKER.md`, WORKERS), "utf8");
    if (/^delegates:/m.test(text)) return { id: `teammates.${folder}`, name: /^name: (.+)$/m.exec(text)![1]!.trim() };
  }
  throw new Error("screenshots: no worker in the team names `delegates:`, so none can file the task.");
})();
const CODER = "teammates.codex";
const TASK = { title: "Note the screenshots run", goal: "Write SCRIPTED-RUN.md in the checkout, and commit it." };
const BOARD = "tasks";

const scratch = mkdtempSync(join(tmpdir(), "workstation-screens-"));
const workdir = join(scratch, "workdir");
mkdirSync(workdir, { recursive: true });
writeFileSync(join(workdir, "README.md"), "# Team\n");
writeFileSync(join(workdir, ".gitignore"), `${FLOW_STATE_DIR}/${DATA_DIR}/\n`);
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=screens", "-c", "user.email=screens@example.com", ...args], { cwd: workdir });
git("init", "-q", "-b", "main");
git("add", ".");
git("commit", "-q", "-m", "Start the README");

const lab = await startWorkstation(scratch, USER, { GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200", AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "" }, workdir);
const browser = await launchChromium(() => stopProcessGroup(lab.child));
try {
  // One coding task, filed from that worker's conversation, that waits for your review.
  const fsd = createClient({ userId: USER, baseUrl: lab.origin });
  const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: FILER.id });
  const flow = session.flowId ?? session.flowKind;
  const sent = await fsd.flow(flow).send(taskActionName("createTask", BOARD), { assignee: CODER, ...TASK }, { sessionId: session.id });
  await sent.wait();
  for (let waited = 0; ; waited += 1_000) {
    const tasks = (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value as Array<{ holds?: Array<{ ask: { kind: string } }> }>;
    if (tasks.some((task) => task.holds?.some((hold) => hold.ask.kind === "review"))) break;
    if (waited > 180_000) throw new Error("screenshots: the scripted task never waited for its review");
    await sleep(1_000);
  }

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", colorScheme: "light" });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date("2026-01-05T09:00:00Z"));
  page.setDefaultTimeout(60_000);
  await page.goto(lab.origin);
  // The run's branch (its id) and its time differ on every boot: masked, so they never read as a change.
  const shot = { animations: "disabled" as const, caret: "hide" as const, mask: [page.locator("[data-review-branch], [data-run-total], [data-land-hint]")] };

  const sidebar = page.locator('nav[aria-label="Workers"]');
  await sidebar.waitFor();
  await sidebar.screenshot({ ...shot, path: join(OUT, "sidebar.png") });

  await sidebar.locator(`button[data-worker="${FILER.name}"]`).click();
  const card = page.locator('section[aria-label="Asks you"][data-waiting="open"]').first();
  await card.getByRole("button", { name: "Open review" }).waitFor();
  await card.locator("[data-review-loading]").waitFor({ state: "detached" });
  await page.screenshot({ ...shot, path: join(OUT, "conversation.png") });
  await card.screenshot({ ...shot, path: join(OUT, "review-card.png") });

  await card.getByRole("button", { name: "Open review" }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await dialog.locator("[data-review-body]").waitFor();
  await dialog.screenshot({ ...shot, path: join(OUT, "open-review.png") });

  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await sidebar.locator('button[data-worker="Researcher"]').click();
  await page.getByLabel("Message Researcher").waitFor();
  await page.screenshot({ ...shot, path: join(OUT, "teammate-conversation.png") });
  console.log(`screenshots: wrote sidebar, conversation, review-card, open-review and teammate-conversation to ${OUT}`);
} finally {
  await browser.close().catch(() => undefined);
  // The lab logs into the scratch folder until it exits: stop listening first, then remove the folder.
  lab.child.stdout?.removeAllListeners("data");
  lab.child.stderr?.removeAllListeners("data");
  stopProcessGroup(lab.child);
  rmSync(scratch, { recursive: true, force: true });
}
