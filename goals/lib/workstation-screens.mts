/**
 * Workstation's Plugins and Settings screens, driven as a person does, for a goal that installs,
 * changes or approves a plugin, or saves a setting, in a real browser.
 *
 * - The Plugins screen (`?screen=plugins`) lists each plugin as a row (`[data-plugin-row]`, with its
 *   `data-state`). A switch, Remove or turn-on only joins the batch in the bar at the top
 *   (`[data-plugin-waiting]`); *Review and restart* opens the app kit's approval
 *   (`[data-plugin-approval]`), whose *Approve and restart* makes them.
 * - *Install plugin* opens a dialog: a pack picked there is staged and previewed
 *   (`[data-change-kind="install"]`, its tree's `[data-hash]`), and *Install and restart*
 *   (`[data-approve]`) applies it with any change waiting.
 * - Settings shows one section at a time; one *Save changes* saves every section's changes.
 */
import type { Locator, Page } from "playwright";

/** The install dialog. */
export const installDialog = (page: Page): Locator => page.getByRole("dialog", { name: "Install a plugin" });

/** What refuses a step on either screen: a stage, an Apply, a review. */
export const pluginProblem = (page: Page): Locator => page.locator("[data-plugin-problem], [data-approval-problem]");

/** Open the Plugins screen at `origin` (a page address with or without a query) and wait for its list to read. */
export async function openPluginsScreen(page: Page, origin: string, goto: (page: Page, url: string) => Promise<unknown> = (p, url) => p.goto(url)): Promise<void> {
  const url = new URL(origin);
  url.searchParams.set("screen", "plugins");
  await goto(page, url.href);
  await page.locator('main[aria-label="Plugins"]').waitFor({ timeout: 60_000 });
  // The list lands with the settings view's first read.
  await page.locator('main[aria-label="Plugins"] :is([data-plugin-row], [data-plugin-empty], [role="status"])').first().waitFor({ timeout: 60_000 });
}

/** Open the install dialog from the Plugins screen. */
export async function openInstall(page: Page): Promise<Locator> {
  const dialog = installDialog(page);
  if (!(await dialog.isVisible())) await page.getByRole("button", { name: "Install plugin" }).click({ timeout: 30_000 });
  await dialog.waitFor({ timeout: 30_000 });
  return dialog;
}

/**
 * Pick pack `file` in the install dialog and wait for its preview. Every file of the tree is shown
 * before its text is read. Throws with the page's own words when it refuses the pack.
 */
export async function pickPack(page: Page, file: string): Promise<{ install: Locator; hash: string; text: string }> {
  const dialog = await openInstall(page);
  await dialog.getByLabel("Plugin pack").setInputFiles(file);
  const install = dialog.locator('[data-change-kind="install"]');
  const problem = pluginProblem(page);
  await install.or(problem).first().waitFor({ timeout: 60_000 });
  if ((await install.count()) === 0) throw new Error(`the page refused the pack ${file}: ${await problem.first().innerText()}`);
  const more = install.locator("[data-more-files]");
  if ((await more.count()) > 0) await more.click();
  return { install, hash: (await install.locator("[data-hash]").first().getAttribute("data-hash")) ?? "", text: await install.innerText() };
}

/** The switch on plugin `name`'s row. */
export const rowSwitch = (page: Page, name: string): Locator => page.locator(`[data-plugin-row="${name}"]`).getByRole("switch");

/**
 * Do `label` to plugin `name` from its row: *Turn off* and *Turn on* flip its switch; *Export*,
 * *Remove* and *Remove with …* are in its *More* menu. A change only joins the batch.
 */
export async function onPluginRow(page: Page, name: string, label: string): Promise<void> {
  const row = page.locator(`[data-plugin-row="${name}"]`);
  if (label === "Turn off" || label === "Turn on") {
    await row.getByRole("switch").click({ timeout: 15_000 });
    return;
  }
  await row.getByRole("button", { name: /^More for / }).click({ timeout: 15_000 });
  await page.getByRole("menuitem", { name: label, exact: true }).click({ timeout: 15_000 });
}

/**
 * Approve what waits: the install dialog's *Install and restart* when it is open (it makes the
 * batch's other changes too), else the review's *Approve and restart*, opening it from the bar when
 * it isn't open yet.
 */
export async function approvePlugins(page: Page): Promise<void> {
  const dialog = installDialog(page);
  if (await dialog.isVisible()) {
    await dialog.locator("[data-approve]").click({ timeout: 15_000 });
    return;
  }
  const approval = page.locator("[data-plugin-approval]");
  if (!(await approval.isVisible())) await page.locator("[data-plugin-waiting]").getByRole("button", { name: "Review and restart" }).click({ timeout: 15_000 });
  await approval.getByRole("button", { name: "Approve and restart" }).click({ timeout: 15_000 });
}

/** Open Settings at `origin` on section `section`, once it has read. */
export async function openSettingsSection(page: Page, origin: string, section: "Team" | "Models" | "Accounts" | "Coding" | "Developer"): Promise<void> {
  const url = new URL(origin);
  url.searchParams.set("screen", "settings");
  if (!page.url().startsWith(url.origin) || new URL(page.url()).searchParams.get("screen") !== "settings") await page.goto(url.href);
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: section, exact: true }).click({ timeout: 60_000 });
}

/** Save every section's unsaved changes with the one bar's *Save changes*. */
export const saveSettings = (page: Page): Promise<void> => page.getByRole("button", { name: "Save changes" }).click({ timeout: 15_000 });
