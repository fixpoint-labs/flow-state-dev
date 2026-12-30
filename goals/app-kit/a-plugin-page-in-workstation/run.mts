/**
 * Goal: a plugin's page is a place in Workstation: a tab opens it, its address keeps the open record,
 * and its tab counts what is left. See goal.md.
 *
 * Model-free (scripted), real host, real browser. Workstation's pages are built once from a copy of the
 * package's source, knowing no plugin (a control's patch lands only in that copy, and is printed).
 * The host is Workstation's own served by `fsdev dev` over those pages, with the plugin
 * `fixtures/lab.config.mts` installs.
 *
 * Signals:
 *   a:tab      the plugin's one tab opens its list on the left and its table across the main area
 *   a:record   a row opens one contract, and a second window on the same address shows that contract
 *   a:back     Back returns to the contract before
 *   a:waiting  the tab counts three waiting, and two once one is approved, with no reload
 *   a:outside  the count goes up when a file it depends on appears, with nothing else changed
 *   a:many     in a short window every tab is still reachable: More lists the rest by name, and one
 *              picked there opens and takes a place on the rail
 *
 * Controls:
 *   GOAL_CONTROL=forget-record  the address leaves the record out: must FAIL a:record and a:back
 *   GOAL_CONTROL=first-count    the tab keeps the first count it read: must FAIL a:waiting
 *   GOAL_CONTROL=no-recount     a count is read again only when the store changes: must FAIL a:outside
 *   GOAL_CONTROL=no-more        the rail draws every tab whatever the height: must FAIL a:many
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-page-in-workstation/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of the table and of one contract.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

const FORGET_RECORD: PagePatch[] = [{ file: "src/lib/address.ts", from: "set(ITEM, address.item);", to: "set(ITEM, undefined);", why: "the address leaves the open record out" }];
const FIRST_COUNT: PagePatch[] = [
  { file: "src/components/RailTabs.tsx", from: "const count: unknown = read.value;", to: "const held = useState<{ first?: unknown }>({})[0];\n  held.first ??= read.value;\n  const count: unknown = held.first;", why: "a tab keeps the first count it read" },
];
const NO_RECOUNT: PagePatch[] = [{ file: "src/components/RailTabs.tsx", from: 'document.visibilityState === "visible" && refresh()', to: "undefined", why: "a count is read again only when the store changes" }];
const NO_MORE: PagePatch[] = [{ file: "src/components/RailTabs.tsx", from: "if (tabs.length <= places)", to: "if (tabs.length > 0)", why: "the rail draws every tab whatever the height" }];

await goal("app-kit › a plugin's page is a place in Workstation", { model: "n/a", issue: "FIX-3345" })
  .control("forget-record", { mustFail: ["a:record", "a:back"] })
  .control("first-count", { mustFail: ["a:waiting"] })
  .control("no-recount", { mustFail: ["a:outside"] })
  .control("no-more", { mustFail: ["a:many"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildWorkstationPages(scratch, control === "forget-record" ? FORGET_RECORD : control === "first-count" ? FIRST_COUNT : control === "no-more" ? NO_MORE : control === "no-recount" ? NO_RECOUNT : [], say);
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
    return { page, context, errors, folder };
  })
  .leg("a", "the plugin's page opens, keeps its place and counts what is left", async ({ page, context, errors, folder, equal, check, evidence }) => {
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
    if (equal("tab", [...seen, wide], [11, 3, 3, 0, true], "tabs on the rail, contracts in the table, rows on the left, composers, and whether the page has the main area's full width")) evidence(`tab: the table is ${Math.round(main!.width)}px wide beside its list`);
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

    writeFileSync(join(folder, "new-contract.pdf"), "");
    await page.waitForTimeout(13_000);
    if (equal("outside", await waiting(), "3", "the tab's count 13 seconds after a file it depends on appeared")) evidence("outside: 3 again once a contract is dropped in the folder");

    await page.setViewportSize({ width: 1440, height: 460 });
    await page.waitForTimeout(500);
    const more = page.locator("[data-rail-more]");
    const names = () => tabs.evaluateAll((all) => all.map((one) => one.getAttribute("aria-label")));
    const onRail = await names();
    await more.click({ timeout: 3_000 }).catch(() => undefined);
    const under = await page.locator("[data-rail-more-tab]").allTextContents();
    if (shots !== undefined) await page.screenshot({ path: join(shots, "many-tabs.png") });
    await page.getByRole("menuitem", { name: "Incidents" }).click({ timeout: 3_000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    const after = [new URL(page.url()).searchParams.get("page"), (await names()).includes("Incidents")];
    const inReach = await tabs.last().evaluate((el) => el.getBoundingClientRect().bottom <= window.innerHeight - 80);
    if (equal("many", [onRail.filter((name) => name !== "More").length + under.length, under.length > 0, ...after, inReach], [11, true, "incidents", true, true], "tabs on the rail and under More, whether More has any, the page picked there, whether it is on the rail now, and whether the rail's last button is above Settings")) evidence(`many: ${onRail.length - 1} on the rail and ${under.length} under More`);
    check("errors", errors.length === 0, `the page logged ${JSON.stringify(errors)}`);
  })
  .run();
