/**
 * Goal: every teammate is in the sidebar's list its own `userSession` names, one list open at a
 * time, a person can move one between them, and the rail keeps the order they put it in. See goal.md.
 *
 * Model-free, real host, real browser. Workstation's pages are built once from a copy of the
 * package's source (a control's patch lands only in that copy, and is printed). A folder and a plugin,
 * packed and added through the real `add`, each hold one worker of every setting. Two folders are
 * served: as the fixture says, and with `ongoing` and `as-needed` swapped.
 *
 * Signals:
 *   a:sorted    each worker is only in the list its setting names, in both folders
 *   a:one-open  the open list, or a plugin's sidebar, hides the others
 *   a:moved     a hire lands in the list picked for it; Edit moves it, a folder's worker and a
 *               plugin's to the other list, and a reload keeps them there
 *   a:order     a plugin's tab goes above Direct Reports by drag and back by keyboard, each kept
 *               after a reload
 *   a:pinned    the lead is pinned on a fresh start, and can't be unpinned
 *
 * Controls:
 *   GOAL_CONTROL=by-delegates    sorted by who hands work on, as before: must FAIL a:sorted
 *   GOAL_CONTROL=order-not-kept  the rail's order is held in memory only: must FAIL a:order
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/sorts-teammates-by-their-setting/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of each list.
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { fixturePath, freePort, loadFixture, REPO_ROOT, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, pickList, serveWorkstationFolder, teammateEntry, workstationFolder, type PagePatch } from "../lab.mts";

type Setting = "ongoing" | "as-needed" | "none";
type Worker = { id: string; name: string; says?: Setting; delegates: boolean };
type Team = { folder: Worker[]; plugin: Worker[] };
const written = loadFixture<Team>(import.meta.url, "workers.json");
const LEAD = "Chief of Staff";
const HIRE = "wren";

const PATCHES: Record<string, PagePatch[]> = {
  "by-delegates": [
    {
      file: "src/components/App.tsx",
      from: "teammateLists(teammates, context?.plugins)",
      to: 'teammateLists(teammates.map((w) => ({ ...w, userSession: context?.delegates[w.id] === undefined ? ("as-needed" as const) : ("ongoing" as const) })), context?.plugins)',
      why: "a teammate is sorted by whether it hands work on",
    },
  ],
  "order-not-kept": [{ file: "src/lib/rail.ts", from: "      writeStored(key, JSON.stringify(after));\n", to: "", why: "the rail's order is held in memory only" }],
};

/** The same team with `ongoing` and `as-needed` swapped, and nothing else. */
const SWAP: Partial<Record<Setting, Setting>> = { ongoing: "as-needed", "as-needed": "ongoing" };
const swapped = (workers: Worker[]) => workers.map((w) => (w.says === undefined ? w : { ...w, says: SWAP[w.says] ?? w.says }));

/** Write each worker's folder under `workers`. */
function writeWorkers(workers: string, list: readonly Worker[]): void {
  for (const { id, name, says, delegates } of list) {
    mkdirSync(join(workers, id), { recursive: true });
    const lines = [`name: ${name}`, `description: Works at the dock as ${id}.`, ...(says === undefined ? [] : [`userSession: ${says}`]), ...(delegates ? ["delegates: all"] : [])];
    writeFileSync(join(workers, id, "WORKER.md"), `---\n${lines.join("\n")}\n---\n\nYou are ${name}.\n`);
  }
}

/** Where every name in the sidebar is drawn, `<list>` or `<list>/plugins`: both lists stay in the page, the closed one hidden. */
const placed = (page: Page): Promise<Record<string, string[]>> =>
  page.locator('nav[aria-label="Workers"] [data-worker]').evaluateAll((entries) =>
    entries.reduce<Record<string, string[]>>((at, entry) => {
      const list = entry.closest("[data-sessions-sidebar]") !== null ? "Sessions" : entry.closest("[data-default-sidebar]") !== null ? "Direct Reports" : "elsewhere";
      const name = entry.getAttribute("data-worker") ?? "";
      (at[name] ??= []).push(entry.closest("[data-plugin-teammates]") !== null ? `${list}/plugins` : list);
      return at;
    }, {}),
  );

/** What a person sees in the list panel: the names showing, and whether the plugin's sidebar is. */
const showing = async (page: Page) => ({
  names: await page.locator('nav[aria-label="Workers"] [data-worker]').evaluateAll((all) => all.filter((entry) => (entry as HTMLElement).offsetParent !== null).map((entry) => entry.getAttribute("data-worker") ?? "")),
  tides: await page.getByText("High water at 14:20").isVisible(),
});

const rail = (page: Page) => page.getByRole("navigation", { name: "Rail" });
const tabs = (page: Page) => rail(page).locator("[data-rail-sidebar]").evaluateAll((all) => all.map((tab) => tab.getAttribute("aria-label") ?? ""));

await goal("workstation-lab › it sorts teammates by their setting", { model: "n/a", issue: "FIX-3460" })
  .control("by-delegates", { mustFail: ["a:sorted"], alsoRed: ["a:one-open", "a:moved"] })
  .control("order-not-kept", { mustFail: ["a:order"] })
  .setup(async ({ scratch, control, say, defer }) => {
    const pages = buildWorkstationPages(scratch, PATCHES[control], say);
    const browser = await launchChromium();
    defer(() => browser.close());
    /** A folder and a plugin with `team`, served; its page, once every worker is drawn. */
    const serve = async (name: string, team: Team) => {
      const dir = join(scratch, name);
      const workdir = join(dir, "folder");
      const env = workstationFolder(workdir, join(dir, "home"), { WORKSTATION_USER: "u_goal" });
      writeWorkers(join(workdir, ".flow-state", "workforce", "org", "workers"), team.folder);
      const plugin = join(dir, "plugin");
      cpSync(fixturePath(import.meta.url, "plugin"), plugin, { recursive: true });
      writeWorkers(join(plugin, "workforce", "org", "workers"), team.plugin);
      const driver = (...args: string[]) => {
        const out = JSON.parse(execFileSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [repoPath("goals", "workstation-lab", "a-folder-worker-joins-the-team", "fixture", "driver.mts"), ...args], { env, encoding: "utf8", cwd: dir }).trim().split("\n").at(-1)!) as { ok: boolean; result?: unknown; error?: string };
        if (!out.ok) throw new Error(`setup: ${args[0]}: ${out.error}`);
        return out.result;
      };
      const { file } = driver("pack", plugin, join(dir, "packed")) as { file: string };
      driver("add", file, workdir, "user");
      const lab = await serveWorkstationFolder({ workdir, env, port: await freePort(), pages, log: join(dir, "server.log") });
      defer(() => stopProcessGroup(lab.child));
      if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 })).newPage();
      await page.goto(lab.origin);
      return page;
    };
    const settle = async (page: Page, team: Team) => {
      for (const w of [...team.folder, ...team.plugin]) if (w.says !== "none") await teammateEntry(page, w.name).first().waitFor({ state: "attached", timeout: 60_000 });
      await rail(page).getByRole("button", { name: "Tides" }).waitFor({ timeout: 30_000 });
      await page.waitForTimeout(1_000);
    };
    return { serve, settle, other: { folder: swapped(written.folder), plugin: swapped(written.plugin) } };
  })
  .leg("a", "each teammate is where its setting says, and moves when a person says so", async ({ serve, settle, other, check, equal, evidence, over }) => {
    /** Where `team`'s workers must be drawn: the lists their settings name, and a plugin's under From plugins. */
    const wanted = (team: Team) => {
      const at = (w: Worker) => (w.says === "ongoing" ? "Direct Reports" : "Sessions");
      return Object.fromEntries([...team.folder.map((w) => [w.name, w.says === "none" ? [] : [at(w)]]), ...team.plugin.map((w) => [w.name, w.says === "none" ? [] : [`${at(w)}/plugins`]])]) as Record<string, string[]>;
    };
    const read = async (page: Page, team: Team) => {
      const at = await placed(page);
      return Object.fromEntries([...team.folder, ...team.plugin].map((w) => [w.name, at[w.name] ?? []]));
    };

    const page = await serve("as-written", written);
    await settle(page, written);
    // a:pinned — before anything is touched.
    const pins = await rail(page).locator("[data-rail-pin]").evaluateAll((all) => all.map((pin) => pin.getAttribute("data-rail-pin") ?? ""));
    await page.locator('nav[aria-label="Rail"] [data-rail-pin]').first().click();
    await page.getByLabel(`Message ${LEAD}`).waitFor({ timeout: 10_000 });
    const unpin = await page.getByRole("button", { name: /(to|from) the rail/ }).count();
    if (equal("pinned", [pins, unpin], [[LEAD], 0], "the pins on a fresh start, and the pin buttons on the lead's header")) evidence(`pinned: ${LEAD}, with no Unpin`);

    // a:sorted
    const swappedPage = await serve("swapped", other);
    await settle(swappedPage, other);
    const first = await read(page, written);
    const second = await read(swappedPage, other);
    over("teammates drawn", Object.values(first).flat());
    if (equal("sorted", [first, second], [wanted(written), wanted(other)], "where each worker is drawn, as written and with the settings swapped")) evidence(`sorted: ${JSON.stringify(first)}; swapped: ${JSON.stringify(second)}`);
    await swappedPage.context().close();

    // a:one-open — each list alone, and a plugin's sidebar in place of both.
    const names = (list: string, all: Record<string, string[]>) => Object.entries(all).filter(([, at]) => at.some((where) => where.startsWith(list))).map(([name]) => name).sort();
    const opened: Record<string, Awaited<ReturnType<typeof showing>>> = {};
    for (const list of ["Direct Reports", "Sessions", "Tides"]) {
      await pickList(page, list);
      const now = await showing(page);
      opened[list] = { names: now.names.filter((name) => name in first).sort(), tides: now.tides };
      if (process.env.GOAL_SHOTS !== undefined) await page.screenshot({ path: join(process.env.GOAL_SHOTS, `${list.toLowerCase().replace(" ", "-")}.png`) });
    }
    const target = wanted(written);
    const experts = await page.getByText("Experts", { exact: true }).count();
    if (
      equal("one-open", [opened, experts], [{ "Direct Reports": { names: names("Direct Reports", target), tides: false }, Sessions: { names: names("Sessions", target), tides: false }, Tides: { names: [], tides: true } }, 0], "the teammates showing with each list open, and the Experts headings")
    ) evidence("one-open: Direct Reports, Sessions and Tides each show alone");

    // a:moved — a hire into Direct Reports, then Edit on it, a folder's worker and the plugin's.
    const at = async (...who: string[]) => {
      const all = await placed(page);
      return who.map((name) => all[name] ?? []);
    };
    await pickList(page, "Direct Reports");
    await page.getByRole("button", { name: "Hire a teammate" }).click();
    const form = page.getByRole("form", { name: "Hire a teammate" });
    await form.getByLabel("Teammate name").fill(HIRE);
    await form.getByLabel("Teammate role").fill("Counts the boats");
    const starts = await form.getByLabel("List for the new teammate").inputValue();
    await form.getByLabel("List for the new teammate").selectOption({ label: "Direct Reports" });
    await form.getByRole("button", { name: "Hire", exact: true }).click();
    await teammateEntry(page, HIRE).waitFor({ state: "attached", timeout: 30_000 });
    const hired = await at(HIRE);
    const edit = async (name: string, to: string) => {
      await pickList(page, (await at(name))[0]?.[0]?.split("/")[0] ?? "Sessions");
      await teammateEntry(page, name).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Edit" }).click();
      const editing = page.getByRole("form", { name: `Edit ${name}` });
      await editing.getByLabel(`List for ${name}`).selectOption({ label: to });
      // Off when the form already says that list: nothing to save.
      const save = editing.getByRole("button", { name: "Save" });
      if (await save.isEnabled()) await save.click();
      else await page.keyboard.press("Escape");
      await editing.waitFor({ state: "detached", timeout: 30_000 });
    };
    const [own, plugins] = [written.folder, written.plugin].map((list) => list.find((w) => w.says === "as-needed")!.name) as [string, string];
    await edit(HIRE, "Sessions");
    await edit(own, "Direct Reports");
    await edit(plugins, "Direct Reports");
    const moved = [["Sessions"], ["Direct Reports"], ["Direct Reports/plugins"]];
    await page.waitForTimeout(1_000);
    const now = await at(HIRE, own, plugins);
    await page.reload();
    await settle(page, written);
    const kept = await at(HIRE, own, plugins);
    if (equal("moved", [starts, hired, now, kept], ["as-needed", [["Direct Reports"]], moved, moved], `the form's first choice, ${HIRE} once hired, then ${HIRE}, ${own} and ${plugins} once edited, and after a reload`)) evidence(`moved: ${HIRE} hired into Direct Reports; Edit moved ${HIRE} to Sessions, ${own} and ${plugins} to Direct Reports, ${plugins} still under From plugins; kept after a reload`);

    // a:order — above Direct Reports by drag, back by keyboard, each read again after a reload.
    const start = await tabs(page);
    await rail(page).getByRole("button", { name: "Tides" }).dragTo(rail(page).getByRole("button", { name: "Direct Reports" }));
    const dragged = await tabs(page);
    await page.reload();
    await settle(page, written);
    const afterDrag = await tabs(page);
    const tides = rail(page).getByRole("button", { name: "Tides" });
    await tides.focus();
    await page.keyboard.press("Alt+Shift+ArrowDown");
    await page.waitForTimeout(200);
    await page.keyboard.press("Alt+Shift+ArrowDown");
    const typed = await tabs(page);
    await page.reload();
    await settle(page, written);
    const last = ["Direct Reports", "Sessions", "Tides"];
    const top = ["Tides", "Direct Reports", "Sessions"];
    if (equal("order", [start, dragged, afterDrag, typed, await tabs(page)], [last, top, top, last, last], "the rail's tabs at first, dragged, reloaded, moved back from the keyboard, and reloaded")) evidence("order: Tides dragged above Direct Reports and moved back from the keyboard, each kept after a reload");
    check("order", (await rail(page).locator("[data-rail-pin]").first().getAttribute("data-rail-pin")) === LEAD, "moving a tab moved the lead's pin");
  })
  .run();
