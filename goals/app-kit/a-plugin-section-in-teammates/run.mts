/**
 * Goal: a plugin adds a section, an item and a sheet to Teammates' sidebar without touching Teammates'
 * code, and they look and behave like the built-in ones, which are fills of the same slots, drawn
 * the same way. See goal.md.
 *
 * Model-free, real host, real browser. Teammates' pages are built once from a scratch copy of the
 * package's source (a control's patch lands only in that copy, and is printed), knowing no plugin.
 * The host is Teammates' own (`packages/teammates/host.mts`) served by `fsdev dev` over those
 * pages, with the plugin kits `fixtures/lab.config.mts` installs. Headless Chromium reads what the
 * sidebar draws.
 *
 * Signals:
 *   a:section      the usage plugin's section is in the sidebar, its body drawn, under a header built
 *                  as the built-in Team section's is
 *   a:no-rail      with no plugin sidebar and no pin, no rail is drawn: a section is part of the
 *                  default sidebar
 *   a:item-opens   the usage section's item opens its sheet over the conversation
 *   a:item-only    a plugin with only an item in the built-in Team section: the item is drawn there,
 *                  after the team's rows, and opens its sheet
 *   a:panel-tab    a plugin's panel tab is on the right panel's rail, after Routines
 *   a:panel-body   clicking it draws its body for the open teammate; another teammate's panel draws it for that one
 *   a:panel-sheet  the tab's button opens the plugin's sheet
 *   a:panel-kept   after a reload, the teammate opens on the plugin's tab again
 *   b:withheld     restarted with the built-in Contributors section withheld, it is gone
 *   b:others       ...and the Team section, its rows and the plugin's section draw as before
 *
 * Controls:
 *   GOAL_CONTROL=hand-drawn-built-ins  the page draws the built-in sections by hand beside the slot's
 *                                      fills: must FAIL b:withheld
 *   GOAL_CONTROL=no-panel-tabs         the panel draws only its built-in tabs, as before the
 *                                      `panelTabs` slot: must FAIL a:panel-tab
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-section-in-teammates/run.mts
 */
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { fixturePath, freePort, goalTmpDir, REPO_ROOT, repoPath, runGoal, startHost, type Host } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { teammatesFolder } from "../../teammates-lab/lab.mts";

const PACKAGE = repoPath("packages", "teammates");
const USER = "u_goal";
const say = (s: string) => console.error(`[plugin-section ${new Date().toISOString().slice(11, 19)}] ${s}`);

type Patch = { file: string; from: string; to: string; why: string };
const CONTROLS: Record<string, Patch[]> = {
  "": [],
  // The built-in sections drawn by hand, the slot's fills appended: what D2 rejects. Withholding one has no effect.
  "hand-drawn-built-ins": [
    {
      file: "src/components/SidebarSections.tsx",
      from: 'import { SidebarSection } from "./SidebarSection";',
      to: 'import { SidebarSection } from "./SidebarSection";\nimport { ContributorsSection, WorkersSection } from "./sidebar-bodies";',
      why: "the sidebar imports the built-in bodies to draw them itself",
    },
    {
      file: "src/components/SidebarSections.tsx",
      from: "const ordered = useMemo(() => inOrder(sections.fills), [sections.fills]);",
      to:
        'const ordered = useMemo(() => inOrder([...([["workers", "Team", 10, WorkersSection], ["contributors", "Contributors", 20, ContributorsSection]] as const).filter(([key]) => !sections.fills.some((f) => f.key === key)).map(([key, title, order, component]) => ({ key, title, fields: { order }, state: "ready" as const, component })), ...sections.fills]), [sections.fills]);',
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
const CONTROL = process.env.GOAL_CONTROL ?? "";
if (!(CONTROL in CONTROLS)) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).filter(Boolean).join(", ")}`);
  process.exit(2);
}

/** Teammates' pages, built from a scratch copy of its source with `patches` applied. */
function buildPages(scratch: string, patches: readonly Patch[]): string {
  const root = join(scratch, "source");
  cpSync(PACKAGE, root, { recursive: true, filter: (src) => !/[/\\](node_modules|dist|dist-client|\.flow-state)$/.test(src) });
  symlinkSync(join(PACKAGE, "node_modules"), join(root, "node_modules"));
  const tsconfig = join(root, "tsconfig.json");
  writeFileSync(tsconfig, readFileSync(tsconfig, "utf8").replace('"../../tsconfig.base.json"', JSON.stringify(join(REPO_ROOT, "tsconfig.base.json"))));
  // The build config reads its build-inputs plugin, and the repository it records, from two folders up: the checkout's.
  const viteConfig = join(root, "vite.config.ts");
  writeFileSync(
    viteConfig,
    readFileSync(viteConfig, "utf8")
      .replace('"../../scripts/build-inputs.mjs"', JSON.stringify(join(REPO_ROOT, "scripts/build-inputs.mjs")))
      .replace('fileURLToPath(new URL("../..", import.meta.url))', JSON.stringify(REPO_ROOT)),
  );
  for (const patch of patches) {
    const path = join(root, patch.file);
    const before = readFileSync(path, "utf8");
    const after = before.replace(patch.from, patch.to);
    if (after === before) throw new Error(`setup: ${patch.why}, but ${patch.file} has nothing to patch (looked for ${patch.from})`);
    writeFileSync(path, after);
    say(`control ${CONTROL}: ${patch.file}: ${patch.why}\n    - ${patch.from}\n    + ${patch.to}`);
  }
  const pages = join(scratch, "pages");
  const built = spawnSync(join(PACKAGE, "node_modules", ".bin", "vite"), ["build", "--config", viteConfig, "--outDir", pages, "--emptyOutDir", "--logLevel", "error"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (built.status !== 0) throw new Error(`setup: vite build failed: ${(built.stderr || built.stdout).slice(-1500)}`);
  return pages;
}

/**
 * Teammates on `pages`, with the plugins `plugins` names and the built-in section `withhold` withheld:
 * `fsdev dev` over the fixture config in a Teammates folder of its own (the lab's `teammatesFolder`,
 * a scratch repository trusted under a scratch home), so each start has a fresh store.
 */
async function startTeammates(scratch: string, pages: string, port: number, plugins: string, withhold: string): Promise<Host> {
  const folder = join(scratch, `folder-${withhold || "all"}`);
  const env = teammatesFolder(folder, join(scratch, "home"), { TEAMMATES_USER: USER, GOAL_PLUGINS: plugins, GOAL_WITHHOLD: withhold });
  return startHost({
    name: `Teammates (plugins: ${plugins || "none"}; withheld: ${withhold || "none"})`,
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
  await nav.locator("[data-worker]").first().waitFor({ timeout: 30_000 });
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
async function panelTab(page: Page, failures: string[], notes: string[]): Promise<void> {
  const rows = page.getByRole("navigation", { name: "Workers" }).locator("[data-worker]");
  const first = (await rows.nth(0).getAttribute("data-worker")) ?? "";
  const second = (await rows.nth(1).getAttribute("data-worker")) ?? "";
  await rows.nth(0).click();
  await panelRail(page).waitFor({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(1_000);
  const tabs = await railTabs(page).catch(() => [] as string[]);
  const routines = tabs.findIndex((name) => name.startsWith("Routines"));
  if (!tabs.includes("Log") || routines === -1 || tabs.indexOf("Log") < routines) {
    failures.push(`a:panel-tab: the plugin's tab isn't on the panel's rail after Routines; ${first}'s rail reads ${JSON.stringify(tabs)}`);
    return;
  }
  notes.push(`a:panel-tab: rail ${tabs.join(", ")}`);

  await panelRail(page).getByRole("tab", { name: "Log" }).click();
  const one = await logBody(page);
  await rows.nth(1).click();
  await page.waitForTimeout(500);
  await panelRail(page).getByRole("tab", { name: "Log" }).click();
  const two = await logBody(page);
  // The fill gets each teammate's id; the rows show names, so the two bodies must differ and each name a teammate.
  if (one === undefined || two === undefined || !one.startsWith("Log for ") || !two.startsWith("Log for ") || one.split("\n")[0] === two.split("\n")[0]) {
    failures.push(`a:panel-body: the tab's body isn't drawn for each open teammate: ${first} read ${JSON.stringify(one)}, ${second} read ${JSON.stringify(two)}`);
  } else notes.push(`a:panel-body: ${first} → ${JSON.stringify(one.split("\n")[0])}, ${second} → ${JSON.stringify(two.split("\n")[0])}`);

  await page.getByRole("region", { name: "Log" }).getByRole("button", { name: "Open the log" }).click({ timeout: 10_000 });
  const dialog = page.getByRole("dialog", { name: "Panel log" });
  const sheet = await dialog.innerText({ timeout: 10_000 }).catch(() => undefined);
  if (sheet === undefined || !sheet.includes("Shipped the onboarding fix")) failures.push(`a:panel-sheet: the tab's button didn't open its sheet; read ${JSON.stringify(sheet)}`);
  else notes.push("a:panel-sheet: the tab's button opens \"Panel log\"");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);

  await page.reload();
  await rows.nth(1).click({ timeout: 30_000 });
  await panelRail(page).waitFor({ timeout: 15_000 }).catch(() => undefined);
  const kept = await panelRail(page).getByRole("tab", { name: "Log" }).getAttribute("aria-selected", { timeout: 10_000 }).catch(() => null);
  const body = await logBody(page);
  if (kept !== "true" || body === undefined || body.split("\n")[0] !== two?.split("\n")[0]) failures.push(`a:panel-kept: after a reload ${second} doesn't open on the plugin's tab (selected ${kept}, body ${JSON.stringify(body)})`);
  else notes.push(`a:panel-kept: ${second} opens on Log after a reload`);
}

await runGoal(async (failures, tell) => {
  const scratch = goalTmpDir("a-plugin-section-in-teammates");
  const pages = buildPages(scratch, CONTROLS[CONTROL]!);
  const browser = await launchChromium();
  const port = await freePort();
  let host = await startTeammates(scratch, pages, port, "usage,team-notes,panel-log", "");
  const notes: string[] = [];
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.goto(host.origin);
    const first = await readSidebar(page);
    tell.over("a · the sidebar's sections", first.map((section) => `${section.key}: ${JSON.stringify(section.text)}`));
    const team = first.find((section) => section.key === "workers");
    const usage = first.find((section) => section.key === "usage");
    if (usage === undefined || !usage.text.includes("Spent this week: $12.40")) failures.push(`a:section: the usage plugin's section isn't in the sidebar with its body; sections: ${JSON.stringify(first)}`);
    else if (team === undefined || usage.header !== "Usage" || usage.headerClass !== team.headerClass) {
      failures.push(`a:section: the usage section's header isn't the frame the built-in Team section has: ${JSON.stringify({ usage: [usage.header, usage.headerClass], team: [team?.header, team?.headerClass] })}`);
    } else notes.push(`a:section: sections ${first.map((section) => section.key).join(", ")}; usage header "${usage.header}" in Team's frame`);

    const rails = await page.getByRole("navigation", { name: "Rail" }).count();
    if (rails !== 0) failures.push(`a:no-rail: a rail is drawn though the default sidebar is all there is (${rails})`);
    else notes.push("a:no-rail: no rail beside the default sidebar");

    const spend = await openSheet(page, "Spend by teammate", "Spend this week");
    if (spend === undefined || !spend.includes("Chief of staff spent $9.10")) failures.push(`a:item-opens: the usage section's item didn't open its sheet; read ${JSON.stringify(spend)}`);
    else notes.push(`a:item-opens: ${JSON.stringify(spend.split("\n").filter(Boolean))}`);

    // Where the item is: in the Team section, after the team's rows (a DOM order read, not a slot read).
    const placed = await page
      .getByRole("navigation", { name: "Workers" })
      .locator('[data-sidebar-section="workers"]')
      .evaluate((section) => {
        const item = [...section.querySelectorAll("button")].find((b) => b.textContent === "Team notes");
        const lastTeammate = [...section.querySelectorAll("[data-worker]")].at(-1);
        return item === undefined ? "absent" : lastTeammate === undefined || lastTeammate.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
      })
      .catch(() => "absent");
    if (placed === "absent") failures.push(`a:item-only: the team-notes item isn't in the Team section; it reads ${JSON.stringify(team?.text)}`);
    else if (placed === "before") failures.push(`a:item-only: the team-notes item is drawn before the team's rows: ${JSON.stringify(team?.text)}`);
    else {
      const sheet = await openSheet(page, "Team notes", "Team notes");
      if (sheet === undefined || !sheet.includes("Standup moves to Thursday")) failures.push(`a:item-only: the team-notes item didn't open its sheet; read ${JSON.stringify(sheet)}`);
      else notes.push("a:item-only: Team section item opens its sheet");
    }
    await panelTab(page, failures, notes);

    const contributors = first.find((section) => section.key === "contributors");
    if (contributors === undefined) failures.push(`setup: the Contributors section isn't drawn before it is withheld, so withholding it proves nothing; sections: ${JSON.stringify(first.map((section) => section.key))}`);

    host.stop();
    await host.exited;
    host = await startTeammates(scratch, pages, port, "usage,team-notes", "contributors");
    await page.goto(host.origin);
    const second = await readSidebar(page);
    tell.over("b · the sidebar's sections, Contributors withheld", second.map((section) => `${section.key}: ${JSON.stringify(section.text)}`));
    if (second.some((section) => section.key === "contributors" || section.header === "Contributors")) failures.push(`b:withheld: the withheld Contributors section is still drawn: ${JSON.stringify(second.map((section) => section.key))}`);
    else notes.push(`b:withheld: sections ${second.map((section) => section.key).join(", ")}`);
    const same = (key: string) => second.find((section) => section.key === key)?.text === first.find((section) => section.key === key)?.text;
    if (!same("workers") || !same("usage")) {
      failures.push(`b:others: the Team and Usage sections don't draw as before: before ${JSON.stringify(first.filter((section) => section.key !== "contributors"))}, after ${JSON.stringify(second)}`);
    } else notes.push("b:others: Team and Usage unchanged");

    if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors.join(" | ")}`);
    return { failures, evidence: notes.join("; ") };
  } finally {
    host.stop();
    await browser.close();
  }
});
