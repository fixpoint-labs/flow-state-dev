/**
 * Goal: a person keeps the teammates they use pinned on a rail, switches the left panel between
 * the default sidebar and a plugin's own sidebar, and folds either panel, and the app opens the
 * same way next time. See goal.md.
 *
 * Model-free, real host, real browser. Workstation's pages are built once from a scratch copy of the
 * package's source (a control's patch lands only in that copy, and is printed). The host is
 * Workstation's own, served by `fsdev dev` with two plugins of `a-plugin-section-in-workstation`:
 * `usage` (a section of the default sidebar) and `ledger` (a sidebar of its own). Headless
 * Chromium reads what the two rails and panels draw.
 *
 * Signals:
 *   a:pinned          Pin in a teammate's header adds it to the rail, which starts with no pins,
 *                     and clicking it there opens that teammate's conversation
 *   a:plugin-sidebar  the ledger plugin's sidebar is an icon on the rail after Team; clicking it
 *                     shows its body and hides the default sidebar; the usage section is no icon
 *   a:reload          after a reload the rail has the same pins and the same open sidebar
 *   a:right-fold      folding the right panel (its open tab, or its header's fold when it has one
 *                     tab and so no rail) leaves its rail; clicking a tab opens it again
 *   a:folds-kept      the left panel folded and the right panel folded are both still folded
 *                     after a reload
 *   a:page-errors     the page threw nothing
 *
 * Setup builds the pages, serves the host and opens the page; leg a walks the signals in order.
 *
 * Controls:
 *   GOAL_CONTROL=pins-not-kept   pins live in memory only: must FAIL a:reload
 *   GOAL_CONTROL=folds-not-kept  the right panel's fold lives in memory only: must FAIL a:folds-kept
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/pins-a-teammate-to-the-rail/run.mts
 */
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { freePort, REPO_ROOT, repoPath, type Host, type StartHostOptions } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { workstationFolder } from "../lab.mts";

const PACKAGE = repoPath("packages", "workstation");
/** The plugin-section goal's host config: Workstation with the plugins `GOAL_PLUGINS` names. */
const CONFIG = repoPath("goals", "app-kit", "a-plugin-section-in-workstation", "fixtures", "lab.config.mts");
const USER = "u_goal";

type Patch = { file: string; from: string; to: string; why: string };
const CONTROLS: Record<string, Patch[]> = {
  "pins-not-kept": [{ file: "src/lib/rail.ts", from: "      write(PINS, JSON.stringify(next));", to: "", why: "a pin is held in memory only, never written to the browser" }],
  "folds-not-kept": [{ file: "src/lib/rail.ts", from: '    write(PANEL_FOLDED, next ? "folded" : "open");', to: "", why: "the right panel's fold is held in memory only" }],
};

/** Workstation's pages, built from a scratch copy of its source with `control`'s patches applied. */
function buildPages(scratch: string, control: string, say: (line: string) => void): string {
  const patches = CONTROLS[control] ?? [];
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
    say(`control ${control}: ${patch.file}: ${patch.why}\n    - ${patch.from}\n    + ${patch.to}`);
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

/** Workstation with both plugins over a fresh folder, started by `host` (which stops it when the goal ends). */
async function startWorkstation(host: (options: StartHostOptions) => Promise<Host>, scratch: string, pages: string, port: number): Promise<Host> {
  const folder = join(scratch, "folder");
  const env = workstationFolder(folder, join(scratch, "home"), { WORKSTATION_USER: USER, GOAL_PLUGINS: "usage,ledger", GOAL_WITHHOLD: "" });
  return host({
    name: "Workstation (plugins: usage, ledger)",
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

await goal("workstation-lab › it pins a teammate to the rail", { model: "n/a" })
  // The pages are built from a patched copy of the source: switches this file reads.
  .control("pins-not-kept", { mustFail: ["a:reload"] })
  .control("folds-not-kept", { mustFail: ["a:folds-kept"] })
  .setup(async ({ scratch, control, say, host: start, defer }) => {
    const pages = buildPages(scratch, control, say);
    const browser = await launchChromium();
    defer(() => browser.close());
    const port = await freePort();
    const host = await startWorkstation(start, scratch, pages, port);
    return { browser, host };
  })
  .leg("a", "pins, the plugin's sidebar and both folds are kept across a reload", async ({ browser, host, fail, over, evidence }) => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(host.origin);
    const rows = page.locator('nav[aria-label="Workers"] button[data-worker]');
    await rows.first().waitFor({ timeout: 30_000 });
    const names = await rows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.worker ?? ""));
    // The ledger plugin's sidebar puts the rail up from the start; nothing is pinned yet.
    await rail(page).waitFor({ timeout: 10_000 }).catch(() => undefined);
    const defaults = (await rail(page).count()) === 0 ? [] : await pins(page);
    over("setup · the team and the pins before any", [`team: ${names.join(", ")}`, `pins: ${defaults.join(", ")}`]);
    const [first, other] = names;
    if (first === undefined || other === undefined) {
    throw new Error(`setup: the team needs two teammates to pin one and open it from another; read ${JSON.stringify(names)}`);
    }

    // a:pinned — Pin from the header, then open it from the rail.
    await page.locator(`nav[aria-label="Workers"] button[data-worker="${other}"]`).click();
    const pinButton = page.getByRole("button", { name: "Pin to the rail" });
    const hasPin = await pinButton.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (!hasPin) fail("pinned", `${other}'s header has no Pin to the rail button`);
    else {
    await pinButton.click();
    const after = await pins(page);
    await page.locator(`nav[aria-label="Workers"] button[data-worker="${first}"]`).click();
    await rail(page).locator(`[data-rail-pin="${other}"]`).click({ timeout: 5_000 }).catch(() => undefined);
    const opened = await current(page);
    if (defaults.length !== 0 || after.join() !== other || opened !== other) fail("pinned", `pins before ${JSON.stringify(defaults)}, after ${JSON.stringify(after)}, opened ${JSON.stringify(opened)}; wanted none, then [${other}], and ${other}`);
    else evidence(`pinned: no pins, then rail ${after.join(", ")}; the ${other} pin opens ${opened}`);
    }

    // a:plugin-sidebar — the plugin's sidebar is a rail icon whose body replaces the default sidebar.
    const sidebarsOnRail = await rail(page).locator("[data-rail-sidebar]").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? ""));
    const ledger = rail(page).getByRole("button", { name: "Ledger", exact: true });
    const hasLedger = await ledger.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (!hasLedger || sidebarsOnRail.join() !== "Team,Ledger") fail("plugin-sidebar", `the rail's sidebars read ${JSON.stringify(sidebarsOnRail)}; wanted Team, then Ledger (the usage section is no icon)`);
    else {
    await ledger.click();
    const ledgerShown = await page.getByText("Ledger: 3 entries this week").isVisible();
    const teamHidden = await hiddenNow(page, 'nav[aria-label="Workers"] [data-sidebar-section="workers"]');
    if (!ledgerShown || !teamHidden) fail("plugin-sidebar", `after its icon, the ledger sidebar ${ledgerShown ? "shows" : "doesn't show"} and the default sidebar is ${teamHidden ? "hidden" : "still shown"}`);
    else evidence("plugin-sidebar: Team, Ledger on the rail; Ledger shows its sidebar in place of the default one");
    }

    // a:reload — the same pins and the same open sidebar after a reload.
    const before = await pins(page);
    await page.reload();
    await rows.first().waitFor({ state: "attached", timeout: 30_000 });
    await page.waitForTimeout(1_000);
    const reloaded = await pins(page);
    const stillLedger = hasLedger && (await rail(page).getByRole("button", { name: "Ledger", exact: true }).getAttribute("aria-pressed")) === "true";
    if (reloaded.join() !== before.join() || !stillLedger) fail("reload", `before ${JSON.stringify(before)}, after ${JSON.stringify(reloaded)}; Ledger ${stillLedger ? "still" : "no longer"} the open sidebar`);
    else evidence(`reload: rail ${reloaded.join(", ")}, Ledger open`);

    // a:right-fold — the right panel folds on its open tab (or, with one tab and no rail, its header's fold) and keeps its rail.
    const tablist = page.getByRole("tablist", { name: "Panel" });
    const panel = page.locator("#panel-tabpanel");
    const foldRight = async () => {
    const fold = page.getByRole("button", { name: "Fold the panel" });
    if (await fold.isVisible()) await fold.click();
    else await tablist.locator('[role="tab"][aria-selected="true"]').click();
    };
    const hasPanel = await panel.waitFor({ timeout: 10_000 }).then(() => true, () => false);
    if (!hasPanel) fail("right-fold", "there is no right panel");
    else {
    await foldRight();
    const folded = await panel.evaluate((el) => (el as HTMLElement).hidden);
    const tabsLeft = await tablist.locator('[role="tab"]').count();
    await tablist.locator('[role="tab"]').first().click();
    const reopened = await panel.evaluate((el) => !(el as HTMLElement).hidden);
    if (!folded || tabsLeft === 0 || !reopened) fail("right-fold", `folded ${folded}, tabs left ${tabsLeft}, reopened ${reopened}`);
    else evidence(`right-fold: folds to ${tabsLeft} tabs and opens again`);
    }

    // a:folds-kept — fold both panels, reload, and both are still folded.
    if (hasPanel) {
    await foldRight();
    await page.getByRole("button", { name: "Collapse sidebar" }).click({ timeout: 5_000 }).catch(() => undefined);
    await page.reload();
    await rows.first().waitFor({ state: "attached", timeout: 30_000 });
    await tablist.waitFor({ timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(1_000);
    const leftFolded = await page.locator('nav[aria-label="Workers"]').evaluate((el) => (el as HTMLElement).hidden).catch(() => false);
    const rightFolded = await page.locator("#panel-tabpanel").evaluate((el) => (el as HTMLElement).hidden).catch(() => false);
    if (!leftFolded || !rightFolded) fail("folds-kept", `after a reload the left panel is ${leftFolded ? "folded" : "open"} and the right ${rightFolded ? "folded" : "open"}; wanted both folded`);
    else evidence("folds-kept: both panels still folded after a reload");
    }

    if (pageErrors.length > 0) fail("page-errors", pageErrors.join(" | "));
  })
  .run();
