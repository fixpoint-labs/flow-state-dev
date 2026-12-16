/**
 * Goal: a plugin adds a tab, an item and a sheet to Teammates' sidebar without touching Teammates'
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
 *   a:tab          the usage plugin's tab is in the sidebar, its body drawn, under a header built
 *                  as the built-in Team tab's is
 *   a:item-opens   the usage tab's item opens its sheet over the conversation
 *   a:item-only    a plugin with only an item in the built-in Team tab: the item is drawn there,
 *                  after the team's rows, and opens its sheet
 *   b:withheld     restarted with the built-in Contributors tab withheld, it is gone
 *   b:others       ...and the Team tab, its rows and the plugin's tab draw as before
 *
 * Controls:
 *   GOAL_CONTROL=hand-drawn-built-ins  the page draws the built-in tabs by hand beside the slot's
 *                                      fills: must FAIL b:withheld
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-tab-in-teammates/run.mts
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
const say = (s: string) => console.error(`[plugin-tab ${new Date().toISOString().slice(11, 19)}] ${s}`);

type Patch = { file: string; from: string; to: string; why: string };
const CONTROLS: Record<string, Patch[]> = {
  "": [],
  // The built-in tabs drawn by hand, the slot's fills appended: what D2 rejects. Withholding one has no effect.
  "hand-drawn-built-ins": [
    {
      file: "src/components/SidebarTabs.tsx",
      from: 'import { SidebarSection } from "./SidebarSection";',
      to: 'import { SidebarSection } from "./SidebarSection";\nimport { ContributorsTab, WorkersTab } from "./sidebar-bodies";',
      why: "the sidebar imports the built-in bodies to draw them itself",
    },
    {
      file: "src/components/SidebarTabs.tsx",
      from: "const ordered = useMemo(() => inTabOrder(tabs.fills), [tabs.fills]);",
      to:
        'const ordered = useMemo(() => inTabOrder([...([["workers", "Team", 10, WorkersTab], ["contributors", "Contributors", 20, ContributorsTab]] as const).filter(([key]) => !tabs.fills.some((f) => f.key === key)).map(([key, title, order, component]) => ({ key, title, fields: { order }, state: "ready" as const, component })), ...tabs.fills]), [tabs.fills]);',
      why: "the built-in tabs are drawn whatever the slot lists, the plugins' fills beside them",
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
 * Teammates on `pages`, with the plugins `plugins` names and the built-in tab `withhold` withheld:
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

/** What the sidebar draws, each rail tab's list included: each tab's key, its header's text and class, and its text. */
async function readSidebar(page: Page): Promise<{ key: string; header: string | null; headerClass: string | null; text: string }[]> {
  const nav = page.getByRole("navigation", { name: "Workers" });
  // Every tab had its chance to load: the team list's rows are the last to land, drawn even while the rail shows another tab.
  await nav.locator("[data-worker]").first().waitFor({ state: "attached", timeout: 30_000 });
  await page.waitForTimeout(1_000);
  return nav.locator("[data-sidebar-section]").evaluateAll((sections) =>
    sections.map((section) => {
      const header = section.querySelector(":scope > button");
      return {
        key: (section as HTMLElement).dataset.sidebarSection ?? "",
        header: header?.textContent ?? null,
        headerClass: header?.getAttribute("class") ?? null,
        // Its text whether or not its rail tab is the one showing.
        text: (section.textContent ?? "").replace(/\s+/g, " ").trim(),
      };
    }),
  );
}

/**
 * Open the rail tab named `tab`, click its item named `item`, and read the sheet named `sheet` it
 * opens; `undefined` when none opens. The list panel shows one rail tab at a time.
 */
async function openSheet(page: Page, tab: string, item: string, sheet: string): Promise<string | undefined> {
  const railTab = page.getByRole("navigation", { name: "Rail" }).getByRole("button", { name: tab, exact: true });
  if ((await railTab.getAttribute("aria-pressed")) !== "true") await railTab.click({ timeout: 10_000 });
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

await runGoal(async (failures, tell) => {
  const scratch = goalTmpDir("a-plugin-tab-in-teammates");
  const pages = buildPages(scratch, CONTROLS[CONTROL]!);
  const browser = await launchChromium();
  const port = await freePort();
  let host = await startTeammates(scratch, pages, port, "usage,team-notes", "");
  const notes: string[] = [];
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.goto(host.origin);
    const first = await readSidebar(page);
    tell.over("a · the sidebar's tabs", first.map((tab) => `${tab.key}: ${JSON.stringify(tab.text)}`));
    const team = first.find((tab) => tab.key === "workers");
    const usage = first.find((tab) => tab.key === "usage");
    if (usage === undefined || !usage.text.includes("Spent this week: $12.40")) failures.push(`a:tab: the usage plugin's tab isn't in the sidebar with its body; tabs: ${JSON.stringify(first)}`);
    else if (team === undefined || usage.header !== "Usage" || usage.headerClass !== team.headerClass) {
      failures.push(`a:tab: the usage tab's header isn't the frame the built-in Team tab has: ${JSON.stringify({ usage: [usage.header, usage.headerClass], team: [team?.header, team?.headerClass] })}`);
    } else notes.push(`a:tab: tabs ${first.map((tab) => tab.key).join(", ")}; usage header "${usage.header}" in Team's frame`);

    const spend = await openSheet(page, "Usage", "Spend by teammate", "Spend this week");
    if (spend === undefined || !spend.includes("Chief of staff spent $9.10")) failures.push(`a:item-opens: the usage tab's item didn't open its sheet; read ${JSON.stringify(spend)}`);
    else notes.push(`a:item-opens: ${JSON.stringify(spend.split("\n").filter(Boolean))}`);

    // Where the item is: in the Team tab, after the team's rows (a DOM order read, not a slot read).
    const placed = await page
      .getByRole("navigation", { name: "Workers" })
      .locator('[data-sidebar-section="workers"]')
      .evaluate((tab) => {
        const item = [...tab.querySelectorAll("button")].find((b) => b.textContent === "Team notes");
        const lastTeammate = [...tab.querySelectorAll("[data-worker]")].at(-1);
        return item === undefined ? "absent" : lastTeammate === undefined || lastTeammate.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
      })
      .catch(() => "absent");
    if (placed === "absent") failures.push(`a:item-only: the team-notes item isn't in the Team tab; it reads ${JSON.stringify(team?.text)}`);
    else if (placed === "before") failures.push(`a:item-only: the team-notes item is drawn before the team's rows: ${JSON.stringify(team?.text)}`);
    else {
      const sheet = await openSheet(page, "Team", "Team notes", "Team notes");
      if (sheet === undefined || !sheet.includes("Standup moves to Thursday")) failures.push(`a:item-only: the team-notes item didn't open its sheet; read ${JSON.stringify(sheet)}`);
      else notes.push("a:item-only: Team tab item opens its sheet");
    }
    const contributors = first.find((tab) => tab.key === "contributors");
    if (contributors === undefined) failures.push(`setup: the Contributors tab isn't drawn before it is withheld, so withholding it proves nothing; tabs: ${JSON.stringify(first.map((tab) => tab.key))}`);

    host.stop();
    await host.exited;
    host = await startTeammates(scratch, pages, port, "usage,team-notes", "contributors");
    await page.goto(host.origin);
    const second = await readSidebar(page);
    tell.over("b · the sidebar's tabs, Contributors withheld", second.map((tab) => `${tab.key}: ${JSON.stringify(tab.text)}`));
    if (second.some((tab) => tab.key === "contributors" || tab.header === "Contributors")) failures.push(`b:withheld: the withheld Contributors tab is still drawn: ${JSON.stringify(second.map((tab) => tab.key))}`);
    else notes.push(`b:withheld: tabs ${second.map((tab) => tab.key).join(", ")}`);
    const same = (key: string) => second.find((tab) => tab.key === key)?.text === first.find((tab) => tab.key === key)?.text;
    if (!same("workers") || !same("usage")) {
      failures.push(`b:others: the Team and Usage tabs don't draw as before: before ${JSON.stringify(first.filter((tab) => tab.key !== "contributors"))}, after ${JSON.stringify(second)}`);
    } else notes.push("b:others: Team and Usage unchanged");

    if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors.join(" | ")}`);
    return { failures, evidence: notes.join("; ") };
  } finally {
    host.stop();
    await browser.close();
  }
});
