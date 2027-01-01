/**
 * Goal check: one screen for every finished coding task, whatever place its work went to. It shows
 * what was asked, where the work is, and that run's own words, checks, screenshot and files, with
 * one button, and the button does what it says. What this run proves is `goal.md` beside it.
 *
 * Model-free: Workstation's own host served by `fsdev dev` over pages built here, one scripted coder
 * (`fixtures/lab.config.mts`), the GitHub stand-in (`goals/lib/github-stub`), and a real Chromium.
 *
 * Run:      pnpm tsx goals/workstation-lab/one-task-screen/run.mts
 * Controls: GOAL_CONTROL=old-screen  the pages' source as it was before this screen: must FAIL a:pull-request-result
 *           GOAL_CONTROL=no-fence    a plugin's section that throws, drawn outside its error fence: must FAIL f:button
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import { createClient } from "@flow-state-dev/client";
import { taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { fixturePath, freePort, intentFreeEnv, loadFixture, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { githubStub, stubPullRequestUrl } from "../../lib/github-stub.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { buildWorkstationPages, type PagePatch } from "../lab.mts";

interface Brief {
  goal: string;
  files: [string, string];
}
const fixture = loadFixture<{ filer: { id: string; name: string }; coder: string; you: string; tasks: [Brief, Brief]; changes: string; again: string }>(import.meta.url);
const USER = "u_goal";
const BOARD = "tasks";
/** Main as it was before this screen, for the control. */
const BEFORE = "98a65faeb";
const EXISTING = 11;
const MOVED = 13;

/** `no-fence`: the plugin's component runs in Workstation's own render, where its throw is Workstation's. */
const NO_FENCE: PagePatch[] = [
  {
    file: "src/components/ResultSections.tsx",
    from: "<UiFill fill={fill}",
    to: '{fill.key === "broken" ? (() => { throw new Error("the broken plugin\'s section stopped"); })() : null}\n      <UiFill fill={fill}',
    why: "the broken section throws outside its fence",
  },
];

/** The project's screenshot command: one picture, whose colour is how many files the checkout holds. */
const SHOOT = `import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
const files = readdirSync(".", { recursive: true }).filter((name) => !name.startsWith(".")).length;
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};
const head = Buffer.alloc(13);
head.writeUInt32BE(40, 0);
head.writeUInt32BE(30, 4);
head.set([8, 2, 0, 0, 0], 8);
const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(40 * 3, (files * 40) % 256)]);
writeFileSync(join(process.env.FSD_SCREENSHOTS_DIR, "ledger.png"), Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(30).fill(line)))), chunk("IEND", Buffer.alloc(0))]));
`;

/**
 * How far any box around the sheet has been scrolled, in pixels. Workstation fills the window and only the lists
 * and feeds in it scroll, so anything but 0 is the whole app pushed up out of the window.
 */
const appMoved = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const open = document.querySelector('[role="dialog"]');
    if (open === null) throw new Error("no sheet is drawn, so how far the app moved can't be read");
    let moved = 0;
    for (let el: Element | null = open; el !== null; el = el.parentElement) moved = Math.max(moved, el.scrollTop);
    return moved;
  });

/** The task's sheet as it is drawn. */
const sheet = (page: Page) => page.locator('[role="dialog"]').first();
interface Drawn {
  goal: string;
  place: string;
  /** Why the place refused the work. */
  refusal: string | null;
  /** The result's words, none of them from the steps under it. */
  result: string;
  /** The checks Workstation ran itself. */
  checks: string[];
  /** The width of each after-picture that loaded. */
  pictures: number[];
  buttons: { says: string; href: string | null }[];
  other: string | null;
  status: string;
}
const drawn = (page: Page): Promise<Drawn | null> =>
  page.evaluate(() => {
    const root = document.querySelector('[role="dialog"]');
    if (root === null) return null;
    const text = (selector: string) => root.querySelector(selector)?.textContent ?? "";
    const result = root.querySelector('[aria-label="Result"]');
    return {
      goal: text("[data-task-goal]"),
      place: text("[data-task-place]"),
      refusal: root.querySelector("[data-place-refusal]")?.textContent ?? null,
      result: result?.textContent ?? "",
      checks: [...(result?.querySelectorAll("[data-check][data-recorded]") ?? [])].map((line) => line.getAttribute("data-check") ?? ""),
      pictures: [...(result?.querySelectorAll<HTMLImageElement>('[data-screenshot-side="after"] img') ?? [])].filter((img) => img.complete).map((img) => img.naturalWidth),
      buttons: [...root.querySelectorAll("[data-task-button]")].map((button) => ({ says: button.textContent ?? "", href: button.getAttribute("href") })),
      other: root.querySelector("[data-task-other]")?.textContent ?? null,
      status: text("[data-overlay-status]"),
    };
  });

await goal("workstation-lab › one task screen", { model: "n/a (scripted)", issue: "FIX-3461" })
  // The old screen has none of the marks this reads, so everything but the setup's own reads goes red with it.
  .control("old-screen", { mustFail: ["a:pull-request-result"], alsoRed: ["a:goal", "a:place", "a:result", "a:files", "a:one-button"], legs: ["a"] })
  .control("no-fence", { mustFail: ["f:button"], alsoRed: ["f:beside"], legs: ["f"] })
  .setup(async ({ scratch, control, say, defer, host, until }) => {
    const pages = buildWorkstationPages(scratch, control === "no-fence" ? NO_FENCE : [], say, control === "old-screen" ? BEFORE : undefined);
    const github = githubStub(scratch);
    const workdir = github.checkout(join(scratch, "workdir"), { "shoot.mjs": SHOOT, "check.mjs": 'console.log("both files read");\n' });
    github.signIn(fixture.you);
    github.open(EXISTING, { branch: "ledger-move", author: fixture.you });
    github.open(MOVED, { branch: "on-call", author: fixture.you });
    const [data, gates, runsLog] = [join(scratch, "data"), join(scratch, "gates"), join(scratch, "runs.log")];
    for (const dir of [data, gates]) mkdirSync(dir, { recursive: true });
    const port = await freePort();
    /** Workstation on the run's one store, with `plugins` installed. */
    const serve = (plugins: string) =>
      host({
        name: `Workstation (plugins: ${plugins})`,
        command: repoPath("node_modules", ".bin", "tsx"),
        args: [join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts"), "dev", "--app", pages, "--config", fixturePath(import.meta.url, "lab.config.mts"), "--port", String(port), "--no-open"],
        cwd: workdir,
        env: intentFreeEnv(process.env, { ...github.env, GOAL_CONTROL: "", GOAL_USER: USER, GOAL_CODER: fixture.coder, GOAL_DATA: data, GOAL_GATES: gates, GOAL_RUNS: runsLog, GOAL_PLUGINS: plugins }),
        port,
        ready: "/api/flows",
      });
    const at = { host: await serve("ledger") };
    const fsd = createClient({ userId: USER, baseUrl: at.host.origin });
    const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: fixture.filer.id });
    const flow = session.flowId ?? session.flowKind;
    const row = async (id: string) => (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value.find((task) => task.id === id);
    /** Every run the coder made for `token`, in order. */
    const runsOf = (token: string) =>
      existsSync(runsLog)
        ? readFileSync(runsLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { token: string; words: string; prompt: string }).filter((run) => run.token === token)
        : [];
    /** File a task as the user, to `place`. */
    const file = async (title: string, brief: Brief, place: Record<string, unknown>, mark?: "[[wait]]" | "[[fail]]") => {
      const token = randomBytes(4).toString("hex");
      const text = `${brief.goal} Change these files: ${brief.files.join(", ")}. [[goal ${token}]]${mark === undefined ? "" : ` ${mark}`}`;
      const before = new Set((await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value.map((task) => task.id));
      const end = await (await fsd.flow(flow).send(taskActionName("createTask", BOARD), { title, goal: text, assignee: fixture.coder, input: place }, { sessionId: session.id })).wait({ timeoutMs: 60_000 });
      const made = (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value.find((task) => !before.has(task.id));
      if (made === undefined) throw new Error(`setup: "${title}" isn't on the board (createTask ended ${end.status})`);
      return { id: made.id, title, brief, token };
    };
    /** The task once it stopped working: done, or waiting on you or on its pull request. */
    const rested = async (id: string) => {
      const read = await until(() => row(id), (task) => task !== undefined && (["done", "failed", "errored", "cancelled"].includes(task.status) || (task.status === "waiting" && task.run != null)), { ms: 120_000, every: 500 });
      if (read?.status !== "waiting") throw new Error(`setup: the task never waited: ${JSON.stringify(read)}`);
      return read;
    };
    const branches = (dir: string) => execFileSync("git", ["for-each-ref", "--format=%(refname:short) %(objectname:short)", "refs/heads"], { cwd: dir, encoding: "utf8" }).trim().split("\n");
    const browser = await launchChromium();
    defer(() => browser.close().catch(() => undefined));
    /** A page of a browser profile of its own, on the task's sheet. */
    const open = async (id: string) => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      // tsx compiles this file with esbuild's keepNames, which wraps the functions `evaluate` ships in `__name(…)`.
      await context.addInitScript("window.__name = (fn) => fn");
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      await page.goto(`${at.host.origin}/?worker=${encodeURIComponent(fixture.filer.id)}&session=${encodeURIComponent(session.id)}&task=${encodeURIComponent(id)}`);
      await sheet(page).waitFor();
      return page;
    };
    /** Press the sheet's one button, with `words` typed first; false when there is none that reads `says`. */
    const press = async (page: Page, says: string, words?: string) => {
      if (words !== undefined) await sheet(page).getByRole("textbox").fill(words);
      return sheet(page).locator("[data-task-button]").getByText(says, { exact: true }).click().then(() => true, () => false);
    };
    return { at, serve, github, workdir, gates, row, runsOf, file, rested, open, press, localBranches: () => branches(workdir), remoteBranches: () => branches(github.bare) };
  })
  .leg("a", "each place shows the ask, where the work is, that run's own result, and one button", async ({ file, rested, open, runsOf, over, until, check, equal, evidence }) => {
    const [first, second] = fixture.tasks;
    const places = [
      { key: "new", title: "To a new pull request", brief: first, input: {}, place: "PR #7", button: "View PR #7", href: stubPullRequestUrl(7) },
      { key: "existing", title: "To an open pull request", brief: second, input: { pullRequest: EXISTING }, place: `PR #${EXISTING}`, button: `View PR #${EXISTING}`, href: stubPullRequestUrl(EXISTING) },
      { key: "local", title: "On a local branch", brief: first, input: { landOn: "local-branch" }, place: "On the branch", button: "Accept", href: null },
      { key: "current", title: "On the current branch", brief: second, input: { workIn: "current-branch" }, place: "On your current branch", button: "Accept", href: null },
    ];
    const filed = [];
    // One at a time: the current branch takes one task, and the stand-in numbers pull requests as they come.
    for (const { key, title, brief, input } of places) {
      const task = await file(title, brief, input);
      await rested(task.id);
      filed.push({ key, ...task });
    }
    for (const [i, task] of over("places", filed).entries()) {
      const wanted = places[i]!;
      const words = runsOf(task.token).at(-1)!.words;
      const page = await open(task.id);
      const read = await until(() => drawn(page), (now) => now !== null && now.result.includes(words) && now.pictures.length > 0, { ms: 20_000 });
      const about = `"${task.title}"`;
      const isPullRequest = wanted.href !== null;
      check("goal", read?.goal.includes(task.brief.goal) === true, `${about} says it was asked ${JSON.stringify(read?.goal)}`);
      check("place", read?.place.includes(wanted.place) === true && read.refusal === null, `${about} places the work at ${JSON.stringify(read?.place)}, not ${wanted.place} (refused: ${read?.refusal})`);
      const whole = read?.result.includes(words) === true && read.checks.includes("passed") && read.pictures.some((width) => width === 40);
      check(isPullRequest ? "pull-request-result" : "result", whole, `${about} shows the result ${JSON.stringify(read?.result.slice(0, 200))} with checks ${JSON.stringify(read?.checks)} and pictures ${JSON.stringify(read?.pictures)}, not this run's ${JSON.stringify(words)}, its check and its picture`);
      // The files are a list that opens.
      const files = sheet(page).getByRole("region", { name: "Files" });
      await files.getByRole("button").first().click({ timeout: 5_000 }).catch(() => undefined);
      const listed = await until(() => files.textContent({ timeout: 2_000 }).catch(() => ""), (text) => task.brief.files.every((name) => text?.includes(name.split("/").at(-1)!)), { ms: 10_000 });
      check("files", task.brief.files.every((name) => listed?.includes(name.split("/").at(-1)!)), `${about} lists ${JSON.stringify(listed)}, not ${task.brief.files.join(" and ")}`);
      equal("one-button", read?.buttons, [{ says: wanted.button, href: wanted.href }], `${about}'s buttons`);
      evidence(`${about}: ${read?.place} · ${words} · ${read?.buttons.map((button) => button.says).join(", ")}`);
      await page.context().close();
    }
  })
  .leg("b", "Accept, after a reload, ends each branch task and moves no branch", async ({ file, rested, open, press, row, until, localBranches, remoteBranches, over, check, equal, evidence }) => {
    const [first, second] = fixture.tasks;
    const local = await file("A branch to accept", second, { landOn: "local-branch" });
    await rested(local.id);
    const current = await file("A commit to accept", first, { workIn: "current-branch" });
    await rested(current.id);
    const before = [localBranches(), remoteBranches()];
    for (const task of over("branch tasks", [local, current])) {
      const page = await open(task.id);
      await until(() => drawn(page), (now) => now?.buttons[0]?.says === "Accept", { ms: 20_000 });
      await page.reload();
      const pressed = await press(page, "Accept");
      const ended = await until(() => row(task.id), (now) => now?.status === "done", { ms: 30_000 });
      check("ends", pressed && ended?.status === "done", `"${task.title}" reads ${ended?.status} after Accept (pressed: ${pressed})`);
      const after = await until(() => drawn(page), (now) => now?.status === "done", { ms: 20_000 });
      equal("ends", after?.buttons, [], `"${task.title}"'s buttons once it is done`);
      // The sheet goes back to its top just after the task ends, and takes nothing around it along.
      await page.waitForTimeout(500);
      equal("still", await appMoved(page), 0, `how far the app moved when "${task.title}" was accepted, in pixels`);
      await page.context().close();
    }
    if (equal("branches", [localBranches(), remoteBranches()], before, "every branch, here and on the remote, after both were accepted")) evidence(`after Accept, ${before.flat().length} branches are where they were`);
    const stopped = await file("A task to stop", second, { landOn: "local-branch" });
    await rested(stopped.id);
    const page = await open(stopped.id);
    await until(() => drawn(page), (now) => now?.buttons[0]?.says === "Accept", { ms: 20_000 });
    await sheet(page).getByRole("button", { name: "Stop", exact: true }).click();
    await sheet(page).getByRole("button", { name: "Stop task", exact: true }).click();
    const ended = await until(() => row(stopped.id), (now) => now?.status === "cancelled", { ms: 30_000 });
    check("stops", ended?.status === "cancelled", `"${stopped.title}" reads ${ended?.status} after Stop`);
    await page.waitForTimeout(1_000);
    equal("still", await appMoved(page), 0, `how far the app moved when "${stopped.title}" was stopped, in pixels`);
    await page.context().close();
  })
  .leg("c", "Ask for changes runs the task once more, holding the words", async ({ row, file, rested, open, press, runsOf, until, check, equal, evidence }) => {
    const task = await file("A pull request to change", fixture.tasks[0], {});
    await rested(task.id);
    const page = await open(task.id);
    await until(() => drawn(page), (now) => now?.buttons[0]?.says.startsWith("View PR") === true, { ms: 20_000 });
    check("pressed", await press(page, "Ask for changes", fixture.changes), "no Ask for changes button with words in the box");
    await until(() => runsOf(task.token), (runs) => runs.length >= 2, { ms: 60_000 });
    await rested(task.id);
    // A second run nobody asked for would start by now.
    await page.waitForTimeout(3_000);
    const runs = runsOf(task.token);
    equal("once", runs.length, 2, "the runs the task had");
    check("words", runs[1]?.prompt.includes(fixture.changes) === true, `the second run was handed ${JSON.stringify(runs[1]?.prompt.slice(-600))}`);
    const now = await until(() => drawn(page), (read) => read?.result.includes(runs[1]?.words ?? "\0") === true, { ms: 20_000 });
    check("newest", now?.result.includes(runs[1]?.words ?? "\0") === true && !now.result.includes(runs[0]!.words), `the result reads ${JSON.stringify(now?.result.slice(0, 200))}, not the second run's`);
    evidence(`2 runs; the second was handed ${JSON.stringify(fixture.changes)}`);
  })
  .leg("d", "a pull request whose branch moved says so, and nothing is pushed to it", async ({ github, gates, file, rested, open, runsOf, row, until, localBranches, remoteBranches, check, equal, evidence }) => {
    const task = await file("To a pull request that moves", fixture.tasks[1], { pullRequest: MOVED }, "[[wait]]");
    await until(() => runsOf(task.token), (runs) => runs.length === 1, { ms: 60_000 });
    // Someone else's commit reaches the pull request while the run works.
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=octocat", "-c", "user.email=octocat@example.com", ...args], { cwd: github.bare, encoding: "utf8" }).trim();
    git("update-ref", "refs/heads/on-call", git("commit-tree", "on-call^{tree}", "-p", "on-call", "-m", "Someone else's commit"));
    const remote = remoteBranches();
    writeFileSync(join(gates, task.token), "");
    await rested(task.id);
    const page = await open(task.id);
    const read = await until(() => drawn(page), (now) => now?.refusal != null, { ms: 20_000 });
    check("says", read?.refusal?.includes(`#${MOVED}`) === true, `the place says ${JSON.stringify(read?.refusal)} (${JSON.stringify(read?.place)})`);
    check("result", read?.result.includes(runsOf(task.token).at(-1)!.words) === true, `the result reads ${JSON.stringify(read?.result.slice(0, 200))}`);
    equal("offers", [read?.buttons.map((button) => button.says), read?.other], [["Try again"], "Keep it on its branch"], "what the sheet offers");
    const local = localBranches();
    await sheet(page).locator("[data-task-other]").click({ timeout: 5_000 }).catch(() => undefined);
    const ended = await until(() => row(task.id), (now) => now?.status === "done", { ms: 30_000 });
    check("kept", ended?.status === "done", `after Keep it on its branch the task reads ${ended?.status}`);
    equal("remote", [remoteBranches(), localBranches()], [remote, local], "every branch on the remote since that commit, and here since the press");
    evidence(`${read?.refusal}`);
  })
  .leg("e", "a run that failed, or died with its server, is followed by one run holding the words typed", async ({ at, serve, gates, file, open, press, runsOf, row, until, check, equal, evidence }) => {
    /** One more run for `task` once `button` is pressed with the words, and those words in it. */
    const again = async (about: string, task: { id: string; token: string }, page: Page, button: string) => {
      const read = await until(() => drawn(page), (now) => now?.buttons[0]?.says === button, { ms: 60_000 });
      if (!check("offers", read?.buttons[0]?.says === button, `${about}: the sheet reads ${JSON.stringify(read)}, and the board ${JSON.stringify(await row(task.id))}`)) return;
      const before = runsOf(task.token).length;
      writeFileSync(join(gates, task.token), "");
      check("pressed", await press(page, button, fixture.again), `${about}: ${button} didn't take the press`);
      // The board takes a dead server's task back once its lease ran out, two minutes after its last sign of life.
      await until(() => runsOf(task.token), (runs) => runs.length > before, { ms: 180_000 });
      await page.waitForTimeout(3_000);
      equal("still", await appMoved(page), 0, `${about}: how far the app moved after ${button}, in pixels`);
      const runs = runsOf(task.token);
      equal("once", runs.length, before + 1, `${about}: the runs the task had`);
      check("words", runs[before]?.prompt.includes(fixture.again) === true, `${about}: the next run was handed ${JSON.stringify(runs[before]?.prompt.slice(-600))}`);
      evidence(`${about}: ${read?.status}; after ${button} its next run was handed ${JSON.stringify(fixture.again)}`);
    };
    const failed = await file("A run that fails", fixture.tasks[1], { landOn: "local-branch" }, "[[fail]]");
    await again("a failed run", failed, await open(failed.id), "Try again");
    const dead = await file("A run that dies", fixture.tasks[0], { landOn: "local-branch" }, "[[wait]]");
    await until(() => runsOf(dead.token), (runs) => runs.length === 1, { ms: 60_000 });
    await at.host.stop("SIGKILL");
    at.host = await serve("ledger");
    await again("a run whose server died", dead, await open(dead.id), "Send");
  })
  .leg("f", "a plugin's section that breaks takes neither the button nor another plugin's section", async ({ at, serve, file, rested, open, press, row, until, check, equal, evidence }) => {
    // Killed, not asked: a server still closing holds the port the next one takes.
    await at.host.stop("SIGKILL");
    at.host = await serve("broken,ledger");
    const task = await file("With a broken plugin", fixture.tasks[1], { landOn: "local-branch" });
    await rested(task.id);
    const page = await open(task.id);
    const ledger = page.locator(`[data-ledger="${task.id}"]`);
    check("beside", await ledger.waitFor({ timeout: 20_000 }).then(() => true, () => false), "the other plugin's section isn't drawn for the task");
    // Read over two seconds: a section that throws unfenced has the whole popup drawn afresh, so its button comes and goes.
    const steady: string[] = [];
    for (let i = 0; i < 40; i++) {
      steady.push((await drawn(page).catch(() => null))?.buttons.map((button) => button.says).join(", ") ?? "no sheet");
      await page.waitForTimeout(50);
    }
    equal("button", [...new Set(steady)], ["Accept"], "the buttons beside a section that throws, over two seconds");
    const pressed = await press(page, "Accept");
    const ended = pressed ? await until(() => row(task.id), (now) => now?.status === "done", { ms: 30_000 }) : undefined;
    check("button", ended?.status === "done", `Accept beside a section that throws left the task ${ended?.status} (pressed: ${pressed})`);
    evidence("the ledger's section and Accept both work beside a section that throws");
  })
  .run();
