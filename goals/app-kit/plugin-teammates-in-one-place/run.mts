/**
 * Goal: the teammates a plugin adds are together in the sidebar, under the plugin's name, and fold
 * away. See goal.md.
 *
 * Model-free, real host, real browser. Workstation's pages are built once from a copy of the package's
 * source (a control's patch lands only in that copy, and is printed). The fixture plugin,
 * `field-crew`, has two teammates; it is packed and added to the user scope through the real `add`.
 * The user has one teammate of their own, in the same scope.
 *
 * Signals:
 *   a:grouped  both of the plugin's teammates are under its name, and the user's own isn't
 *   a:folded   folded, neither shows, still after a reload, and the rest of the sidebar is as it was
 *
 * Controls:
 *   GOAL_CONTROL=mixed  the sidebar doesn't know where a teammate came from: must FAIL a:grouped and a:folded
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/plugin-teammates-in-one-place/run.mts
 * GOAL_SHOTS=<folder> also saves a picture of the sidebar.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixturePath, freePort, REPO_ROOT, repoPath, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, pickList, serveWorkstationFolder, workstationFolder, type PagePatch } from "../../workstation-lab/lab.mts";

const MIXED: PagePatch[] = [{ file: "src/components/App.tsx", from: "teammateLists(teammates, context?.plugins)", to: "teammateLists(teammates)", why: "the sidebar doesn't know where a teammate came from" }];
/** The pack-and-add driver another plugin goal already proves. */
const DRIVER = repoPath("goals", "workstation-lab", "a-folder-worker-joins-the-team", "fixture", "driver.mts");

await goal("app-kit › a plugin's teammates are in one place", { model: "n/a", issue: "FIX-3414" })
  .control("mixed", { mustFail: ["a:grouped", "a:folded"] })
  .setup(async ({ scratch, control, say, defer }) => {
    const pages = buildWorkstationPages(scratch, control === "mixed" ? MIXED : [], say);
    const workdir = join(scratch, "folder");
    const own = join(scratch, "home", ".flow-state", "workforce", "org", "workers", "gardener");
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "WORKER.md"), "---\nname: Gardener\ndescription: Keeps the garden.\n---\n\nKeep the garden.\n");
    const env = workstationFolder(workdir, join(scratch, "home"), { WORKSTATION_USER: "u_goal" });
    const driver = (...args: string[]) => {
      const out = JSON.parse(execFileSync(join(REPO_ROOT, "node_modules/.bin/tsx"), [DRIVER, ...args], { env, encoding: "utf8", cwd: scratch }).trim().split("\n").at(-1)!) as { ok: boolean; result?: unknown; error?: string };
      if (!out.ok) throw new Error(`setup: ${args[0]}: ${out.error}`);
      return out.result;
    };
    const { file } = driver("pack", fixturePath(import.meta.url, "plugin"), join(scratch, "packed")) as { file: string };
    driver("add", file, workdir, "user");
    const lab = await serveWorkstationFolder({ workdir, env, port: await freePort(), pages, log: join(scratch, "server.log") });
    defer(() => stopProcessGroup(lab.child));
    if (lab.exited !== undefined) throw new Error(`setup: Workstation exited (${lab.exited}); log tail:\n${lab.log().slice(-2000)}`);
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(lab.origin);
    return { page };
  })
  .leg("a", "the plugin's teammates are under its name, and fold away together", async ({ page, equal, evidence }) => {
    /** The names showing in the sidebar, by section. */
    const shown = () =>
      page.locator('nav[aria-label="Workers"] [data-sidebar-section]').evaluateAll((sections) =>
        Object.fromEntries(sections.map((section) => [section.getAttribute("data-sidebar-section"), [...section.querySelectorAll<HTMLElement>("[data-worker]")].filter((row) => row.offsetParent !== null).map((row) => row.dataset.worker)])),
      ) as Promise<Record<string, string[]>>;
    await page.locator('nav[aria-label="Workers"] button[data-worker="Surveyor"]').waitFor({ state: "attached", timeout: 60_000 });
    await pickList(page, "Sessions");
    await page.waitForTimeout(1_000);
    const before = await shown();
    if (process.env.GOAL_SHOTS !== undefined) await page.screenshot({ path: join(process.env.GOAL_SHOTS, "plugin-teammates.png") });
    const heading = await page.locator("[data-sessions-sidebar] [data-plugin-teammates] h3").allTextContents();
    const elsewhere = Object.entries(before).filter(([key]) => key !== "sessions/plugins").flatMap(([, names]) => names);
    if (equal("grouped", [before["sessions/plugins"], heading, elsewhere.includes("Gardener"), elsewhere.includes("Surveyor") || elsewhere.includes("Mapper")], [["Mapper", "Surveyor"], ["Field Crew"], true, false], "the teammates under From plugins, its headings, whether the user's own is elsewhere, and whether the plugin's are")) evidence("grouped: Mapper and Surveyor under Field Crew, Gardener outside it");

    await page.getByRole("button", { name: "From plugins" }).click({ timeout: 3_000 }).catch(() => undefined);
    await page.reload();
    await page.locator('nav[aria-label="Workers"] button[data-worker="Gardener"]').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1_000);
    if (equal("folded", await shown(), { ...before, "sessions/plugins": [] }, "the names showing once the section is folded and the page reloaded")) evidence("folded: the plugin's two hidden after a reload, everyone else in place");
  })
  .run();
