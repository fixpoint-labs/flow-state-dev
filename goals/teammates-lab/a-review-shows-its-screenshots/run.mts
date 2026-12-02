/**
 * Goal check: a coding run that changed a screen shows that screen before and after in its Teammates
 * review's Open review, taken by the project's own screenshot command, not by the agent (FIX-3045;
 * the feed's review line draws no pictures since FIX-3075). What this run proves is `goal.md` beside it.
 *
 * Model-free: `fsdev dev --app @flow-state-dev/teammates` on a fresh store, every coding run on
 * harness-manager's scripted coder (`GOAL_HARNESS=stub`, which commits `SCRIPTED-RUN.md`). The working
 * folder is a fixture repository whose one page draws its button red until `SCRIPTED-RUN.md` exists,
 * then green, and whose screenshot command (`node shoot.mjs`) renders that page and a still one with
 * Chromium. Three labs, one per leg's setting:
 *
 * - **pair / edit / all**: `TEAMMATES_SCREENSHOTS=node shoot.mjs`, paths `SCRIPTED-RUN.md,page/**`.
 * - **quiet**: the same command, paths `page/**` only: the run's edit touches none of them.
 * - **evidence**: `node fail.mjs`, which exits 1.
 *
 * Graded in a real browser on what the page loaded: the images' pixels, never the review's data.
 *
 * Controls (same command): `GOAL_CONTROL=before-at-head` takes the "before" in the run's own
 * checkout, at its head; must FAIL pair. `GOAL_CONTROL=swapped` keeps the base's shots as the
 * "after" and the head's as the "before"; must FAIL edit alone. `GOAL_CONTROL=every-run` captures
 * whatever the run touched; must FAIL quiet alone. `GOAL_CONTROL=off` drops the capture,
 * as main was before this change; must FAIL pair. `GOAL_CONTROL=keep-images` keeps a review's images
 * after it is accepted; must FAIL dropped alone.
 *
 * Run: pnpm tsx goals/teammates-lab/a-review-shows-its-screenshots/run.mts
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { reviewDetail } from "@flow-state-dev/harness-manager/browser";
import { createInboxClient, inboxItems, taskActionName, taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { Browser, Locator, Page } from "playwright";
import { assertPatched, describePatches, goalTmpDir, loadFixture, modulePatchEnv, REPO_ROOT, runGoal, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { launchChromium, preinstalledChromium } from "../../lib/playwright.mts";
import { itemsOf, sleep, startTeammates } from "../lab.mts";

type Rgb = [number, number, number];
const fixture = loadFixture<{ filer: { id: string; name: string }; coder: string; task: { title: string; goal: string }; colours: { before: Rgb; after: Rgb } }>(import.meta.url);
const CONTROL = process.env.GOAL_CONTROL ?? "";
const USER = "u_goal";
const BOARD = "tasks";
/** The scripted coder's pause before each of its five steps. */
const STEP_MS = 200;

const CONTROLS: Record<string, ModulePatch[]> = {
  "": [],
  // The before shot taken in the run's own checkout, at its head: two pictures of the same commit.
  "before-at-head": [{ module: "packages/harness-manager/src/screenshots.ts", from: String.raw`shoot\(copy, beforeDir, "base"\)`, to: `shoot(run.workspacePath, beforeDir, "base")` }],
  // Before and after kept the wrong way round: a pair that loads and differs, in the wrong order.
  swapped: [{ module: "packages/harness-manager/src/screenshots.ts", from: String.raw`keepPairs\(run\.ctx, await pngsIn\(beforeDir\), await pngsIn\(afterDir\)\)`, to: "keepPairs(run.ctx, await pngsIn(afterDir), await pngsIn(beforeDir))" }],
  // The path filter gone: every run captures, whatever it touched.
  "every-run": [{ module: "packages/harness-manager/src/screenshots.ts", from: String.raw`return cut \|\| diff\.files\.some\(\(file\) => matches\(file\.path\)\);`, to: "return true;" }],
  // No capture at all, as main was before this change.
  off: [{ module: "packages/harness-manager/src/command-check.ts", from: String.raw`const screenshots = options\.screenshots === undefined \? undefined :`, to: "const screenshots = true ? undefined :" }],
  // The review's images kept after it ends, as main was before they were deleted.
  "keep-images": [{ module: "packages/harness-manager/src/screenshots.ts", from: String.raw`if \(refs\.length === 0\) return;`, to: "return;" }],
};
if (!(CONTROL in CONTROLS)) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).filter(Boolean).join(", ")}`);
const PATCHES = CONTROLS[CONTROL]!;

/** The page the fixture draws: its button red until the run's note exists, then green. The button fills the middle of a 400×300 view. */
const PAGE = `<!doctype html>
<html><body style="margin:0;width:400px;height:300px;background:#ffffff">
<button id="go" aria-label="Go" style="position:absolute;left:50px;top:50px;width:300px;height:200px;border:0;background:rgb(${fixture.colours.before.join(",")})"></button>
<script>
fetch("/SCRIPTED-RUN.md").then((r) => {
  if (r.ok) document.getElementById("go").style.background = "rgb(${fixture.colours.after.join(",")})";
  document.body.dataset.ready = "1";
});
</script>
</body></html>
`;
const STILL = `<!doctype html><html><body style="margin:0;width:400px;height:300px;background:#204060"><p style="color:#fff;margin:40px">Still</p></body></html>\n`;

/** The fixture's screenshot command: serves the folder it runs in, renders both pages, and notes each run in `log`. */
function shootScript(log: string): string {
  const playwright = import.meta.resolve("playwright");
  const chrome = preinstalledChromium();
  return `import { createServer } from "node:http";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from ${JSON.stringify(playwright)};
appendFileSync(${JSON.stringify(log)}, process.cwd() + "\\n");
const root = process.cwd();
const server = createServer((req, res) => {
  try { res.end(readFileSync(join(root, decodeURIComponent(new URL(req.url, "http://x").pathname)))); } catch { res.statusCode = 404; res.end(); }
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch({ headless: true${chrome === undefined ? "" : `, executablePath: ${JSON.stringify(chrome)}`} });
const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
await page.goto(origin + "/page/index.html");
await page.waitForSelector("body[data-ready]");
await page.screenshot({ path: join(process.env.FSD_SCREENSHOTS_DIR, "page.png") });
await page.goto(origin + "/page/still.html");
await page.screenshot({ path: join(process.env.FSD_SCREENSHOTS_DIR, "still.png") });
await browser.close();
server.close();
`;
}

/** A fresh fixture repository under `dir`, its screenshot command noting each run in `log`. */
function fixtureRepo(dir: string, log: string): string {
  const workdir = join(dir, "workdir");
  mkdirSync(join(workdir, "page"), { recursive: true });
  writeFileSync(join(workdir, "page", "index.html"), PAGE);
  writeFileSync(join(workdir, "page", "still.html"), STILL);
  writeFileSync(join(workdir, "shoot.mjs"), shootScript(log));
  writeFileSync(join(workdir, "fail.mjs"), `console.error("no browser on this machine"); process.exit(1);\n`);
  writeFileSync(join(workdir, ".gitignore"), ".fsdev/\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "The page, red");
  return workdir;
}

/** What one leg's lab showed: Open review's images, decoded in the page, and the review's data. */
interface Seen {
  open: Shown;
  /** Responses from the blob read route the page received, by status. */
  blobs: number[];
  review: ReturnType<typeof reviewDetail>;
  /** Every place the screenshot command ran. */
  ranIn: string[];
  /** With `drop`: the task's status once its review was accepted, and the read route's answer to each image the page loaded. */
  dropped: { status: string; waiting: number[]; reads: number[] } | null;
}
interface Shown {
  pairs: Array<{ name: string; before: Image | null; after: Image | null }>;
  problem: string | null;
  more: string | null;
}
interface Image {
  width: number;
  height: number;
  /** The pixel at the button's middle. */
  centre: Rgb;
  /** A hash of every pixel, to tell two images apart. */
  digest: number;
}

/** Each pair under `root`, its images waited for and decoded on a canvas, as the page holds them. */
async function shown(root: Locator): Promise<Shown> {
  // Wait for every side to load or say why it can't.
  await root.page().waitForFunction(
    (el) => [...el!.querySelectorAll("[data-screenshot-side]")].every((side) => side.querySelector("img")?.complete === true || !side.querySelector("img, [role=status]")),
    await root.elementHandle(),
    { timeout: 30_000 },
  );
  return root.evaluate((el) => {
    const decode = (img: HTMLImageElement | null) => {
      if (img === null || !img.complete || img.naturalWidth === 0) return null;
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const draw = canvas.getContext("2d")!;
      draw.drawImage(img, 0, 0);
      const data = draw.getImageData(0, 0, canvas.width, canvas.height).data;
      let digest = 0;
      for (let i = 0; i < data.length; i += 1) digest = (digest * 31 + data[i]!) >>> 0;
      const at = (Math.floor(canvas.height / 2) * canvas.width + Math.floor(canvas.width / 2)) * 4;
      return { width: canvas.width, height: canvas.height, centre: [data[at]!, data[at + 1]!, data[at + 2]!] as [number, number, number], digest };
    };
    return {
      pairs: [...el.querySelectorAll("[data-screenshot-pair]")].map((pair) => ({
        name: pair.getAttribute("data-screenshot-pair") ?? "",
        before: decode(pair.querySelector('[data-screenshot-side="before"] img')),
        after: decode(pair.querySelector('[data-screenshot-side="after"] img')),
      })),
      problem: el.querySelector("[data-screenshots-problem]")?.textContent ?? null,
      more: el.querySelector("[data-screenshots-more]")?.textContent ?? null,
    };
  });
}

/** One lab with `screenshots` set as given: file the task, wait for its review, and open its review from the feed in the browser; with `drop`, accept it and read its images again. */
async function leg(name: string, browser: Browser, setting: { command: string; paths: string }, drop = false): Promise<Seen> {
  const dir = goalTmpDir(`a-review-shows-its-screenshots-${name}${CONTROL === "" ? "" : `-${CONTROL}`}`);
  const log = join(dir, "shots.log");
  const mark = join(dir, "patched.txt");
  const workdir = fixtureRepo(dir, log);
  const lab = await startTeammates(
    dir,
    USER,
    {
      GOAL_HARNESS: "stub",
      GOAL_HARNESS_STEP_MS: String(STEP_MS),
      AI_GATEWAY_API_KEY: "",
      OPENAI_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      OPENROUTER_API_KEY: "",
      TEAMMATES_SCREENSHOTS: setting.command,
      TEAMMATES_SCREENSHOT_PATHS: setting.paths,
      ...(PATCHES.length > 0 ? modulePatchEnv(PATCHES, REPO_ROOT, mark) : {}),
    },
    workdir,
  );
  let page: Page | undefined;
  try {
    const fsd = createClient({ userId: USER, baseUrl: lab.origin, fetcher: lab.fetcher });
    const session = await createWorkforceClient(fsd).ensureWorkerSession({ worker: fixture.filer.id });
    const flow = session.flowId ?? session.flowKind;
    await (await fsd.flow(flow).send(taskActionName("createTask", BOARD), { assignee: fixture.coder, ...fixture.task }, { sessionId: session.id })).wait();
    const rows = async () => (await fsd.view(taskListViewRef(flow, BOARD), {}, { sessionId: session.id })).value;
    let task: Awaited<ReturnType<typeof rows>>[number] | undefined;
    for (const end = Date.now() + 180_000; Date.now() < end; await sleep(1_000)) {
      task = (await rows())[0];
      if (task?.holds?.some((hold) => hold.ask.kind === "review") || ["completed", "errored", "cancelled"].includes(task?.status ?? "")) break;
    }
    if (!task?.holds?.some((hold) => hold.ask.kind === "review")) throw new Error(`setup (${name}): the task never waited for its review: ${JSON.stringify(task)}`);
    const stops = (await itemsOf(fsd, task.run!.sessionId)).filter((item) => item.type === "suspension" && (item as { kind?: string }).kind === "review");
    const review = reviewDetail((stops.at(-1) as { data?: unknown } | undefined)?.data);

    const blobs: number[] = [];
    const loaded = new Set<string>();
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // tsx compiles this file with esbuild's keepNames, which wraps the functions `evaluate` ships in `__name(…)`.
    await context.addInitScript("window.__name = (fn) => fn");
    page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on("response", (response) => {
      if (!new URL(response.url()).pathname.startsWith("/api/flows/blobs/")) return;
      blobs.push(response.status());
      if (response.status() === 200) loaded.add(response.url());
    });
    await page.goto(lab.link);
    await page.locator(`nav[aria-label="Workers"] button[data-worker="${fixture.filer.name}"]`).click();
    const card = page.locator('section[aria-label="Asks you"][data-waiting="open"]').first();
    await card.getByRole("button", { name: "Open review" }).click();
    const body = page.locator('[role="dialog"] [data-review-body]').first();
    await body.waitFor();
    const inOpen = await shown(body);
    let dropped: Seen["dropped"] = null;
    if (drop) {
      // Read every image the page loaded again, as the page reads it (the lab's credential), while the review waits;
      // then accept it as the Inbox answers it, wait for the task to end, and read them once more.
      const reread = async () => Promise.all([...loaded].map(async (url) => (await lab.fetcher(url)).status));
      const waiting = await reread();
      const runFlow = await fsd.sessions.get(task.run!.sessionId).then((d) => d.flowId ?? d.flowKind ?? null);
      const [item] = inboxItems({ rows: [{ ...task, board: session.id, holder: { sessionId: session.id, action: taskActionName("updateTask", BOARD) } }], suspensions: [], flowOf: (id) => (id === session.id ? flow : runFlow) });
      const hold = item?.holds.find((h) => h.ask.kind === "review");
      if (hold === undefined) throw new Error(`setup (${name}): the Inbox reads no review on the task`);
      await createInboxClient(fsd).answerOne(hold, { value: { verdict: "accepted" } });
      let status = task.status;
      for (const end = Date.now() + 60_000; Date.now() < end && !["completed", "errored", "cancelled"].includes(status); await sleep(500)) {
        status = (await rows())[0]?.status ?? status;
      }
      dropped = { status, waiting, reads: await reread() };
    }
    if (PATCHES.length > 0) assertPatched(PATCHES, REPO_ROOT, mark);
    return { open: inOpen, blobs, review, ranIn: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [], dropped };
  } finally {
    await page?.context().close().catch(() => undefined);
    stopProcessGroup(lab.child);
  }
}

/** How far apart two colours are, channel by channel. */
const near = (a: Rgb, b: Rgb) => a.every((v, i) => Math.abs(v - b[i]!) <= 24);

await runGoal(async (failures, tell) => {
  if (PATCHES.length > 0) console.error(describePatches(PATCHES, REPO_ROOT));
  // The pages the lab serves, built from this checkout.
  execFileSync("pnpm", ["--filter", "@flow-state-dev/teammates", "build"], { cwd: REPO_ROOT, stdio: "ignore" });
  const browser = await launchChromium();
  const notes: string[] = [];
  try {
    // ── pair, edit, all: a run whose edit touches a screenshot path.
    const ui = await leg("ui", browser, { command: "node shoot.mjs", paths: "SCRIPTED-RUN.md,page/**" }, true);
    tell.over("ui · where the command ran", ui.ranIn);
    const first = ui.open.pairs.find((p) => p.name === "page");
    // pair: Open review draws the changed page as two images that loaded from the read route, decoded, and differ.
    if (first?.before == null || first.after == null) {
      failures.push(`pair: Open review draws ${JSON.stringify(ui.open.pairs.map((p) => ({ name: p.name, before: p.before !== null, after: p.after !== null })))}, not a page pair whose two images loaded (problem: ${ui.open.problem})`);
    } else if (first.before.digest === first.after.digest) {
      failures.push(`pair: Open review's before and after of "${first.name}" are the same picture`);
    }
    if (ui.blobs.filter((status) => status === 200).length < 2) failures.push(`pair: the page read ${ui.blobs.length} images from the blob route (${JSON.stringify(ui.blobs)}), not two`);
    // edit: the button is the before colour in one and the after colour in the other.
    if (first?.before != null && first.after != null) {
      if (!near(first.before.centre, fixture.colours.before) || !near(first.after.centre, fixture.colours.after)) {
        failures.push(`edit: the button reads ${JSON.stringify(first.before.centre)} before and ${JSON.stringify(first.after.centre)} after, not ${JSON.stringify(fixture.colours.before)} then ${JSON.stringify(fixture.colours.after)}`);
      }
    }
    // all: Open review draws every pair the command wrote, each image loaded.
    const named = ui.open.pairs.map((p) => p.name).sort();
    if (JSON.stringify(named) !== JSON.stringify(["page", "still"]) || ui.open.pairs.some((p) => p.before === null || p.after === null)) {
      failures.push(`all: Open review draws ${JSON.stringify(ui.open.pairs.map((p) => ({ name: p.name, before: p.before !== null, after: p.after !== null })))}, not page and still, each loaded`);
    }
    // dropped: once the review is accepted and the task done, no image it showed can be read any more.
    // The same reads answer 200 while the review waits, so a 404 after is the delete, not a read that can't reach them.
    if (ui.dropped === null || ui.dropped.waiting.length < 2 || ui.dropped.waiting.some((status) => status !== 200)) {
      failures.push(`dropped: while the review waits the read route answers ${JSON.stringify(ui.dropped?.waiting)} for the images the page loaded, not 200 for each`);
    } else if (ui.dropped.status !== "completed" || ui.dropped.reads.some((status) => status !== 404)) {
      failures.push(`dropped: after Accept the task is ${ui.dropped.status} and the read route answers ${JSON.stringify(ui.dropped.reads)} for the images the page loaded, not 404 for each`);
    }
    notes.push(`dropped: reads while waiting ${JSON.stringify(ui.dropped?.waiting)}, task ${ui.dropped?.status}, reads after ${JSON.stringify(ui.dropped?.reads)}`);
    notes.push(`ui: ${first?.name} before ${JSON.stringify(first?.before?.centre)} after ${JSON.stringify(first?.after?.centre)}; open review ${named.join(", ")}; ${ui.blobs.length} blob reads; command ran ${ui.ranIn.length}×`);

    // ── quiet: a run whose edit touches no screenshot path: no command, no images, no line.
    const quiet = await leg("quiet", browser, { command: "node shoot.mjs", paths: "page/**" });
    if (quiet.ranIn.length > 0) failures.push(`quiet: the command ran in ${JSON.stringify(quiet.ranIn)} for a run that touched no screenshot path`);
    if (quiet.open.pairs.length > 0 || quiet.open.problem !== null) {
      failures.push(`quiet: the review shows ${quiet.open.pairs.length} pairs and the line ${JSON.stringify(quiet.open.problem)}`);
    }
    if (quiet.review?.screenshots != null) failures.push(`quiet: the review's data carries screenshots ${JSON.stringify(quiet.review.screenshots)}`);
    notes.push(`quiet: command ran ${quiet.ranIn.length}×, ${quiet.open.pairs.length} pairs`);

    // ── evidence: a command that exits 1 leaves the review waiting, with the "No screenshots" line.
    const evidence = await leg("evidence", browser, { command: "node fail.mjs", paths: "SCRIPTED-RUN.md" });
    if (evidence.open.problem === null || !evidence.open.problem.startsWith("No screenshots:")) {
      failures.push(`evidence: Open review reads ${JSON.stringify(evidence.open.problem)}, not a "No screenshots" line`);
    }
    notes.push(`evidence: review waiting, Open review says ${JSON.stringify(evidence.open.problem)}`);
  } finally {
    await browser.close().catch(() => undefined);
  }
  return { failures, evidence: notes.join("; ") };
});
