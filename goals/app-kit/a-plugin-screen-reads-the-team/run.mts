/**
 * Goal: a plugin's screen reads the team and its tasks, and reaches a teammate's own conversation,
 * through Workforce's client. See goal.md.
 *
 * Model-free (scripted), real host, real browser. Workstation's pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Workstation's own served by `fsdev dev` over those pages, with the plugin
 * `fixtures/lab.config.mts` installs.
 *
 * Signals:
 *   a:team     the sheet names the teammates the sidebar does, and Writer among them
 *   a:tasks    a task filed in a conversation is in the sheet, then done, with no reload
 *   a:message  what the sheet asks Writer is in the conversation Workstation opens for Writer
 *
 * Controls:
 *   GOAL_CONTROL=no-library     the page doesn't supply Workforce's client: must FAIL all three
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-screen-reads-the-team/run.mts
 */
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

const ASKED = "What did you finish this week?";
const NO_LIBRARY: PagePatch[] = [{ file: "src/main.tsx", from: '"@flow-state-dev/workforce/browser": workforce,', to: "", why: "the page doesn't supply Workforce's client" }];

await goal("app-kit › a plugin's screen reads the team", { model: "n/a", issue: "FIX-3412" })
  .control("no-library", { mustFail: ["a:team", "a:tasks", "a:message"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildWorkstationPages(scratch, control === "no-library" ? NO_LIBRARY : [], say);
    const folder = join(scratch, "folder");
    const env = workstationFolder(folder, join(scratch, "home"), { WORKSTATION_USER: "u_goal" });
    const port = await freePort();
    const served = await host({
      name: "Workstation",
      command: repoPath("node_modules", ".bin", "tsx"),
      args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fixturePath(import.meta.url, "lab.config.mts"), "--port", String(port), "--no-open"],
      cwd: folder,
      env,
      port,
      ready: "/",
    });
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(served.origin);
    return { page };
  })
  .leg("a", "the sheet reads the team and its tasks, and asks Writer in Writer's own conversation", async ({ page, equal, check, evidence }) => {
    const rows = page.locator('nav[aria-label="Workers"] button[data-worker]');
    const worker = (name: string) => page.locator(`nav[aria-label="Workers"] button[data-worker="${name}"]`);
    const sheet = page.getByRole("dialog", { name: "Team digest" });
    const open = () => page.getByRole("button", { name: "Team digest" }).click();
    const close = async () => {
      await page.keyboard.press("Escape");
      await sheet.waitFor({ state: "hidden", timeout: 5_000 });
    };
    const task = () => sheet.locator("[data-task]").evaluateAll((all) => all.map((one) => `${one.textContent}: ${one.getAttribute("data-task")}`));

    await worker("Chief of Staff").click({ timeout: 60_000 });
    await open();
    await sheet.locator("[data-mate]").first().waitFor({ timeout: 10_000 }).catch(() => undefined);
    const listed = (await sheet.locator("[data-mate]").allTextContents()).sort();
    const inSidebar = await rows.evaluateAll((all) => all.map((one) => one.getAttribute("data-worker")!));
    if (check("team", listed.includes("Writer") && inSidebar.every((name) => listed.includes(name)), `the sheet names ${JSON.stringify(listed)}, the sidebar ${JSON.stringify(inSidebar)}, and the sheet reads ${JSON.stringify((await sheet.textContent())?.slice(0, 300))}`)) {
      evidence(`team: all ${inSidebar.length} teammates of the sidebar, Writer among them`);
    }
    const before = await task();
    await close();

    await page.locator("textarea").first().fill("Get the launch note drafted [file]");
    await page.keyboard.press("Enter");
    await page.locator('[data-entry="assistant"]').first().waitFor({ timeout: 30_000 });
    await open();
    await sheet.locator('[data-task="done"]').waitFor({ timeout: 30_000 }).catch(() => undefined);
    if (equal("tasks", [before, await task()], [[], ["Draft the launch note: done"]], "the sheet's tasks before one is filed, and after")) evidence("tasks: none, then the launch note, done");

    await sheet.getByRole("button", { name: "Ask Writer" }).click({ timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(1_500);
    const refused = await sheet.locator("p[role=alert]").allTextContents();
    await close();
    await worker("Writer").click();
    const asked = page.locator('[data-entry="user"]', { hasText: ASKED });
    await asked.first().waitFor({ timeout: 10_000 }).catch(() => undefined);
    if (equal("message", [refused, await asked.count()], [[], 1], "what the sheet's send answered, and how often its words are in Writer's conversation")) evidence("message: in Writer's conversation, once");
  })
  .run();
