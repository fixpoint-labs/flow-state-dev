/**
 * Goal check for FIX-3523: when someone else's merge leaves a task's pull request in conflict, the
 * task's sheet says so ahead of everything else, and the task fixes it, with nothing pressed. Legs,
 * signal and the control are in goal.md.
 *
 * Workstation's own host (`goals/lib/pull-requests`) over pages built here, in a real Chromium, with
 * a scripted coder and a scripted GitHub it hears by its own poll, each minute and not each five.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/a-pull-request-in-conflict-gets-fixed/run.mts
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { goal, type LegContext } from "../../lib/goal.mts";
import { loadFixture, sleep, type ModulePatch } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { pullRequestHost, QUIET_MS, STEP_MS, word, type PullRequestFixture } from "../../lib/pull-requests/workstation.mts";
import { buildWorkstationPages } from "../lab.mts";

const fixture = loadFixture<PullRequestFixture>(import.meta.url);

/** `unheard`: the poll reads the conflict and tells nobody, as before this change. */
const UNHEARD: ModulePatch[] = [{ module: "packages/github/src/poll.ts", from: "if \\(seen > 0 && after\\(seen\\)", to: "if (false && after(seen)" }];

const badges = (page: Page): Promise<string[]> => page.evaluate(() => [...document.querySelectorAll('[role="dialog"] [data-place-pull-request]')].map((badge) => badge.textContent ?? ""));

async function setup(ctx: LegContext) {
  const { scratch, control, say, defer, until } = ctx;
  const pages = buildWorkstationPages(scratch, [], say);
  const host = await pullRequestHost(ctx, fixture, { pages, patches: control === "unheard" ? UNHEARD : [] });
  const browser = await launchChromium();
  defer(() => browser.close().catch(() => undefined));
  const shots = join(scratch, "shots");
  mkdirSync(shots, { recursive: true });
  return {
    ...host,
    open: async (task: string): Promise<Page> => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await context.addInitScript("window.__name = (fn) => fn");
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await page.goto(`${host.origin}/?worker=${encodeURIComponent(fixture.filer)}&session=${encodeURIComponent(host.main)}&task=${encodeURIComponent(task)}`);
      await page.locator('[role="dialog"]').first().waitFor();
      return page;
    },
    reads: (page: Page, says: string, ms = STEP_MS) => until(() => badges(page), (now) => now.includes(says), { ms, every: 500 }),
    shoot: (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) }),
    shared: { n: 0, task: "", word: "", head: "", page: undefined as Page | undefined },
  };
}
type Leg = LegContext & Awaited<ReturnType<typeof setup>>;

await goal("workstation-lab › a pull request in conflict gets fixed", { model: "n/a (scripted)", issue: "FIX-3523" })
  .control("unheard", { mustFail: ["a:badge", "b:fixed"], alsoRed: ["a:panel", "b:badge", "b:once"], legs: ["a", "b"] })
  .setup(setup)
  .leg("a", "someone's merge puts it in conflict, and the badge says so over the changes a reviewer asked for, with nothing pressed", async (ctx: Leg) => {
    const { gh, opens, pullOf, task, open, reads, shoot, shared, control, until, check, equal, evidence } = ctx;
    const filed = await opens();
    const n = (shared.n = await pullOf(filed));
    [shared.task, shared.word] = [filed.task, filed.word];
    const page = (shared.page = await open(filed.task));
    // A reviewer the app doesn't trust: the badge says it, and no run hears it.
    gh.review(n, `reviewer-${word()}`, "CHANGES_REQUESTED");
    await reads(page, `PR #${n} · Changes requested`);
    const waits = await until(() => task(filed.task), (entry) => entry.pullRequests?.includes(n) === true, { ms: 60_000, every: 1_000 });
    if (!check("waits", waits?.pullRequests?.includes(n) === true, `the task reads ${waits?.status}, waiting on ${JSON.stringify(waits?.pullRequests)}`)) return;
    shared.head = gh.pull(n).head;
    gh.pushToMain({ [`goal-work/${filed.word}.txt`]: `someone else's ${word()}\n` });
    const says = `PR #${n} · Merge conflicts`;
    const now = await reads(page, says, control === "" ? STEP_MS : QUIET_MS);
    equal("badge", now, [says], "the badge once main moved, with nothing pressed");
    await page.locator("button[data-place-pull-request]").first().click();
    const merging = await until(() => page.locator("[data-pull-request-panel] dl").innerText({ timeout: 2_000 }).catch(() => ""), (text) => text.includes("Merging"), { ms: 10_000 });
    check("panel", /Merging\s+Conflicts with its base branch/.test(merging ?? ""), `the panel says ${JSON.stringify(merging)}`);
    await shoot(page, "a-conflicts");
    evidence(`${now?.join(", ")}; panel: ${JSON.stringify(merging)}`);
  })
  .leg("b", "the task resolves it and pushes, once, and waits on its pull request again", async (ctx: Leg) => {
    const { gh, task, resolved, reads, shoot, shared, control, until, check, equal, evidence } = ctx;
    const moved = await until(() => gh.pull(shared.n).head, (head) => head !== shared.head, { ms: control === "" ? STEP_MS : QUIET_MS, every: 1_000 });
    const open = (await fetch(`${gh.api}/repos/${gh.repo}/pulls/${shared.n}`, { headers: { authorization: `Bearer ${gh.operatorToken}` } }).then((r) => r.json())) as { mergeable: boolean | null };
    check("fixed", moved !== shared.head && open.mergeable === true, `the head went ${shared.head} to ${moved}, mergeable ${open.mergeable}`);
    const says = `PR #${shared.n} · Changes requested`;
    equal("badge", await reads(shared.page!, says, control === "" ? STEP_MS : 5_000), [says], "the badge once it was resolved");
    const again = await until(() => task(shared.task), (entry) => entry.pullRequests?.includes(shared.n) === true, { ms: 60_000, every: 1_000 });
    check("waits-again", again?.pullRequests?.includes(shared.n) === true, `the task reads ${again?.status}, waiting on ${JSON.stringify(again?.pullRequests)}`);
    await sleep(QUIET_MS);
    equal("once", resolved(), 1, "how many runs resolved it, two polls later");
    await shoot(shared.page!, "b-fixed");
    evidence(`${shared.head.slice(0, 9)} to ${moved?.slice(0, 9)}; mergeable ${open.mergeable}; ${resolved()} run`);
  })
  .leg("c", "once the task is cancelled, the badge still says it conflicts and nothing is pushed", async (ctx: Leg) => {
    const { gh, task, cancel, resolved, reads, shared, until, check, equal, evidence } = ctx;
    await cancel(shared.task);
    const status = (await until(() => task(shared.task), (entry) => entry.status === "cancelled", { ms: 60_000, every: 1_000 }))?.status;
    check("cancelled", status === "cancelled", `the task reads ${status}`);
    await sleep(QUIET_MS);
    const head = gh.pull(shared.n).head;
    gh.pushToMain({ [`goal-work/${shared.word}.txt`]: `someone else's ${word()}\n` });
    const says = `PR #${shared.n} · Merge conflicts`;
    equal("badge", await reads(shared.page!, says), [says], "the cancelled task's badge");
    await sleep(QUIET_MS);
    equal("left-alone", [gh.pull(shared.n).head, resolved()], [head, 1], "its head, and the runs that resolved a conflict");
    evidence(`cancelled, ${says}, head still ${head.slice(0, 9)}`);
  })
  .run();
