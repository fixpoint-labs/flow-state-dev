/**
 * Goal: a person keeps the teammates they use pinned on a rail that is always in reach, switches
 * the left panel between the team and each plugin's tab, and folds either panel, and the app opens
 * the same way next time. See goal.md.
 *
 * Model-free, real host, real browser. Teammates' pages are built once from a scratch copy of the
 * package's source (a control's patch lands only in that copy, and is printed). The host is
 * Teammates' own, served by `fsdev dev` with the `usage` plugin of `a-plugin-tab-in-teammates`
 * (one tab, one item, one sheet). Headless Chromium reads what the two rails and panels draw.
 *
 * Signals:
 *   a:pinned      Pin in a teammate's header adds it to the rail, after the default pin, and
 *                 clicking it there opens that teammate's conversation
 *   a:reload      after a reload the rail has the same pins and the same open rail tab
 *   a:plugin-tab  the plugin's tab is an icon on the rail; clicking it shows its list and hides
 *                 the team's
 *   a:right-fold  clicking the right panel's open tab folds the panel and leaves its rail;
 *                 clicking a tab opens it again
 *
 * Controls:
 *   GOAL_CONTROL=pins-not-kept  pins live in memory only: must FAIL a:reload
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/teammates-lab/pins-a-teammate-to-the-rail/run.mts
 */
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { freePort, goalTmpDir, REPO_ROOT, repoPath, runGoal, startHost, type Host } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { teammatesFolder } from "../lab.mts";

const PACKAGE = repoPath("packages", "teammates");
/** The plugin-tab goal's host config: Teammates with the `usage` plugin when `GOAL_PLUGINS` names it. */
const CONFIG = repoPath("goals", "app-kit", "a-plugin-tab-in-teammates", "fixtures", "lab.config.mts");
const USER = "u_goal";
const say = (s: string) => console.error(`[rail-pins ${new Date().toISOString().slice(11, 19)}] ${s}`);

type Patch = { file: string; from: string; to: string; why: string };
const CONTROLS: Record<string, Patch[]> = {
  "": [],
  "pins-not-kept": [{ file: "src/lib/rail.ts", from: "      write(PINS, JSON.stringify(next));", to: "", why: "a pin is held in memory only, never written to the browser" }],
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

async function startTeammates(scratch: string, pages: string, port: number): Promise<Host> {
  const folder = join(scratch, "folder");
  const env = teammatesFolder(folder, join(scratch, "home"), { TEAMMATES_USER: USER, GOAL_PLUGINS: "usage", GOAL_WITHHOLD: "" });
  return startHost({
    name: "Teammates (plugin: usage)",
    command: repoPath("node_modules", ".bin", "tsx"),
    args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", CONFIG, "--port", String(port), "--no-open"],
    cwd: folder,
    env,
    port,
    ready: "/",
  });
}

const rail = (page: Page) => page.getByRole("navigation", { name: "Rail" });
/** The rail's pins, by name, in order. */
const pins = (page: Page) => rail(page).locator("[data-rail-pin]").evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.railPin ?? ""));
/** The teammate whose conversation is open: the list's current row. */
const current = (page: Page) => page.locator('nav[aria-label="Workers"] [data-worker][aria-current="true"]').getAttribute("data-worker", { timeout: 10_000 }).catch(() => null);
/** Whether `selector` is out of sight (it, or something holding it, is hidden). */
const hiddenNow = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => el.closest("[hidden]") !== null);

await runGoal(async (failures, tell) => {
  const scratch = goalTmpDir("pins-a-teammate-to-the-rail");
  const pages = buildPages(scratch, CONTROLS[CONTROL]!);
  const browser = await launchChromium();
  const port = await freePort();
  const host = await startTeammates(scratch, pages, port);
  const notes: string[] = [];
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(host.origin);
    const rows = page.locator('nav[aria-label="Workers"] button[data-worker]');
    await rows.first().waitFor({ timeout: 30_000 });
    const names = await rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.worker ?? ""));
    const defaults = await pins(page);
    tell.over("setup · the team and the default pins", [`team: ${names.join(", ")}`, `pins: ${defaults.join(", ")}`]);
    const other = names.find((name) => !defaults.includes(name));
    if (other === undefined) {
      failures.push(`setup: no teammate left to pin besides ${JSON.stringify(defaults)}`);
      return { failures, evidence: "" };
    }

    // a:pinned — Pin from the header, then open it from the rail.
    await page.locator(`nav[aria-label="Workers"] button[data-worker="${other}"]`).click();
    const pinButton = page.getByRole("button", { name: "Pin to the rail" });
    const hasPin = await pinButton.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (!hasPin) failures.push(`a:pinned: ${other}'s header has no Pin to the rail button`);
    else {
      await pinButton.click();
      const after = await pins(page);
      await page.locator(`nav[aria-label="Workers"] button[data-worker="${defaults[0] ?? names[0]}"]`).click();
      await rail(page).locator(`[data-rail-pin="${other}"]`).click({ timeout: 5_000 }).catch(() => undefined);
      const opened = await current(page);
      if (after.join() !== [...defaults, other].join() || opened !== other) failures.push(`a:pinned: pins ${JSON.stringify(after)}, opened ${JSON.stringify(opened)}; wanted ${JSON.stringify([...defaults, other])} and ${other}`);
      else notes.push(`a:pinned: rail ${after.join(", ")}; the ${other} pin opens ${opened}`);
    }

    // a:plugin-tab — the plugin's tab is a rail icon whose list replaces the team's.
    const usage = rail(page).getByRole("button", { name: "Usage", exact: true });
    const hasUsage = await usage.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (!hasUsage) failures.push("a:plugin-tab: the usage plugin's tab isn't on the rail");
    else {
      await usage.click();
      const usageShown = await page.getByText("Spent this week: $12.40").isVisible();
      const teamHidden = await hiddenNow(page, 'nav[aria-label="Workers"] [data-sidebar-section="workers"]');
      if (!usageShown || !teamHidden) failures.push(`a:plugin-tab: after its rail tab, the usage list ${usageShown ? "shows" : "doesn't show"} and the team list is ${teamHidden ? "hidden" : "still shown"}`);
      else notes.push("a:plugin-tab: Usage on the rail shows its list in place of the team's");
    }

    // a:reload — the same pins and the same rail tab after a reload.
    const before = await pins(page);
    await page.reload();
    await rows.first().waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(1_000);
    const reloaded = await pins(page);
    const stillUsage = hasUsage && (await rail(page).getByRole("button", { name: "Usage", exact: true }).getAttribute("aria-pressed")) === "true";
    if (reloaded.join() !== before.join() || !stillUsage) failures.push(`a:reload: before ${JSON.stringify(before)}, after ${JSON.stringify(reloaded)}; Usage ${stillUsage ? "still" : "no longer"} the open rail tab`);
    else notes.push(`a:reload: rail ${reloaded.join(", ")}, Usage open`);

    // a:right-fold — the right panel folds on its open tab and keeps its rail.
    const tablist = page.getByRole("tablist", { name: "Panel" });
    const open = tablist.locator('[role="tab"][aria-selected="true"]');
    const hasPanel = await open.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (!hasPanel) failures.push("a:right-fold: the right panel has no rail of tabs");
    else {
      await open.click();
      const folded = await page.locator("#panel-tabpanel").evaluate((el) => (el as HTMLElement).hidden);
      const tabsLeft = await tablist.locator('[role="tab"]').count();
      await tablist.locator('[role="tab"]').first().click();
      const reopened = await page.locator("#panel-tabpanel").evaluate((el) => !(el as HTMLElement).hidden);
      if (!folded || tabsLeft === 0 || !reopened) failures.push(`a:right-fold: folded ${folded}, tabs left ${tabsLeft}, reopened ${reopened}`);
      else notes.push(`a:right-fold: folds to ${tabsLeft} tabs and opens again`);
    }

    if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors.join(" | ")}`);
    return { failures, evidence: notes.join("; ") };
  } finally {
    host.stop();
    await browser.close();
  }
});
