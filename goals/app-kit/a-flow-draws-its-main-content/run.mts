/**
 * Goal: a worker flow draws its own main content in Workstation: its teammate opens on the flow's
 * screen, with the conversation in it and one tab away, and no other teammate changes. See goal.md.
 *
 * Model-free (scripted), real host, real browser. Workstation's pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Workstation's own served by `fsdev dev` over those pages, with the plugin
 * `fixtures/lab.config.mts` installs.
 *
 * Signals:
 *   a:opens   picking the flow's teammate shows the flow's own table, not a page of conversation
 *   a:others  a teammate on another flow has no tabs, and shows its conversation
 *   a:record  a row opens one contract, a second window on the same address shows it, and Back leaves it
 *   a:talk    a line sent in the screen is answered there, and is in the conversation's own tab
 *
 * Controls:
 *   GOAL_CONTROL=any-flow     a screen shows for every flow's teammates: must FAIL a:others
 *   GOAL_CONTROL=forget-tab   the address leaves the open tab's record out: must FAIL a:record
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-flow-draws-its-main-content/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of the screen and of the conversation's tab.
 */
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

const ANY_FLOW: PagePatch[] = [{ file: "src/components/TeammateScreen.tsx", from: "fill.fields.flow === worker.flow", to: "true", why: "a screen shows for every flow's teammates" }];
const FORGET_TAB: PagePatch[] = [{ file: "src/components/App.tsx", from: "{ tab: namedTab, item: contentItem }", to: "{ tab: namedTab }", why: "the address leaves the open tab's record out" }];

await goal("app-kit › a flow draws its main content in Workstation", { model: "n/a", issue: "FIX-3278" })
  .control("any-flow", { mustFail: ["a:others"] })
  .control("forget-tab", { mustFail: ["a:record"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildWorkstationPages(scratch, control === "any-flow" ? ANY_FLOW : control === "forget-tab" ? FORGET_TAB : [], say);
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void errors.push(error.message));
    page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));
    await page.goto(served.origin);
    return { page, context, errors };
  })
  .leg("a", "the flow's teammate opens on the flow's own screen, and no other changes", async ({ page, context, errors, equal, check, evidence }) => {
    const shots = process.env.GOAL_SHOTS;
    const workers = page.locator('nav[aria-label="Workers"]');
    const tabs = page.locator('[role="tablist"][aria-label$="screens"] [role="tab"]');
    const composers = page.locator("textarea[data-composer]");
    const contract = (on: typeof page) => on.locator("[data-contract] h2").textContent({ timeout: 10_000 }).catch(() => null);

    await workers.getByRole("button", { name: /^Desk/ }).click({ timeout: 60_000 });
    const screen = page.locator('section[aria-label="Contracts"]');
    await screen.locator("table").waitFor({ timeout: 15_000 });
    const opened = [await tabs.allTextContents(), await screen.locator("tbody tr").count(), await composers.count(), new URL(page.url()).searchParams.get("tab")];
    if (equal("opens", opened, [["Contracts", "Conversation"], 3, 1, "contracts"], "the tabs, contracts in the table, composers on screen, and the tab in the address")) evidence("opens: Desk opens on its three contracts, its conversation beside them");

    await composers.fill("How long is Acme's notice?");
    await composers.press("Enter");
    const answered = (at: string) => page.locator(at).getByText("Acme needs sixty days.").count();
    await screen.getByText("Acme needs sixty days.").first().waitFor({ timeout: 30_000 }).catch(() => undefined);
    const inScreen = await answered('section[aria-label="Contracts"]');
    if (shots !== undefined) await page.screenshot({ path: join(shots, "flow-screen.png") });
    await tabs.filter({ hasText: "Conversation" }).click();
    await page.waitForTimeout(500);
    if (shots !== undefined) await page.screenshot({ path: join(shots, "flow-conversation.png") });
    if (equal("talk", [inScreen, await screen.count(), await answered('main[aria-label="Conversation"]')], [1, 0, 1], "the answer in the screen, the screen after picking Conversation, and the answer there")) evidence("talk: a line sent in the screen is answered there and in the conversation's tab");

    await tabs.filter({ hasText: "Contracts" }).click();
    await screen.getByRole("button", { name: "Globex" }).click();
    await page.locator('[data-contract="globex"]').waitFor({ timeout: 5_000 });
    const second = await context.newPage();
    await second.goto(page.url());
    await second.locator('section[aria-label="Contracts"]').waitFor({ timeout: 30_000 });
    const there = await contract(second);
    await second.close();
    await page.goBack();
    await page.waitForTimeout(500);
    if (equal("record", [there, await screen.locator("table").count()], ["Globex", 1], "the contract a second window opened on, and the table after Back")) evidence("record: Globex in a second window, and Back returns to the table");

    await workers.getByRole("button", { name: /^Writer/ }).click();
    await page.locator('main[aria-label="Conversation"]').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(500);
    if (equal("others", [await tabs.count(), await screen.count(), await composers.count()], [0, 0, 1], "tabs, the desk's screen and composers at Writer")) evidence("others: Writer has its conversation and no tabs");
    check("errors", errors.length === 0, `the page logged ${JSON.stringify(errors)}`);
  })
  .run();
