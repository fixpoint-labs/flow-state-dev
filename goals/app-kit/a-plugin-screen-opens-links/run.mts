/**
 * Goal: a plugin's sheet opens what it shows: a teammate, a task, another sheet. See goal.md.
 *
 * Model-free (scripted), real host, real browser. Teammates' pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Teammates' own served by `fsdev dev` over those pages, with the plugin
 * `fixtures/lab.config.mts` installs. Headless Chromium presses the sheet's rows and reads the page.
 *
 * Signals:
 *   a:teammate  a teammate's row opens that teammate's conversation, and the sheet is gone
 *   a:task      a task's row opens that task, filed in a conversation that isn't the open one
 *   a:sheet     a row opens the plugin's other sheet, on its item, in this one's place
 *   a:gone      the row of a teammate who isn't on the team leaves the page as it was, with no error
 *
 * Controls:
 *   GOAL_CONTROL=first-teammate     every teammate's row opens the first one: must FAIL a:teammate
 *   GOAL_CONTROL=open-conversation  a task is looked for in the open conversation: must FAIL a:task
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-screen-opens-links/run.mts
 */
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildTeammatesPages, teammatesFolder, type PagePatch } from "../../teammates-lab/lab.mts";

const TASK = "Draft the launch note";
const FIRST_TEAMMATE: PagePatch[] = [{ file: "src/components/App.tsx", from: "        selectWorker(id);\n      }),", to: "        selectWorker(landedTalking.current[0]!.id);\n      }),", why: "a plugin's link opens the first teammate" }];
const OPEN_CONVERSATION: PagePatch[] = [
  { file: "src/components/App.tsx", from: 'openTask: (task) => openPopup({ kind: "task", ...task })', to: 'openTask: (task) => openPopup({ kind: "task", ...task, sessionId: conversations.current["teammates.researcher"]! })', why: "a task is looked for in the open conversation" },
];

await goal("app-kit › what a plugin's screen shows opens", { model: "n/a", issue: "FIX-3398" })
  .control("first-teammate", { mustFail: ["a:teammate"] })
  .control("open-conversation", { mustFail: ["a:task"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildTeammatesPages(scratch, control === "first-teammate" ? FIRST_TEAMMATE : control === "open-conversation" ? OPEN_CONVERSATION : [], say);
    const folder = join(scratch, "folder");
    const env = teammatesFolder(folder, join(scratch, "home"), { TEAMMATES_USER: "u_goal" });
    const port = await freePort();
    const served = await host({
      name: "Teammates",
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
    const errors: string[] = [];
    page.on("pageerror", (error) => void errors.push(error.message));
    page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));
    await page.goto(served.origin);
    return { page, errors };
  })
  .leg("a", "each row of the plugin's sheet opens what it names", async ({ page, errors, check, equal, evidence }) => {
    const worker = (name: string) => page.locator(`nav[aria-label="Workers"] button[data-worker="${name}"]`);
    const composer = () => page.locator("textarea").first().getAttribute("placeholder");
    const sheets = () => page.getByRole("dialog").evaluateAll((all) => all.map((dialog) => dialog.getAttribute("aria-label")));
    const press = async (name: string) => {
      if (!(await sheets()).includes("Team map")) await page.getByRole("button", { name: "Team map" }).click();
      const sheet = page.getByRole("dialog", { name: "Team map" });
      await sheet.getByRole("button", { name, exact: true }).click({ timeout: 10_000 });
      await page.waitForTimeout(1_000);
    };
    const close = async () => {
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 5_000 });
    };

    // Chief of Staff files the task; the page then moves to Researcher, whose conversation holds none.
    await worker("Chief of Staff").click({ timeout: 60_000 });
    await page.locator("textarea").first().fill("Get the launch note drafted [file]");
    await page.keyboard.press("Enter");
    await page.locator('[data-entry="assistant"]').first().waitFor({ timeout: 30_000 });
    await worker("Researcher").click();

    await press(TASK);
    const task = page.getByRole("dialog").first();
    const words = (await task.textContent({ timeout: 5_000 }).catch(() => null)) ?? "";
    const found = words.includes("Done.") && /draft the launch note/i.test(words);
    if (check("task", found, `pressing the task's row opened ${JSON.stringify(await sheets())}, reading ${JSON.stringify(words.slice(0, 200))}`)) evidence(`task: ${JSON.stringify(await sheets())}, with Writer's answer, over Researcher's conversation`);
    await close();

    await press("Note 3");
    const item = await page.locator("[data-note]").textContent({ timeout: 5_000 }).catch(() => null);
    if (equal("sheet", [await sheets(), item], [["Note"], "note-3"], "the sheet that opened in the first one's place, and its item")) evidence("sheet: Note, on note-3");
    await close();

    const before = errors.length;
    await press("Someone who left");
    if (equal("gone", [await composer(), await sheets(), errors.slice(before)], ["Message Researcher…", ["Team map"], []], "the page after the row of a teammate who left")) evidence("gone: the sheet and Researcher's conversation stay, no error");

    await press("Writer");
    if (equal("teammate", [await composer(), await sheets()], ["Message Writer…", []], "the conversation the teammate's row opened, and the sheets still open")) evidence("teammate: Writer's conversation, no sheet over it");
  })
  .run();
