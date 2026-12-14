/**
 * teammates-desktop › it opens on a clean machine (slice 1: the window, first run, the stop).
 *
 * Drives the desktop app's real window with Playwright's Electron driver, as a person would: the
 * first run's folder and trust question, Teammates' page, Quit. Grades the folder on disk, the
 * window's own URL and page, and the processes and port after Quit, never the app's own report.
 *
 * Run: pnpm tsx goals/teammates-desktop/a-clean-machine-opens-the-app/run.mts
 * (on Linux under a display: `xvfb-run -a pnpm tsx …`). See goal.md.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { resolveTrust } from "@flow-state-dev/app/host";
import { intentFreeEnv, runGoal } from "../../lib/index.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(HERE, "..", "..", "..");
const APP = join(REPO, "apps", "teammates-desktop");
const CONTROL = process.env.GOAL_CONTROL ?? "";
const STAND_IN_MARK = "stand-in-not-teammates";
/** Signal e's bound: everything the app started has exited, and the port refuses, within this. */
const QUIT_WITHIN_MS = 10_000;
const LOOPBACK_PAGE = /^http:\/\/(127\.0\.0\.1|\[::1\]|localhost):(\d+)\//;

// The app as this checkout builds it; a control run builds the control into it (never shipped).
execFileSync(process.execPath, [join(APP, "scripts", "build.mjs"), ...(CONTROL === "" ? [] : ["--control", CONTROL])], { stdio: "inherit" });
execFileSync(process.execPath, [join(APP, "node_modules", "electron", "install.js")], { stdio: "inherit" });
const ELECTRON = createRequire(join(APP, "package.json"))("electron") as string;

const roots: string[] = [];
const helpers: ChildProcess[] = [];

/** A fresh home folder: the person's, with nothing of Teammates in it. */
function freshHome(): string {
  const root = mkdtempSync(join(tmpdir(), "teammates-desktop-goal-"));
  roots.push(root);
  mkdirSync(join(root, "home"));
  return join(root, "home");
}

/** Launch the app as a person opens it, with `home` as their home folder. */
function launch(home: string, extra: NodeJS.ProcessEnv = {}): Promise<ElectronApplication> {
  const env: NodeJS.ProcessEnv = { ...intentFreeEnv(), HOME: home, USERPROFILE: home, ...extra };
  // The app-data folder in the fresh home, so no launch reads another's. On macOS Chromium puts it
  // under the account's real home whatever HOME says, so the run names it.
  const appData = join(home, "app-data");
  // Chromium refuses its sandbox as root (a container): the run's environment, not the product's.
  const args = [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), `--user-data-dir=${appData}`, APP];
  return _electron.launch({ executablePath: ELECTRON, args, env: env as Record<string, string>, timeout: 60_000 });
}

/** The first run, as a person does it: the folder offered (or `pick`), Continue, then Trust. */
async function firstRun(app: ElectronApplication, pick?: string): Promise<{ page: Page; question: string }> {
  const page = await app.firstWindow();
  await page.locator("#use").waitFor({ state: "visible", timeout: 60_000 });
  if (pick !== undefined) {
    // The OS's folder picker, answered as the person would answer it.
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog;
    }, pick);
    await page.locator("#choose").click();
    await page.locator("#folder", { hasText: pick }).waitFor({ timeout: 10_000 });
  }
  await page.locator("#use").click();
  await page.locator("#trust").waitFor({ state: "visible", timeout: 120_000 });
  const question = (await page.locator("#question").textContent()) ?? "";
  await page.locator("#trust").click();
  return { page, question };
}

/** Every process below `root`, from `ps` (macOS and Linux alike). */
function descendants(root: number): number[] {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((row) => row.trim().split(/\s+/).map(Number) as [number, number]);
  const found: number[] = [];
  for (let frontier = [root]; frontier.length > 0; ) {
    const next = rows.filter(([, ppid]) => frontier.includes(ppid)).map(([pid]) => pid);
    found.push(...next);
    frontier = next;
  }
  return found;
}

/** The surviving processes, for the log: pid, parent, elapsed seconds and command. */
function survivors(pids: readonly number[]): string {
  try {
    return execFileSync("ps", ["-o", "pid=,ppid=,etime=,args=", "-p", pids.join(",")], { encoding: "utf8" })
      .split("\n")
      .map((line) => line.slice(0, 200))
      .join("\n");
  } catch {
    return "(ps read nothing)";
  }
}

/** The TCP connections on `port` and the processes holding them, for the log. */
function connections(port: number): string {
  try {
    return process.platform === "linux"
      ? execFileSync("ss", ["-tanp", `( sport = :${port} or dport = :${port} )`], { encoding: "utf8" })
      : execFileSync("lsof", ["-nP", `-iTCP:${port}`], { encoding: "utf8" });
  } catch (error) {
    return `(couldn't read them: ${String(error).split("\n")[0]})`;
  }
}

/** The app's own log (the server's output and its Quit steps), last lines. */
function logTail(home: string): string {
  // Linux keeps logs in the app-data folder; macOS in the account's real ~/Library/Logs.
  const file = [join(home, "app-data", "logs", "teammates.log"), join(userInfo().homedir, "Library", "Logs", "Teammates", "teammates.log")].find(existsSync);
  return file === undefined ? "(no log)" : readFileSync(file, "utf8").split("\n").slice(-40).join("\n");
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const portAnswers = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });

/** Quit as a person does; resolves with what is still running and whether the port answers, once both settle or the bound passes. */
async function quit(app: ElectronApplication, pids: readonly number[], port: number): Promise<{ left: number[]; answers: boolean; ms: number }> {
  const started = Date.now();
  const proc = app.process();
  const closed = new Promise<void>((resolve) => (proc.exitCode !== null ? resolve() : proc.once("exit", () => resolve())));
  // Scheduled, so the driver's call returns before the app starts to leave.
  await app.evaluate(({ app: electron }) => void setTimeout(() => electron.quit(), 0)).catch((error: unknown) => console.error(`quit: ${String(error)}`));
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, QUIT_WITHIN_MS))]);
  for (;;) {
    const left = pids.filter(alive);
    const answers = await portAnswers(port);
    if ((left.length === 0 && !answers) || Date.now() - started > QUIT_WITHIN_MS) return { left, answers, ms: Date.now() - started };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Whether `folder` is trusted in the trust record of the person whose home is `home`. */
async function trustedUnder(home: string, folder: string): Promise<boolean> {
  const own = process.env.HOME;
  process.env.HOME = home;
  try {
    return (await resolveTrust(folder, [])).trusted;
  } finally {
    process.env.HOME = own;
  }
}

/** One person's first launch on `home`, through Quit, grading a, b and e for the folder it ends on. */
async function oneLaunch(leg: string, failures: string[], home: string, folder: string, pick?: string): Promise<string> {
  const app = await launch(home);
  try {
    const { page, question } = await firstRun(app, pick);
    if (!/^Trust this folder\?/.test(question)) failures.push(`${leg} b:asked · the window's question was ${JSON.stringify(question)}, not trust's`);
    await page.waitForURL(LOOPBACK_PAGE, { timeout: 180_000 });
    const url = page.url();
    const port = Number(LOOPBACK_PAGE.exec(url)![2]);
    await page.waitForFunction(() => document.title === "Teammates" && document.querySelector("#root")?.childElementCount !== 0, undefined, { timeout: 60_000 });
    if ((await page.content()).includes(STAND_IN_MARK)) failures.push(`${leg} a:page · the window shows the stand-in at ${url}`);
    const settings = join(folder, ".flow-state", "settings.json");
    if (!existsSync(settings)) failures.push(`${leg} b:folder · no ${settings}`);
    if (!(await trustedUnder(home, folder))) failures.push(`${leg} b:trusted · ${folder} isn't trusted after the first run`);
    const pids = descendants(app.process().pid!);
    const started = Date.now();
    pids.push(app.process().pid!);
    const result = await quit(app, pids, port);
    if (result.left.length > 0) {
      failures.push(`${leg} e:no-process · still running ${result.ms} ms after Quit: ${result.left.join(", ")}`);
      // What survived, and how far the app's Quit got: a reader's evidence, never graded.
      process.stderr.write(`${leg}: still running after Quit:\n${survivors(result.left)}\n${leg}: connections on ${port}:\n${connections(port)}\n${leg}: the app's log, last lines:\n${logTail(home)}\n`);
      // And when each one did exit, if it did: which wait held it.
      const gone = new Map<number, number>();
      for (const until = Date.now() + 30_000; gone.size < result.left.length && Date.now() < until; ) {
        for (const pid of result.left) if (!gone.has(pid) && !alive(pid)) gone.set(pid, Date.now() - started);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      process.stderr.write(`${leg}: exits after Quit (ms): ${result.left.map((pid) => `${pid}=${gone.get(pid) ?? "still running"}`).join(", ")}\n`);
    }
    if (result.answers) failures.push(`${leg} e:port-closed · ${url} still answers ${result.ms} ms after Quit`);
    return `${leg}: page ${url}, ${pids.length} processes gone and the port closed ${result.ms} ms after Quit`;
  } finally {
    await app.close().catch(() => undefined);
  }
}

/**
 * A process already listening on a loopback port, and a stand-in that takes the port `start`'s
 * restart parent picked before its child binds it: the window never shows either one's page.
 */
async function standIns(failures: string[]): Promise<string> {
  const home = freshHome();
  const holder = spawn(process.execPath, [join(HERE, "stand-in.mjs"), "0"], { stdio: "ignore" });
  helpers.push(holder);
  const file = join(home, "..", "picked-port");
  const taker = spawn(process.execPath, [join(HERE, "stand-in.mjs"), "-", file], { stdio: ["ignore", "pipe", "inherit"] });
  helpers.push(taker);
  let held = "";
  taker.stdout!.on("data", (chunk) => (held += String(chunk)));
  const app = await launch(home, { GOAL_STANDIN_FILE: file });
  // Playwright's driver keeps NODE_OPTIONS from the app it launches, so set it in the app's own
  // environment, as a person's shell would have: the window passes it on to the command it runs.
  await app.evaluate((_electron, hook) => void (process.env.NODE_OPTIONS = `--import ${hook}`), pathToFileURL(join(HERE, "stand-in-hook.mjs")).href);
  try {
    const { page } = await firstRun(app);
    // Until `start` gives up on the taken port, or the window loads something.
    const outcome = await Promise.race([
      page.locator("#title", { hasText: "Teammates stopped" }).waitFor({ timeout: 180_000 }).then(() => "stopped" as const),
      page.waitForURL(LOOPBACK_PAGE, { timeout: 180_000 }).then(() => "loaded" as const),
    ]);
    const shows = page.url();
    if (!held.startsWith("holding")) failures.push("a:stand-in-ran · the stand-in never took the picked port, so this leg read nothing");
    if (outcome === "loaded" || (await page.content()).includes(STAND_IN_MARK)) failures.push(`a:never-the-stand-in · the window loaded ${shows}: ${(await page.content()).includes(STAND_IN_MARK) ? "the stand-in's page" : "a page"} on a port another process held`);
    return `stand-in: ${held.trim()}; the window ${outcome === "stopped" ? "showed its own status page, Teammates stopped" : `loaded ${shows}`}`;
  } finally {
    await app.close().catch(() => undefined);
  }
}

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];
  try {
    // A person who takes the default folder.
    const home = freshHome();
    evidence.push(await oneLaunch("default", failures, home, join(home, "Teammates")));
    // One who picks another; the default is never made for them.
    const other = freshHome();
    const picked = join(other, "work", "our-team");
    mkdirSync(picked, { recursive: true });
    evidence.push(await oneLaunch("picked", failures, other, picked, picked));
    if (existsSync(join(other, "Teammates"))) failures.push("picked b:only-the-pick · ~/Teammates was made beside the folder picked");
    evidence.push(await standIns(failures));
  } finally {
    for (const helper of helpers) helper.kill();
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  }
  tell.over("launches graded", evidence);
  return { failures, evidence: evidence.join(" · ") };
});
