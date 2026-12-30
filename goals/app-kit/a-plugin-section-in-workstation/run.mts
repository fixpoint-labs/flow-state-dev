/**
 * Goal: a plugin adds a section, an item and a sheet to Workstation's sidebar without touching Workstation's
 * code, and they look and behave like the built-in ones, which are fills of the same slots, drawn
 * the same way. See goal.md.
 *
 * Model-free, real host, real browser. Workstation's pages are built once from a scratch copy of the
 * package's source (a control's patch lands only in that copy, and is printed), knowing no plugin.
 * The host is Workstation's own (`packages/workstation/host.mts`) served by `fsdev dev` over those
 * pages, with the plugin kits `fixtures/lab.config.mts` installs. Headless Chromium reads what the
 * sidebar draws.
 *
 * Signals:
 *   a:section      the usage plugin's section is in the sidebar, its body drawn, under a header built
 *                  as the built-in Direct Reports section's is
 *   a:no-tab       a section is part of the default sidebar, so the rail has no tab for it
 *   a:item-opens   the usage section's item opens its sheet over the conversation
 *   a:item-only    a plugin with only an item in the built-in Direct Reports section: the item is drawn there,
 *                  after the team's rows, and opens its sheet
 *   a:panel-tab    a plugin's panel tab is on the right panel's rail, after Routines
 *   a:panel-body   clicking it draws its body for the open teammate; another teammate's panel draws it for that one
 *   a:panel-sheet  the tab's button opens the plugin's sheet
 *   a:panel-kept   after a reload, the teammate opens on the plugin's tab again
 *   b:withheld     restarted with the built-in Direct Reports section withheld, it is gone
 *   b:others       ...and the plugin's section draws as before
 *
 * Controls:
 *   GOAL_CONTROL=hand-drawn-built-ins  the page draws the built-in sections by hand beside the slot's
 *                                      fills: must FAIL b:withheld
 *   GOAL_CONTROL=no-panel-tabs         the panel draws only its built-in tabs, as before the
 *                                      `panelTabs` slot: must FAIL a:panel-tab
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-section-in-workstation/run.mts
 */
import { join } from "node:path";
import type { Page } from "playwright";
import { fixturePath, freePort, REPO_ROOT, repoPath, type Host } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, openTeammate, pickList, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

const USER = "u_goal";

const CONTROLS: Record<string, PagePatch[]> = {
  // The built-in sections drawn by hand, the slot's fills appended: what D2 rejects. Withholding one has no effect.
  "hand-drawn-built-ins": [
    {
      file: "src/components/SidebarSections.tsx",
      from: 'import { SidebarSection } from "./SidebarSection";',
      to: 'import { SidebarSection } from "./SidebarSection";\nimport { PluginTeammatesSection, WorkersSection } from "./sidebar-bodies";',
      why: "the sidebar imports the built-in bodies to draw them itself",
    },
    {
      file: "src/components/SidebarSections.tsx",
      from: "const ordered = useMemo(() => inOrder(sections.fills), [sections.fills]);",
      to:
        'const ordered = useMemo(() => inOrder([...([["workers", "Direct Reports", 10, WorkersSection], ["plugins", "From plugins", 20, PluginTeammatesSection]] as const).filter(([key]) => !sections.fills.some((f) => f.key === key)).map(([key, title, order, component]) => ({ key, title, fields: { order }, state: "ready" as const, component })), ...sections.fills]), [sections.fills]);',
      why: "the built-in sections are drawn whatever the slot lists, the plugins' fills beside them",
    },
  ],
  // The panel's rail as it was before the `panelTabs` slot: the built-in tabs only.
  "no-panel-tabs": [
    {
      file: "src/components/TeammatePanel.tsx",
      from: "    ...pluginTabs.map((fill) => fill.key),\n",
      to: "",
      why: "the panel lists only its built-in tabs",
    },
  ],
};

/**
 * Workstation on `pages`, with the plugins `plugins` names and the built-in section `withhold` withheld:
 * `fsdev dev` over the fixture config in a Workstation folder of its own (the lab's `workstationFolder`,
 * a scratch repository trusted under a scratch home), so each start has a fresh store.
 */
function startWorkstation(host: LegContext["host"], scratch: string, pages: string, port: number, plugins: string, withhold: string): Promise<Host> {
  const folder = join(scratch, `folder-${withhold || "all"}`);
  const env = workstationFolder(folder, join(scratch, "home"), { WORKSTATION_USER: USER, GOAL_PLUGINS: plugins, GOAL_WITHHOLD: withhold });
  return host({
    name: `Workstation (plugins: ${plugins || "none"}; withheld: ${withhold || "none"})`,
    command: repoPath("node_modules", ".bin", "tsx"),
    args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fixturePath(import.meta.url, "lab.config.mts"), "--port", String(port), "--no-open"],
    cwd: folder,
    env,
    port,
    ready: "/",
  });
}

/** What the sidebar draws: each section's key, its header's text and class, and its text. */
async function readSidebar(page: Page): Promise<{ key: string; header: string | null; headerClass: string | null; text: string }[]> {
  const nav = page.getByRole("navigation", { name: "Workers" });
  // Every section had its chance to load: the team list's rows are the last to land.
  await nav.locator("[data-worker]").first().waitFor({ state: "attached", timeout: 30_000 });
  await pickList(page, "Direct Reports");
  await page.waitForTimeout(1_000);
  return nav.locator("[data-sidebar-section]").evaluateAll((sections) =>
    sections.map((section) => {
      const header = section.querySelector(":scope > button");
      return {
        key: (section as HTMLElement).dataset.sidebarSection ?? "",
        header: header?.textContent ?? null,
        headerClass: header?.getAttribute("class") ?? null,
        text: (section as HTMLElement).innerText,
      };
    }),
  );
}

/** Click the sidebar item named `item`, and read the sheet named `sheet` it opens; `undefined` when none opens. */
async function openSheet(page: Page, item: string, sheet: string): Promise<string | undefined> {
  await page.getByRole("navigation", { name: "Workers" }).getByRole("button", { name: item }).click({ timeout: 10_000 });
  const dialog = page.getByRole("dialog", { name: sheet });
  const opened = await dialog.waitFor({ timeout: 10_000 }).then(() => true, () => false);
  if (!opened) return undefined;
  await page.waitForTimeout(500);
  const text = await dialog.innerText();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
  return text;
}

/** The open teammate's right panel, and the tabs on its rail by name, in order. */
const panelRail = (page: Page) => page.getByRole("tablist", { name: "Panel" });
const railTabs = (page: Page) => panelRail(page).getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("aria-label") ?? ""));
/** The plugin tab's body, as drawn: `undefined` when it isn't. */
const logBody = (page: Page) => page.getByRole("region", { name: "Log" }).innerText({ timeout: 10_000 }).catch(() => undefined);

/** The panel-log plugin's tab on the right panel: on the rail, drawn for the open teammate, opening its sheet, kept across a reload. */
async function panelTab(page: Page, { fail, evidence }: Pick<LegContext, "fail" | "evidence">): Promise<void> {
  const rows = page.getByRole("navigation", { name: "Workers" }).locator("[data-worker]");
  const first = (await rows.nth(0).getAttribute("data-worker")) ?? "";
  const second = (await rows.nth(1).getAttribute("data-worker")) ?? "";
  await openTeammate(page, first);
  await panelRail(page).waitFor({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1_000);
  const tabs = await railTabs(page).catch(() => [] as string[]);
  const routines = tabs.findIndex((name) => name.startsWith("Routines"));
  if (!tabs.includes("Log") || routines === -1 || tabs.indexOf("Log") < routines) {
    fail("panel-tab", `the plugin's tab isn't on the panel's rail after Routines; ${first}'s rail reads ${JSON.stringify(tabs)}`);
    return;
  }
  evidence(`panel-tab: rail ${tabs.join(", ")}`);

  await panelRail(page).getByRole("tab", { name: "Log" }).click();
  const one = await logBody(page);
  await openTeammate(page, second);
  await page.waitForTimeout(500);
  await panelRail(page).getByRole("tab", { name: "Log" }).click();
  const two = await logBody(page);
  // The fill gets each teammate's id; the rows show names, so the two bodies must differ and each name a teammate.
  if (one === undefined || two === undefined || !one.startsWith("Log for ") || !two.startsWith("Log for ") || one.split("\n")[0] === two.split("\n")[0]) {
    fail("panel-body", `the tab's body isn't drawn for each open teammate: ${first} read ${JSON.stringify(one)}, ${second} read ${JSON.stringify(two)}`);
  } else evidence(`panel-body: ${first} → ${JSON.stringify(one.split("\n")[0])}, ${second} → ${JSON.stringify(two.split("\n")[0])}`);

  await page.getByRole("region", { name: "Log" }).getByRole("button", { name: "Open the log" }).click({ timeout: 10_000 });
  const dialog = page.getByRole("dialog", { name: "Panel log" });
  const sheet = await dialog.innerText({ timeout: 10_000 }).catch(() => undefined);
  if (sheet === undefined || !sheet.includes("Shipped the onboarding fix")) fail("panel-sheet", `the tab's button didn't open its sheet; read ${JSON.stringify(sheet)}`);
  else evidence('panel-sheet: the tab\'s button opens "Panel log"');
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);

  await page.reload();
  await openTeammate(page, second);
  await panelRail(page).waitFor({ timeout: 15_000 }).catch(() => undefined);
  const kept = await panelRail(page).getByRole("tab", { name: "Log" }).getAttribute("aria-selected", { timeout: 10_000 }).catch(() => null);
  const body = await logBody(page);
  if (kept !== "true" || body === undefined || body.split("\n")[0] !== two?.split("\n")[0]) fail("panel-kept", `after a reload ${second} doesn't open on the plugin's tab (selected ${kept}, body ${JSON.stringify(body)})`);
  else evidence(`panel-kept: ${second} opens on Log after a reload`);
}

type Sidebar = Awaited<ReturnType<typeof readSidebar>>;

await goal("app-kit › a plugin section in teammates", { model: "n/a", issue: "FIX-3179" })
  .control("hand-drawn-built-ins", { mustFail: ["b:withheld"] })
  .control("no-panel-tabs", { mustFail: ["a:panel-tab"] })
  .setup(async ({ scratch, control, say, defer, host }) => {
    const pages = buildWorkstationPages(scratch, CONTROLS[control], say);
    const browser = await launchChromium();
    defer(() => browser.close());
    const port = await freePort();
    const first = await startWorkstation(host, scratch, pages, port, "usage,team-notes,panel-log", "");
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    /** What leg a leaves leg b: the sidebar it read. */
    const memo: { sidebar?: Sidebar } = {};
    return { scratch, pages, port, first, page, pageErrors, memo };
  })
  .leg("a", "a plugin's section, item and panel tab are drawn and behave like the built-in ones", async ({ page, first: host, memo, fail, evidence, over }) => {
    await page.goto(host.origin);
    const first = await readSidebar(page);
    memo.sidebar = first;
    over("the sidebar's sections", first.map((section) => `${section.key}: ${JSON.stringify(section.text)}`));
    const team = first.find((section) => section.key === "workers");
    const usage = first.find((section) => section.key === "usage");
    if (usage === undefined || !usage.text.includes("Spent this week: $12.40")) fail("section", `the usage plugin's section isn't in the sidebar with its body; sections: ${JSON.stringify(first)}`);
    else if (team === undefined || usage.header !== "Usage" || usage.headerClass !== team.headerClass) {
      fail("section", `the usage section's header isn't the frame the built-in Direct Reports section has: ${JSON.stringify({ usage: [usage.header, usage.headerClass], team: [team?.header, team?.headerClass] })}`);
    } else evidence(`section: sections ${first.map((section) => section.key).join(", ")}; usage header "${usage.header}" in Direct Reports' frame`);

    const tabs = await page.getByRole("navigation", { name: "Rail" }).locator("[data-rail-sidebar], [data-rail-page]").evaluateAll((all) => all.map((tab) => tab.getAttribute("aria-label") ?? ""));
    if (tabs.join() !== "Direct Reports,Sessions") fail("no-tab", `the rail's tabs read ${JSON.stringify(tabs)}; a section adds none to Direct Reports and Sessions`);
    else evidence("no-tab: the rail has the two built-in lists alone");

    const spend = await openSheet(page, "Spend by teammate", "Spend this week");
    if (spend === undefined || !spend.includes("Chief of staff spent $9.10")) fail("item-opens", `the usage section's item didn't open its sheet; read ${JSON.stringify(spend)}`);
    else evidence(`item-opens: ${JSON.stringify(spend.split("\n").filter(Boolean))}`);

    // Where the item is: in the Direct Reports section, after the team's rows (a DOM order read, not a slot read).
    const placed = await page
      .getByRole("navigation", { name: "Workers" })
      .locator('[data-sidebar-section="workers"]')
      .evaluate((section) => {
        const item = [...section.querySelectorAll("button")].find((b) => b.textContent === "Team notes");
        const lastTeammate = [...section.querySelectorAll("[data-worker]")].at(-1);
        return item === undefined ? "absent" : lastTeammate === undefined || lastTeammate.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
      })
      .catch(() => "absent");
    if (placed === "absent") fail("item-only", `the team-notes item isn't in the Direct Reports section; it reads ${JSON.stringify(team?.text)}`);
    else if (placed === "before") fail("item-only", `the team-notes item is drawn before the team's rows: ${JSON.stringify(team?.text)}`);
    else {
      const sheet = await openSheet(page, "Team notes", "Team notes");
      if (sheet === undefined || !sheet.includes("Standup moves to Thursday")) fail("item-only", `the team-notes item didn't open its sheet; read ${JSON.stringify(sheet)}`);
      else evidence("item-only: Direct Reports item opens its sheet");
    }
    await panelTab(page, { fail, evidence });
  })
  .leg("b", "restarted with the built-in Direct Reports section withheld, it is gone and the rest draw as before", async ({ scratch, pages, port, page, pageErrors, first: firstHost, memo, host, fail, evidence, over }) => {
    const first = memo.sidebar ?? [];
    if (!first.some((section) => section.key === "workers")) {
      fail("setup", `the Direct Reports section isn't drawn before it is withheld, so withholding it proves nothing; sections: ${JSON.stringify(first.map((section) => section.key))}`);
    }

    firstHost.stop();
    await firstHost.exited;
    const restarted = await startWorkstation(host, scratch, pages, port, "usage,team-notes", "workers");
    await page.goto(restarted.origin);
    const second = await readSidebar(page);
    over("the sidebar's sections, Direct Reports withheld", second.map((section) => `${section.key}: ${JSON.stringify(section.text)}`));
    if (second.some((section) => section.key === "workers" || section.header === "Direct Reports")) fail("withheld", `the withheld Direct Reports section is still drawn: ${JSON.stringify(second.map((section) => section.key))}`);
    else evidence(`withheld: sections ${second.map((section) => section.key).join(", ")}`);
    const same = (key: string) => second.find((section) => section.key === key)?.text === first.find((section) => section.key === key)?.text;
    if (!same("usage")) {
      fail("others", `the Usage section doesn't draw as before: before ${JSON.stringify(first.filter((section) => section.key !== "workers"))}, after ${JSON.stringify(second)}`);
    } else evidence("others: Usage unchanged");

    if (pageErrors.length > 0) fail("page-errors", pageErrors.join(" | "));
  })
  .run();
