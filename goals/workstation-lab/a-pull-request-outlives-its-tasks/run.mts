/**
 * Goal check for FIX-3484: from any task that worked on a pull request, its sheet says how that pull
 * request stands on GitHub, also after the task is cancelled. Legs, signal and the controls are in
 * goal.md.
 *
 * Workstation's own host (`goals/lib/pull-requests`) over pages built here, in a real Chromium, with
 * a scripted coder and a scripted GitHub it hears by its own poll, each minute and not each five.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/a-pull-request-outlives-its-tasks/run.mts
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { goal, type LegContext } from "../../lib/goal.mts";
import { loadFixture, sleep } from "../../lib/index.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { pullRequestHost, QUIET_MS, STEP_MS, word, type PullRequestFixture } from "../../lib/pull-requests/workstation.mts";
import { buildWorkstationPages, type PagePatch } from "../lab.mts";

const fixture = loadFixture<PullRequestFixture>(import.meta.url);
/** Main as it was before this change to the screen, for the control. */
const BEFORE = "9dbca5542";

/** `runs-own-copy`: the badge says the state each task's own run last saw, as the *Pull Requests* tab does. */
const RUNS_OWN_COPY: PagePatch[] = [
  {
    file: "src/lib/pull-requests.ts",
    from: "found.push({ number, url });\n  }\n  return found;",
    to: "found.push({ number, url, seen: teammatePullRequests([task]).find((pr) => pr.url === url)?.state } as never);\n  }\n  return found;",
    why: "each pull request carries the state its task's run last saw",
  },
  {
    file: "src/components/TaskPullRequest.tsx",
    from: "pullRequestStanding(record.facts);",
    to: 'pullRequestStanding({ state: (pr as never as { seen?: "open" }).seen ?? "open", checks: null, conflicts: null, reviews: { said: "none", by: [] } });',
    why: "the badge says that state, not the shared record's",
  },
];

interface Panel {
  title: string;
  href: string | null;
  /** Each fact, by its name: what it says, a line each. */
  facts: Record<string, string[]>;
  /** How old the facts are, and why the last read failed. */
  read: string;
}
/** What the page says of the task's pull requests: its badges, and the open panel. */
const drawn = (page: Page): Promise<{ badges: string[]; panel: Panel | null }> =>
  page.evaluate(() => {
    const panel = document.querySelector("[data-pull-request-panel]");
    const lines = (fact: Element) => {
      const list = [...fact.querySelectorAll("li")].map((li) => li.textContent ?? "");
      return list.length > 0 ? list : [fact.querySelector("dd")?.textContent ?? ""];
    };
    return {
      badges: [...document.querySelectorAll('[role="dialog"] [data-place-pull-request]')].map((badge) => badge.textContent ?? ""),
      panel:
        panel === null
          ? null
          : {
              title: panel.querySelector("[data-pull-request-title]")?.textContent ?? "",
              href: panel.querySelector("[data-pull-request-title]")?.getAttribute("href") ?? null,
              facts: Object.fromEntries([...panel.querySelectorAll("dl > div")].map((fact) => [fact.querySelector("dt")?.textContent ?? "", lines(fact)])),
              read: [...panel.querySelectorAll("[data-pull-request-read] p")].map((line) => line.textContent).join(" | "),
            },
    };
  });

interface OnBoard {
  task: string;
  conversation: string;
}

async function setup(ctx: LegContext) {
  const { scratch, control, say, defer, until } = ctx;
  const pages = buildWorkstationPages(scratch, control === "runs-own-copy" ? RUNS_OWN_COPY : [], say, control === "old-screen" ? BEFORE : undefined);
  const host = await pullRequestHost(ctx, fixture, { pages });
  const browser = await launchChromium();
  defer(() => browser.close().catch(() => undefined));
  const shots = join(scratch, "shots");
  mkdirSync(shots, { recursive: true });
  return {
    ...host,
    /** A page of a browser profile of its own, on the task's sheet. */
    open: async ({ task, conversation }: OnBoard, viewport = { width: 1440, height: 1000 }): Promise<Page> => {
      const context = await browser.newContext({ viewport });
      // tsx compiles this file with esbuild's keepNames, which wraps the functions `evaluate` ships in `__name(…)`.
      await context.addInitScript("window.__name = (fn) => fn");
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await page.goto(`${host.origin}/?worker=${encodeURIComponent(fixture.filer)}&session=${encodeURIComponent(conversation)}&task=${encodeURIComponent(task)}`);
      await page.locator('[role="dialog"]').first().waitFor();
      return page;
    },
    /** What the page says once a badge reads `says`, or what it says when time is up. */
    reads: (page: Page, says: string, ms = STEP_MS) => until(() => drawn(page), (now) => now.badges.includes(says), { ms, every: 500 }),
    /** Press the page's one badge open and read its panel once `ready`. */
    press: async (page: Page, ready: (panel: Panel) => boolean = () => true): Promise<Panel | null> => {
      await page.locator("button[data-place-pull-request]").first().click({ timeout: 5_000 }).catch(() => undefined);
      return (await until(() => drawn(page), (now) => now.panel !== null && ready(now.panel), { ms: 20_000 }))?.panel ?? null;
    },
    /** A picture of the sheet, kept with the run. */
    shoot: (page: Page, name: string) => page.screenshot({ path: join(shots, `${name}.png`) }),
    /** What the legs leave each other. */
    shared: { n: 0, title: "", tasks: [] as OnBoard[], pages: [] as Page[], reviewer: `reviewer-${word()}`, other: { n: 0, page: undefined as Page | undefined } },
  };
}
type Leg = LegContext & Awaited<ReturnType<typeof setup>>;

await goal("workstation-lab › a pull request outlives its tasks", { model: "n/a (scripted)", issue: "FIX-3484" })
  // The old sheet has no badge that says a state, and no panel, so what a and b read goes red with it.
  .control("old-screen", { mustFail: ["c:badge-still-there"], alsoRed: ["a:badge", "a:panel", "a:reviewer", "b:badge", "b:panel", "c:moved"], legs: ["a", "b", "c"] })
  .control("runs-own-copy", { mustFail: ["c:moved"], alsoRed: ["a:badge", "b:badge"], legs: ["a", "b", "c"] })
  .setup(setup)
  .leg("a", "a failing check shows on the badge with nothing pressed, and its panel names the reviewer who asked for changes", async (ctx: Leg) => {
    const { gh, checks, opens, pullOf, main, open, reads, press, shoot, shared, check, equal, evidence } = ctx;
    const filed = await opens();
    const n = (shared.n = await pullOf(filed));
    shared.title = gh.pull(n).title;
    shared.tasks.push({ task: filed.task, conversation: main });
    const page = await open(shared.tasks[0]!);
    shared.pages.push(page);
    gh.check(gh.pull(n).head, checks[0], "failure");
    gh.check(gh.pull(n).head, checks[1], "success");
    gh.review(n, shared.reviewer, "CHANGES_REQUESTED");
    const says = `PR #${n} · Checks failing`;
    const now = await reads(page, says);
    equal("badge", now?.badges, [says], "the badge, with nothing pressed");
    const panel = await press(page);
    check("panel", panel?.title.includes(shared.title) === true && panel.href === `https://github.com/${gh.repo}/pull/${n}` && panel.facts.State?.[0] === "Open" && panel.facts["GitHub checks"]?.[0] === "Failing", `the panel reads ${JSON.stringify(panel)}`);
    equal("reviewer", panel?.facts.Reviews, [`${shared.reviewer} asked for changes`], "the panel's reviews");
    await shoot(page, "a-panel");
    evidence(`${now?.badges.join(", ")}; panel: ${JSON.stringify(panel)}`);
  })
  .leg("b", "a second task, in another conversation, says the same", async (ctx: Leg) => {
    const { gh, file, task, converse, open, reads, press, shared, until, check, equal, evidence } = ctx;
    const conversation = await converse();
    const second = await file("again", gh.pull(shared.n).branch, conversation);
    shared.tasks.push({ task: second.task, conversation });
    const ran = await until(() => task(second.task, conversation), (entry) => (entry.recordedPullRequests ?? []).length > 0, { ms: STEP_MS, every: 1_000 });
    const first = await task(shared.tasks[0]!.task);
    if (!check("two-sessions", ran?.run?.sessionId !== undefined && ran.run.sessionId !== first.run?.sessionId, `the tasks ran in ${first.run?.sessionId} and ${ran?.run?.sessionId}`)) return;
    const page = await open(shared.tasks[1]!);
    shared.pages.push(page);
    const now = await reads(page, `PR #${shared.n} · Checks failing`, 30_000);
    equal("badge", now?.badges, [`PR #${shared.n} · Checks failing`], "the second task's badge");
    const panel = await press(page);
    equal("panel", panel?.facts, { State: ["Open"], "GitHub checks": ["Failing"], Reviews: [`${shared.reviewer} asked for changes`] }, "the second task's panel");
    evidence(`${conversation}: ${now?.badges.join(", ")}`);
  })
  .leg("c", "with both tasks cancelled, both badges are still there and move with nothing pressed", async (ctx: Leg) => {
    const { gh, checks, cancel, task, shared, open, reads, shoot, control, until, check, equal, evidence } = ctx;
    for (const { task: id, conversation } of shared.tasks) await cancel(id, conversation);
    const statuses = await until(() => Promise.all(shared.tasks.map(async (on) => (await task(on.task, on.conversation)).status)), (all) => all.every((status) => status === "cancelled"), { ms: 60_000, every: 1_000 });
    check("cancelled", statuses?.length === 2 && statuses.every((status) => status === "cancelled"), `the tasks read ${statuses?.join(", ")}`);
    // Fresh pages, so nothing on them was ever pressed.
    for (const page of shared.pages) await page.context().close();
    shared.pages = [await open(shared.tasks[0]!), await open(shared.tasks[1]!)];
    // A badge is the bare number until its record has loaded.
    const before = await Promise.all(shared.pages.map((page) => until(() => drawn(page), (now) => now.badges.some((badge) => badge.includes(" · ")), { ms: 30_000 })));
    equal("badge-still-there", before.map((now) => now?.badges.map((badge) => badge.startsWith(`PR #${shared.n} · `))), [[true], [true]], `each cancelled task's badges (${JSON.stringify(before.map((now) => now?.badges))})`);
    // A poll already under way can still bring what the tasks' own follows were owed.
    await sleep(QUIET_MS);
    gh.check(gh.pull(shared.n).head, checks[0], "success");
    const says = `PR #${shared.n} · Changes requested`;
    const after = await Promise.all(shared.pages.map((page) => reads(page, says, control === "" ? STEP_MS : QUIET_MS)));
    equal("moved", after.map((now) => now?.badges), [[says], [says]], "both badges once the check passed, with nothing pressed");
    await shoot(shared.pages[0]!, "c-cancelled");
    evidence(`both cancelled: ${JSON.stringify(before.map((now) => now?.badges))}, then ${JSON.stringify(after.map((now) => now?.badges))}`);
  })
  .leg("d", "a merge shows on both; another shows Closed, then Open once it's reopened and its panel opened", async (ctx: Leg) => {
    const { gh, opens, pullOf, main, open, reads, press, shared, until, equal, evidence } = ctx;
    gh.merge(shared.n);
    const merged = `PR #${shared.n} · Merged`;
    equal("merged", (await Promise.all(shared.pages.map((page) => reads(page, merged)))).map((now) => now?.badges), [[merged], [merged]], "both badges after the merge");
    const filed = await opens();
    const n = (shared.other.n = await pullOf(filed));
    const page = (shared.other.page = await open({ task: filed.task, conversation: main }));
    await reads(page, `PR #${n} · Open`);
    gh.closeUnmerged(n);
    equal("closed", (await reads(page, `PR #${n} · Closed`))?.badges, [`PR #${n} · Closed`], "the other one's badge after GitHub closed it");
    gh.reopen(n);
    const panel = await press(page, (now) => now.facts.State?.[0] === "Open");
    equal("reopened", [panel?.facts.State, (await until(() => drawn(page), (now) => now.badges.includes(`PR #${n} · Open`), { ms: 20_000 }))?.badges], [["Open"], [`PR #${n} · Open`]], "its panel and badge once it was reopened and the panel opened");
    evidence(`#${shared.n} Merged on both; #${n} Closed, then ${panel?.facts.State?.[0]}`);
  })
  .leg("e", "a read GitHub refuses keeps the last facts, with their age and the reason", async (ctx: Leg) => {
    const { gh, shared, shoot, until, equal, check, evidence } = ctx;
    const page = shared.other.page!;
    const before = (await until(() => drawn(page), (now) => now.panel?.read.startsWith("Read from GitHub") === true, { ms: 20_000 }))?.panel;
    gh.hide(shared.other.n);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    const after = (await until(() => drawn(page), (now) => now.panel?.read.includes("This is from") === true, { ms: 30_000 }))?.panel;
    equal("kept", [after?.title, after?.facts], [before?.title, before?.facts], "the panel's facts after GitHub refused the read");
    check("says-why", /^This GitHub account can't see that pull request\. \| This is from (just now|\d+ min ago)$/.test(after?.read ?? ""), `the panel says ${JSON.stringify(after?.read)}`);
    await shoot(page, "e-refused");
    evidence(`${JSON.stringify(after?.facts)}: ${after?.read}`);
  })
  .leg("f", "a cancelled task that's tried again keeps its badge", async (ctx: Leg) => {
    const { retry, task, shared, open, reads, shoot, until, check, equal, evidence } = ctx;
    const { task: id, conversation } = shared.tasks[0]!;
    const was = (await task(id)).run?.requestId as string | undefined;
    await retry(id, conversation);
    const again = await until(() => task(id), (entry) => entry.run?.requestId !== undefined && entry.run.requestId !== was && !["queued", "running"].includes(entry.status), { ms: STEP_MS, every: 1_000 });
    if (!check("ran-again", again?.run?.requestId !== undefined && again.run.requestId !== was, `the task reads ${again?.status} with run ${JSON.stringify(again?.run)}`)) return;
    const page = await open(shared.tasks[0]!, { width: 390, height: 844 });
    const says = `PR #${shared.n} · Merged`;
    const now = await reads(page, says, 30_000);
    equal("badge", now?.badges, [says], "its badge after another run");
    await page.locator("button[data-place-pull-request]").first().click({ timeout: 5_000 }).catch(() => undefined);
    await sleep(2_000);
    await shoot(page, "f-phone");
    evidence(`${again.status} after another run: ${now?.badges.join(", ")}`);
  })
  .run();
