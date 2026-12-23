/**
 * Goal: a plugin's page is a place in Teammates: a tab opens it, its address keeps the open record,
 * and its tab counts what is left. See goal.md.
 *
 * Model-free (scripted), real host, real browser. Teammates' pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Teammates' own served by `fsdev dev` over those pages, with the plugin
 * `fixtures/lab.config.mts` installs.
 *
 * Signals:
 *   a:tab      the plugin's one tab opens its list on the left and its table across the main area
 *   a:record   a row opens one contract, and a second window on the same address shows that contract
 *   a:back     Back returns to the contract before
 *   a:waiting  the tab counts three waiting, and two once one is approved, with no reload
 *
 * Controls:
 *   GOAL_CONTROL=forget-record  the address leaves the record out: must FAIL a:record and a:back
 *   GOAL_CONTROL=first-count    the tab keeps the first count it read: must FAIL a:waiting
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-page-in-teammates/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of the table and of one contract.
 */
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildTeammatesPages, teammatesFolder, type PagePatch } from "../../teammates-lab/lab.mts";

const FORGET_RECORD: PagePatch[] = [{ file: "src/lib/address.ts", from: "set(ITEM, address.item);", to: "set(ITEM, undefined);", why: "the address leaves the open record out" }];
const FIRST_COUNT: PagePatch[] = [
  { file: "src/components/WorkersList.tsx", from: "const count: unknown = read.value;", to: "const held = useState<{ first?: unknown }>({})[0];\n  held.first ??= read.value;\n  const count: unknown = held.first;", why: "a tab keeps the first count it read" },
];

await goal("app-kit › a plugin's page is a place in Teammates", { model: "n/a", issue: "FIX-3345" })
  .control("forget-record", { mustFail: ["a:record", "a:back"] })
  .control("first-count", { mustFail: ["a:waiting"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildTeammatesPages(scratch, control === "forget-record" ? FORGET_RECORD : control === "first-count" ? FIRST_COUNT : [], say);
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void errors.push(error.message));
    page.on("console", (message) => void (message.type() === "error" && errors.push(message.text())));
    await page.goto(served.origin);
    return { page, context, errors };
  })
  .leg("a", "the plugin's page opens, keeps its place and counts what is left", async ({ page, context, errors, equal, check, evidence }) => {
    const shots = process.env.GOAL_SHOTS;
    const tabs = page.locator('nav[aria-label="Rail"] ul[aria-label="Tabs"] button');
    const tab = page.locator('nav[aria-label="Rail"]').getByRole("button", { name: "Contracts" });
    const waiting = () => page.locator("[data-rail-waiting]").textContent({ timeout: 5_000 }).catch(() => null);
    const contract = (on: typeof page) => on.locator("[data-contract] h2").textContent({ timeout: 10_000 }).catch(() => null);

    await tab.click({ timeout: 60_000 });
    const table = page.locator(".contracts-table");
    await table.waitFor({ timeout: 10_000 });
    const main = await page.locator('main[aria-label="Contracts"]').boundingBox();
    const seen = [await tabs.count(), await table.locator("tbody tr").count(), await page.locator(".contracts-row:visible").count(), await page.locator("textarea").count()];
    // The rail and the list take 328px of 1440; the page has the rest, as no teammate's panel is beside it.
    const wide = main !== null && Math.round(main.width) >= 1440 - 340;
    if (equal("tab", [...seen, wide], [2, 3, 3, 0, true], "tabs on the rail, contracts in the table, rows on the left, composers, and whether the page has the main area's full width")) evidence(`tab: the table is ${Math.round(main!.width)}px wide beside its list`);
    if (shots !== undefined) await page.screenshot({ path: join(shots, "page-table.png") });

    const before = await waiting();
    await page.locator(".contracts-row", { hasText: "Acme Ltd" }).click();
    await page.locator('[data-contract="acme"]').waitFor({ timeout: 5_000 });
    await page.locator(".contracts-row", { hasText: "Globex" }).click();
    await page.locator('[data-contract="globex"]').waitFor({ timeout: 5_000 });
    if (shots !== undefined) await page.screenshot({ path: join(shots, "page-record.png") });
    const second = await context.newPage();
    await second.goto(page.url());
    await second.locator('main[aria-label="Contracts"]').waitFor({ timeout: 30_000 });
    if (equal("record", [await contract(page), await contract(second)], ["Globex", "Globex"], "the contract open here, and in a second window on the same address")) evidence(`record: ${new URL(page.url()).search} opens Globex in a second window`);
    await second.close();

    await page.goBack();
    await page.waitForTimeout(500);
    if (equal("back", await page.locator("[data-contract]").getAttribute("data-contract", { timeout: 5_000 }).catch(() => null), "acme", "the contract Back returned to")) evidence("back: Acme Ltd again");

    if ((await page.locator('[data-contract="acme"]').count()) === 0) await page.locator(".contracts-row", { hasText: "Acme Ltd" }).click();
    await page.getByRole("button", { name: "Approve" }).click();
    await page.locator(".contracts-row", { hasText: "Acme Ltd" }).getByText("Approved").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(4_000);
    if (equal("waiting", [before, await waiting()], ["3", "2"], "the tab's count before and after one approval")) evidence("waiting: 3, then 2 after an approval");
    check("errors", errors.length === 0, `the page logged ${JSON.stringify(errors)}`);
  })
  .run();
