/**
 * workstation-desktop › it opens on a clean machine.
 *
 * Drives the packaged desktop app's real window with Playwright's Electron driver, as a person
 * would, with no `node` on `PATH`: the first run's folder and trust question, Workstation's page, a
 * pack opened with it, Quit. Grades the folder on disk, the window's own URL and page, the
 * executable of every Node below the app, and the processes and port after Quit, never the app's
 * own report.
 *
 * Run: pnpm tsx goals/workstation-desktop/a-clean-machine-opens-the-app/run.mts on Node 24
 * (on Linux under a display: `xvfb-run -a pnpm tsx …`). It packages the app (`dist --dir`) unless
 * `WORKSTATION_DESKTOP_APP` names a packaged app's executable (CI: the one copied out of the DMG).
 * See goal.md.
 *
 * One check; setup packages the app (with a control's build switch) and starts the scripted model.
 * Its tags carry their goal.md signal (`a:bundled-node`), and each failure names its launch.
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { readEnables, resolveTrust } from "@flow-state-dev/app/host";
import { errorText } from "@flow-state-dev/core/helpers";
import { startStubModel, stubAnswer, type StubCall } from "../../workstation-install/installs-and-runs-on-a-clean-machine/stub-model.mts";
import { intentFreeEnv } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { ask } from "../../lib/workstation-turn.mts";
import { installDialog } from "../../lib/workstation-screens.mts";
import type { Tell } from "../../lib/verdict.mts";
import { goalDistArgs } from "../../../apps/workstation-desktop/scripts/packaging.mts";
import { platformDecisions } from "../../../apps/workstation-desktop/src/platform.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO = join(HERE, "..", "..", "..");
const APP = join(REPO, "apps", "workstation-desktop");
/** The control this run's app is built with ("" for none): set by setup. */
let CONTROL = "";
const STAND_IN_MARK = "stand-in-not-workstation";
/**
 * The plugin leg d opens: `app-kit/plugins-from-the-page`'s `desk-notes`, which Workstation loads (it
 * adds a teammate), packed by the command, and what its `package.json` says it is.
 */
const PLUGIN_FIXTURE = join(REPO, "goals", "app-kit", "plugins-from-the-page", "fixture", "desk-notes");
const { name: PLUGIN_NAME, version: PLUGIN_VERSION } = JSON.parse(readFileSync(join(PLUGIN_FIXTURE, "package.json"), "utf8")) as { name: string; version: string };
/** The header the guarded admin actions read the start secret from. */
const START_SECRET_HEADER = "x-fsd-start-secret";
/** Signal e's bound: everything the app started has exited, and the port refuses, within this. */
const QUIT_WITHIN_MS = 10_000;
/** Who the page acts as on a loopback start: the kit's default operator. */
const USER = "you";
/** The teammate a turn is taken with: the starter team's lead. */
const LEAD = "teammates.chief-of-staff";
/** The key the run starts the app with, so it can tell the stub model's calls carried it. */
const STUB_KEY = "sk-goal-desktop";
const LOOPBACK_PAGE = /^http:\/\/(127\.0\.0\.1|\[::1\]|localhost):(\d+)\//;

/**
 * The packaged app's executable: the one named, or this checkout packaged as the unpacked app, with
 * the control built in for a control run (never shipped). Only a control build reuses the staging.
 */
function packagedApp(): string {
  const named = process.env.WORKSTATION_DESKTOP_APP;
  if (named !== undefined && named !== "") return named;
  execFileSync("pnpm", ["--dir", APP, "dist", ...goalDistArgs({ control: CONTROL, staged: existsSync(join(APP, "build", "bundle", "node")) })], { stdio: "inherit" });
  return (JSON.parse(readFileSync(join(APP, "release", "app.json"), "utf8")) as { executable: string }).executable;
}
/** The packaged app's executable, set by setup. */
let EXECUTABLE = "";
/** The packaged app's resources: Workstation and the Node it runs on. */
const resourcesOf = (executable: string) => (process.platform === "darwin" ? join(dirname(executable), "..", "Resources") : join(dirname(executable), "resources"));
let RESOURCES = "";
let BUNDLED_NODE = "";
/** The scripted model: an OpenAI-compatible stub on loopback, which the app's server is pointed at. Started by setup. */
let STUB: Awaited<ReturnType<typeof startStubModel>>;
/** Records a failure under its goal.md signal's tag. */
type Fail = (tag: string, detail: string) => void;
/** `PATH` with every folder that holds a `node` left out, so no system Node can stand in for the bundled one. */
const PATH_WITHOUT_NODE = (process.env.PATH ?? "")
  .split(delimiter)
  .filter((dir) => dir !== "" && !existsSync(join(dir, "node")))
  .join(delimiter);

const roots: string[] = [];
const helpers: ChildProcess[] = [];

/** A fresh home folder: the person's, with nothing of Workstation in it. */
function freshHome(): string {
  const root = mkdtempSync(join(tmpdir(), "workstation-desktop-goal-"));
  roots.push(root);
  mkdirSync(join(root, "home"));
  return join(root, "home");
}

/** How the app is started for the person whose home is `home`: its arguments and environment. */
function appStart(home: string, extra: NodeJS.ProcessEnv = {}): { args: string[]; env: Record<string, string> } {
  // No `node` on PATH, so a system Node can't stand in; the system-node control keeps the
  // runner's PATH, so its server runs (on the system's Node) and `a:bundled-node` is what fails.
  const env: NodeJS.ProcessEnv = { ...intentFreeEnv(), PATH: CONTROL === "system-node" ? process.env.PATH : PATH_WITHOUT_NODE, HOME: home, USERPROFILE: home, OPENAI_BASE_URL: STUB.base, OPENAI_API_KEY: STUB_KEY, ...extra };
  // The app-data folder in the fresh home, so no launch reads another's. On macOS Chromium puts it
  // under the account's real home whatever HOME says, so the run names it.
  const appData = join(home, "app-data");
  // Chromium refuses its sandbox as root (a container): the run's environment, not the product's.
  const args = [...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), `--user-data-dir=${appData}`];
  return { args, env: env as Record<string, string> };
}

/** Launch the app as a person opens it, with `home` as their home folder. */
function launch(home: string, extra: NodeJS.ProcessEnv = {}): Promise<ElectronApplication> {
  return _electron.launch({ executablePath: EXECUTABLE, ...appStart(home, extra), timeout: 60_000 });
}

/**
 * Open `pack` with the app already running, as the OS does when a person double-clicks it: the app
 * is started again with the file, and that second start hands it to the first and leaves.
 */
async function openWithApp(home: string, pack: string): Promise<string> {
  const { args, env } = appStart(home);
  const second = spawn(EXECUTABLE, [...args, pack], { env, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  second.stderr!.on("data", (chunk) => (said += String(chunk)));
  const code = await new Promise<number | null>((resolve) => second.once("exit", resolve));
  return `the second start exited ${code}${said.trim() === "" ? "" : `, saying: ${said.trim().slice(-400)}`}`;
}

/** The real pack this run opens: the fixture plugin, packed by the command a person runs. */
function packFixture(): string {
  const out = mkdtempSync(join(tmpdir(), "workstation-desktop-pack-"));
  roots.push(out);
  // `pack` builds the kit's bundle in the folder it packs, so it packs a copy: the fixture is shared.
  const source = join(out, "plugin");
  cpSync(PLUGIN_FIXTURE, source, { recursive: true });
  const command = join(APP, "node_modules", "@flow-state-dev", "workstation", "bin", "flow-state.mjs");
  execFileSync(process.execPath, [command, "pack", source, "--out", out], { env: intentFreeEnv(), stdio: "inherit" });
  const pack = readdirSync(out).find((file) => file.endsWith(".fsd-plugin"));
  if (pack === undefined) throw new Error(`flow-state pack wrote no pack in ${out}`);
  return join(out, pack);
}

/** Run a guarded admin action as a script on this machine would, with `secret` (or none), and read its status and output. */
async function guarded(origin: string, name: string, secret: string | undefined): Promise<{ status: number; output?: Record<string, unknown> }> {
  const sessionId = `goal-${Math.random().toString(36).slice(2)}`;
  const headers: Record<string, string> = secret === undefined ? {} : { [START_SECRET_HEADER]: secret };
  const sent = await fetch(`${origin}/api/flows/app-admin-guarded/${sessionId}/actions/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ input: {}, userId: "goal", sessionId }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!sent.ok) return { status: sent.status };
  const id = ((await sent.json()) as { request?: { id?: string } }).request?.id;
  for (let i = 0; i < 100; i++) {
    const read = (await (await fetch(`${origin}/api/flows/app-admin-guarded/requests/${id}/status?include_result_output=true&userId=goal`, { headers })).json()) as { result?: { output?: unknown } };
    if (read.result?.output !== undefined) return { status: sent.status, output: read.result.output as Record<string, unknown> };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { status: sent.status };
}

/** The plugins the app's admin settings view lists now, read as its operator's page reads them; or why the read failed. */
async function listedPlugins(origin: string): Promise<Array<{ name: string; state: string }> | { failed: string }> {
  try {
    const sent = await fetch(`${origin}/api/flows/app-admin/views/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "goal", input: {} }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!sent.ok) return { failed: `the settings view answered ${sent.status}` };
    return ((await sent.json()) as { output?: { plugins?: Array<{ name: string; state: string }> } }).output?.plugins ?? [];
  } catch (error) {
    return { failed: `the settings view didn't answer: ${String(error)}` };
  }
}

/** Whether `name` is enabled in the folder's scope, in the trust record of the person whose home is `home`; its hash when it is. */
async function enabledHash(home: string, folder: string, name: string): Promise<string | undefined> {
  const own = process.env.HOME;
  process.env.HOME = home;
  try {
    return (await readEnables(join(folder, ".flow-state")))[name]?.hash;
  } finally {
    process.env.HOME = own;
  }
}

/**
 * Leg d: a pack opened with the running app. The page sends it to the upload route, and the window
 * opens the Plugins screen's install dialog at the reported origin, behind its one Apply. What is staged
 * is that pack, read back as the operator's own scripts can (the secret in the folder's data), and
 * nothing is installed or enabled before Approve; the same read without the secret, or with a wrong
 * one, is refused. Then the person approves: after the restart the plugin is installed, enabled at
 * the hash the preview showed, and the new server lists it ready.
 */
async function packLeg(fail: Fail, tell: Pick<Tell, "over">, page: Page, home: string, folder: string, origin: string, pack: string): Promise<string> {
  const handed = await openWithApp(home, pack);
  // The Plugins screen opens its install dialog at the staged pack: its preview, and its one Apply.
  const dialog = installDialog(page);
  const approval = dialog.locator('[data-change-kind="install"]');
  const shown = await approval.waitFor({ state: "visible", timeout: 60_000 }).then(() => true, () => false);
  if (!shown) {
    const refusal = (await page.locator('[aria-label="Plugin not installed"]').textContent().catch(() => null)) ?? "no refusal shown";
    fail("d:preview-opened", `no approval on ${page.url()} (${refusal})`);
    // Where the pack stopped, for a reader: never graded.
    process.stderr.write(`d: ${handed}\nd: the app's log, pack lines:\n${logTail(home, 400).split("\n").filter((line) => line.includes("pack")).join("\n")}\n`);
  } else {
    if (new URL(page.url()).origin !== origin) fail("d:preview-opened", `the approval is on ${page.url()}, not the reported ${origin}`);
    if (!((await approval.textContent()) ?? "").includes(PLUGIN_NAME)) fail("d:preview-opened", `the approval doesn't name ${PLUGIN_NAME}`);
  }
  const secret = readFileSync(join(folder, ".flow-state", "data", "workstation", "start-secret"), "utf8").trim();
  const staged = await guarded(origin, "previewPlugin", secret);
  const preview = staged.output ?? {};
  if (preview.ok !== true || preview.name !== PLUGIN_NAME || preview.version !== PLUGIN_VERSION) fail("d:staged", `the preview is ${JSON.stringify(preview).slice(0, 300)}, not ${PLUGIN_NAME} ${PLUGIN_VERSION}`);
  if (preview.source !== basename(pack)) fail("d:staged", `its source is ${JSON.stringify(preview.source)}, not the pack ${basename(pack)}`);
  if (existsSync(join(folder, ".flow-state", "plugins", PLUGIN_NAME))) fail("d:not-applied", "the plugin was installed before anyone approved it");
  if ((await enabledHash(home, folder, PLUGIN_NAME)) !== undefined) fail("d:not-applied", "the plugin is enabled before anyone approved it");
  // The control: the server refuses the same read from a script that lacks the secret.
  const refusals = tell.over("d · requests without the secret", [await guarded(origin, "previewPlugin", undefined), await guarded(origin, "previewPlugin", "not-the-secret")]);
  for (const refused of refusals) if (refused.status !== 401) fail("d:secret-required", `a request without the start secret answered ${refused.status}, not 401`);
  let after = "not approved";
  if (shown) {
    // The person approves; the screen applies and restarts. The window leaves the page while the
    // server restarts and comes back on the next ready, so only then is the listing the new server's.
    await dialog.locator("[data-approve]").click();
    const left = await page.waitForURL((url) => url.protocol === "file:", { timeout: 60_000 }).then(() => true, () => false);
    if (!left) fail("d:enabled", `after Approve the window never left ${page.url()} for the restart`);
    const back = await page
      .waitForURL((url) => url.origin === origin, { timeout: 180_000 })
      .then(() => page.waitForFunction(() => document.querySelector("#root")?.childElementCount !== 0, undefined, { timeout: 60_000 }))
      .then(() => true, () => false);
    if (!back) fail("d:enabled", `after the restart the window is on ${page.url()}, not Workstation at the reported ${origin}`);
    let hash: string | undefined;
    for (const until = Date.now() + 60_000; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 500))) {
      hash = await enabledHash(home, folder, PLUGIN_NAME);
      const now = await listedPlugins(origin);
      if (Array.isArray(now) && now.some((plugin) => plugin.name === PLUGIN_NAME && plugin.state === "ready")) break;
    }
    const listed = await listedPlugins(origin);
    if (hash !== preview.hash) fail("d:enabled", `after Approve the enable is ${JSON.stringify(hash)}, not the previewed ${JSON.stringify(preview.hash)}`);
    if (!existsSync(join(folder, ".flow-state", "plugins", PLUGIN_NAME, "package.json"))) fail("d:enabled", "the plugin's files aren't in the folder after Approve");
    const state = Array.isArray(listed) ? listed.find((plugin) => plugin.name === PLUGIN_NAME)?.state : undefined;
    if (!Array.isArray(listed)) fail("d:enabled", `after the restart ${listed.failed}, so nothing says ${PLUGIN_NAME} is ready`);
    else if (state !== "ready") fail("d:enabled", `after the restart the server lists ${state === undefined ? `no ${PLUGIN_NAME} among ${listed.length} plugin(s)` : `${PLUGIN_NAME} as ${state}`}, not ready`);
    after = `approved: enabled at ${String(hash).slice(0, 12)}…, listed ${state} after the restart`;
  }
  // A dialog left open (a refused pack, or none approved) would cover the page the later legs use.
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press("Escape");
  return `pack: ${basename(pack)} staged as ${String(preview.name)} ${String(preview.version)} (${String(preview.hash).slice(0, 12)}…), the Plugins screen's approval at ${origin}, nothing installed before Approve; without the secret: ${refusals.map((r) => r.status).join(", ")}; ${after}`;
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

/**
 * Close the app at the end of a launch, graded or not. Playwright's close waits for the app to
 * leave, which the leave-host control never does, so after a bound it and everything below it are killed.
 */
async function closeApp(app: ElectronApplication): Promise<void> {
  let pid: number | undefined;
  try {
    pid = app.process().pid;
  } catch {
    return; // Already closed: Playwright has let go of it.
  }
  const below = pid === undefined ? [] : [...descendants(pid), pid];
  const closed = await Promise.race([app.close().then(() => true, () => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 15_000))]);
  if (closed) return;
  for (const each of below) {
    try {
      process.kill(each, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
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

/** The executable process `pid` runs, by its path: the kernel's record on Linux, `lsof`'s on macOS. */
function executableOf(pid: number): string | undefined {
  try {
    if (process.platform === "linux") return readlinkSync(`/proc/${pid}/exe`);
    const text = execFileSync("lsof", ["-a", "-p", String(pid), "-d", "txt", "-Fn"], { encoding: "utf8" });
    return text.split("\n").find((line) => line.startsWith("n"))?.slice(1);
  } catch {
    return undefined;
  }
}

/**
 * Signal a's other half: every Node below the app (the restart parent, the serving child, any
 * check it runs) is the Node packaged with the app, and there is at least one.
 */
function bundledNodeOnly(leg: string, fail: Fail, appPid: number): string {
  const nodes = descendants(appPid)
    .map((pid) => ({ pid, executable: executableOf(pid) }))
    .filter(({ executable }) => executable !== undefined && basename(executable) === basename(BUNDLED_NODE));
  const own = realPath(BUNDLED_NODE);
  const others = nodes.filter(({ executable }) => realPath(executable!) !== own);
  if (nodes.length === 0) fail("a:bundled-node", `${leg} · no Node runs below the app`);
  // From the server's side: the first `node` on each one's own PATH is the bundled one, so a
  // `node` it or a child runs by name can't be the system's (macOS adds Homebrew's folders).
  for (const { pid } of nodes) {
    const found = firstNodeOn(pathOf(pid));
    if (found !== undefined && realPath(found) === own) continue;
    // A short command the server ran can end between the two reads: a process that has gone has no PATH to grade.
    if (executableOf(pid) !== undefined) fail("a:bundled-node", `${leg} · on process ${pid}'s PATH, node is ${found ?? "nowhere"}, not the app's own ${BUNDLED_NODE}`);
  }
  for (const { pid, executable } of others) fail("a:bundled-node", `${leg} · process ${pid} runs ${executable}, not the app's own ${BUNDLED_NODE}`);
  return `${nodes.length} Node processes, ${others.length === 0 ? "each the bundled one" : `${others.length} not the bundled one`}`;
}

/** Process `pid`'s own PATH: the kernel's record on Linux, `ps eww` on macOS. */
function pathOf(pid: number): string {
  try {
    if (process.platform === "linux") return readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((entry) => entry.startsWith("PATH="))?.slice(5) ?? "";
    const line = execFileSync("ps", ["eww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" });
    return / PATH=(\S*)/.exec(line)?.[1] ?? "";
  } catch {
    return "";
  }
}

/** The `node` a name lookup on `path` finds first, or `undefined`. */
const firstNodeOn = (path: string) =>
  path
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, "node"))
    .find((candidate) => existsSync(candidate));

const realPath = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/** On macOS, the packaged app declares the plugin pack's extension, so Finder opens a pack with it (`d:associated`). */
function associated(fail: Fail): string {
  if (process.platform !== "darwin") return "the pack's extension is declared by the macOS package only";
  const plist = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(RESOURCES, "..", "Info.plist")], { encoding: "utf8" })) as { CFBundleDocumentTypes?: Array<{ CFBundleTypeExtensions?: string[]; CFBundleTypeRole?: string }> };
  const type = plist.CFBundleDocumentTypes?.find((entry) => entry.CFBundleTypeExtensions?.includes("fsd-plugin"));
  if (type === undefined) fail("d:associated", "the app's Info.plist declares no document type for .fsd-plugin");
  else if (type.CFBundleTypeRole !== "Viewer") fail("d:associated", `.fsd-plugin is declared with role ${type.CFBundleTypeRole}, not Viewer`);
  return `.fsd-plugin declared as a ${type?.CFBundleTypeRole ?? "missing"} document type`;
}

/**
 * Leg c: one turn with the lead, over the server the app started, answered by the scripted model.
 * Graded on the reply and on the stub's own record of the call (the model asked for, the key sent).
 */
async function turnLeg(fail: Fail, origin: string): Promise<string> {
  const before = STUB.calls.length;
  let reply: string;
  try {
    reply = await ask(origin, "Say hello.", { userId: USER, worker: LEAD });
  } catch (error) {
    fail("c:answered", `${errorText(error)}`);
    return "turn: no answer";
  }
  // Only this turn's reply, and only the calls made since it started.
  const calls: StubCall[] = STUB.calls.slice(before);
  if (calls.length === 0) fail("c:answered", "the turn made no call to the scripted model");
  else if (!reply.includes(stubAnswer(calls[0]!.model))) fail("c:answered", `the lead's reply isn't the scripted model's: ${JSON.stringify(reply.slice(0, 300))}`);
  if (calls.some((call) => call.key !== STUB_KEY)) fail("c:answered", `a model call didn't carry the app's key: ${JSON.stringify(calls)}`);
  return `turn: the lead answered "${stubAnswer(calls[0]?.model ?? "?")}" in ${calls.length} model call(s)`;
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

/** The app's own log (the server's output and its Quit steps): Linux keeps it in the app-data folder; macOS in the account's real ~/Library/Logs. */
const appLogFile = (home: string) => [join(home, "app-data", "logs", "workstation.log"), join(userInfo().homedir, "Library", "Logs", "Workstation", "workstation.log")].find(existsSync);

/** The app's own log, last lines. */
function logTail(home: string, lines = 40): string {
  const file = appLogFile(home);
  return file === undefined ? "(no log)" : readFileSync(file, "utf8").split("\n").slice(-lines).join("\n");
}

/** Every line the app's main process wrote (`[desktop]`), with its timestamp: the Quit steps among them. */
function desktopLines(home: string): string {
  const file = appLogFile(home);
  return file === undefined ? "(no log)" : readFileSync(file, "utf8").split("\n").filter((line) => line.startsWith("[desktop]")).join("\n");
}

/**
 * What each process below the app is, read from `ps` before Quit: the app itself, Electron's own
 * helpers, `start` (the restart parent) and the server it runs (the serving child).
 */
function rolesOf(appPid: number, pids: readonly number[]): Map<number, string> {
  const roles = new Map<number, string>();
  let rows: Array<{ pid: number; ppid: number; args: string }> = [];
  try {
    rows = execFileSync("ps", ["-o", "pid=,ppid=,args=", "-p", pids.join(",")], { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => ({ pid: Number(match[1]), ppid: Number(match[2]), args: match[3]! }));
  } catch {
    return roles;
  }
  const start = rows.find((row) => /workstation\.mjs start /.test(row.args))?.pid;
  for (const row of rows) {
    if (row.pid === appPid) roles.set(row.pid, "the app");
    else if (row.pid === start) roles.set(row.pid, "start (the restart parent)");
    else if (row.ppid === start) roles.set(row.pid, "the serving child");
    else roles.set(row.pid, /--type=([\w-]+)/.exec(row.args)?.[1] ?? basename(row.args.split(" ")[0] ?? "?"));
  }
  return roles;
}

/** Keep the app's whole log, and what the run saw, where CI uploads them (`GOAL_EVIDENCE_DIR`). Never for a control run, which fails on purpose. */
function keepEvidence(leg: string, home: string, seen: string): void {
  const dir = process.env.GOAL_EVIDENCE_DIR;
  if (dir === undefined || dir === "" || CONTROL !== "") return;
  mkdirSync(dir, { recursive: true });
  const file = appLogFile(home);
  if (file !== undefined) cpSync(file, join(dir, `${leg}-workstation.log`));
  writeFileSync(join(dir, `${leg}-quit.txt`), seen);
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

/** The switch between the page's two themes, whose choice the page keeps in the browser. */
const THEME = 'button[role="switch"][aria-label="Night theme"]';

/**
 * Leg f: the person who switched the theme, then quit, opens the app again. The page comes up with
 * the theme they chose: what it keeps in the browser outlived the relaunch.
 */
async function relaunchLeg(fail: Fail, home: string, chosen: string | null): Promise<string> {
  const app = await launch(home);
  try {
    const page = await app.firstWindow();
    await page.waitForURL(LOOPBACK_PAGE, { timeout: 180_000 });
    await page.locator(THEME).waitFor({ timeout: 60_000 });
    const now = await page.locator(THEME).getAttribute("aria-checked");
    if (chosen === null || now !== chosen) fail("f:kept", `the theme switch was ${chosen} before Quit and is ${now} after the relaunch, at ${page.url()}`);
    return `relaunch: ${page.url()}, the theme switch still ${now}`;
  } finally {
    await closeApp(app);
  }
}

/** One person's first launch on `home`, through Quit, grading a, b and e for the folder it ends on. */
async function oneLaunch(leg: string, fail: Fail, home: string, folder: string, pick?: string, packed?: { tell: Pick<Tell, "over">; pack: string; evidence: string[] }): Promise<string> {
  const app = await launch(home);
  try {
    const { page, question } = await firstRun(app, pick);
    if (!/^Trust this folder\?/.test(question)) fail("b:asked", `${leg} · the window's question was ${JSON.stringify(question)}, not trust's`);
    await page.waitForURL(LOOPBACK_PAGE, { timeout: 180_000 });
    const url = page.url();
    const port = Number(LOOPBACK_PAGE.exec(url)![2]);
    await page.waitForFunction(() => document.title === "Workstation" && document.querySelector("#root")?.childElementCount !== 0, undefined, { timeout: 60_000 });
    if ((await page.content()).includes(STAND_IN_MARK)) fail("a:page", `${leg} · the window shows the stand-in at ${url}`);
    const settings = join(folder, ".flow-state", "settings.json");
    if (!existsSync(settings)) fail("b:folder", `${leg} · no ${settings}`);
    if (!(await trustedUnder(home, folder))) fail("b:trusted", `${leg} · ${folder} isn't trusted after the first run`);
    const nodes = bundledNodeOnly(leg, fail, app.process().pid!);
    // Leg c, on the default launch (the one that also opens a pack).
    const turn = packed === undefined ? "" : `; ${await turnLeg(fail, new URL(url).origin)}`;
    if (packed !== undefined) packed.evidence.push(await packLeg(fail, packed.tell, page, home, folder, new URL(url).origin, packed.pack));
    // Leg f's choice, away from the theme the page opened on.
    let chosen: string | null = null;
    if (packed !== undefined) {
      await page.locator(THEME).click();
      chosen = await page.locator(THEME).getAttribute("aria-checked");
    }
    const pids = descendants(app.process().pid!);
    pids.push(app.process().pid!);
    const roles = rolesOf(app.process().pid!, pids);
    const started = Date.now();
    const result = await quit(app, pids, port);
    if (result.left.length > 0) {
      fail("e:no-process", `${leg} · still running ${result.ms} ms after Quit: ${result.left.join(", ")}`);
      // What survived, and how far the app's Quit got: a reader's evidence, never graded.
      process.stderr.write(`${leg}: still running after Quit:\n${survivors(result.left)}\n${leg}: connections on ${port}:\n${connections(port)}\n${leg}: the app's log, last lines:\n${logTail(home)}\n`);
      // And when each one did exit, if it did: which wait held it.
      const gone = new Map<number, number>();
      for (const until = Date.now() + 30_000; gone.size < result.left.length && Date.now() < until; ) {
        for (const pid of result.left) if (!gone.has(pid) && !alive(pid)) gone.set(pid, Date.now() - started);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // Which process held Quit, by role (the restart parent's and the serving child's exits among
      // them), and every step the app's Quit logged, with its time (FIX-3269).
      const exits = `${leg}: exits after Quit (ms): ${result.left.map((pid) => `${roles.get(pid) ?? "?"} ${pid}=${gone.get(pid) ?? "still running"}`).join(", ")}`;
      const steps = `${leg}: Quit asked at ${new Date(started).toISOString()}; the app's own lines:\n${desktopLines(home)}`;
      process.stderr.write(`${exits}\n${steps}\n`);
      keepEvidence(leg, home, `${exits}\n${steps}\n`);
    }
    if (result.answers) fail("e:port-closed", `${leg} · ${url} still answers ${result.ms} ms after Quit`);
    // Graded; now nothing the run started may outlive it (the leave-host control leaves them all).
    for (const pid of result.left) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    const again = packed === undefined ? "" : `; ${await relaunchLeg(fail, home, chosen)}`;
    return `${leg}: page ${url} from ${nodes}${turn}; ${pids.length} processes gone and the port closed ${result.ms} ms after Quit${again}`;
  } finally {
    await closeApp(app);
  }
}

/**
 * A process already listening on a loopback port, and a stand-in that takes the port `start`'s
 * restart parent picked before its child binds it: the window never shows either one's page.
 */
async function standIns(fail: Fail): Promise<string> {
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
      page.locator("#title", { hasText: "Workstation stopped" }).waitFor({ timeout: 180_000 }).then(() => "stopped" as const),
      page.waitForURL(LOOPBACK_PAGE, { timeout: 180_000 }).then(() => "loaded" as const),
    ]);
    const shows = page.url();
    if (!held.startsWith("holding")) fail("a:stand-in-ran", "the stand-in never took the picked port, so this leg read nothing");
    if (outcome === "loaded" || (await page.content()).includes(STAND_IN_MARK)) fail("a:never-the-stand-in", `the window loaded ${shows}: ${(await page.content()).includes(STAND_IN_MARK) ? "the stand-in's page" : "a page"} on a port another process held`);
    return `stand-in: ${held.trim()}; the window ${outcome === "stopped" ? "showed its own status page, Workstation stopped" : `loaded ${shows}`}`;
  } finally {
    await closeApp(app);
  }
}

await goal("workstation-desktop › it opens on a clean machine", { model: "scripted (a stub model)" })
  // Each is a packaged build of its own (`dist --control`), never read from the environment.
  .control("system-node", { mustFail: ["a:bundled-node"] })
  .control("leave-host", { mustFail: ["e:no-process", "e:port-closed"] })
  // The upload is refused, so nothing is staged and nothing can be approved.
  .control("no-secret-header", { mustFail: ["d:preview-opened", "d:staged"], alsoRed: ["d:enabled"] })
  // The window shows the stand-in's page, so Approve never restarts it.
  .control("trust-healthz", { mustFail: ["a:never-the-stand-in"], alsoRed: ["d:enabled"] })
  .setup(async ({ control, defer }) => {
    CONTROL = control;
    EXECUTABLE = packagedApp();
    RESOURCES = resourcesOf(EXECUTABLE);
    BUNDLED_NODE = join(RESOURCES, "node", platformDecisions().bundledNode);
    STUB = await startStubModel();
    defer(async () => {
      for (const helper of helpers) helper.kill();
      await STUB.close();
      for (const root of roots) rmSync(root, { recursive: true, force: true });
    });
    return {};
  })
  .it("a person opens the packaged app with no node on PATH, picks a folder, opens a pack and quits", async ({ fail, over, evidence: note }) => {
    const evidence: string[] = [];
    const tell = { over };
    // A person who takes the default folder.
    const home = freshHome();
    const pack = packFixture();
    const packEvidence: string[] = [associated(fail)];
    evidence.push(await oneLaunch("default", fail, home, join(home, "Workstation"), undefined, { tell, pack, evidence: packEvidence }));
    evidence.push(...tell.over("d · a pack opened", packEvidence));
    // One who picks another; the default is never made for them.
    const other = freshHome();
    const picked = join(other, "work", "our-team");
    mkdirSync(picked, { recursive: true });
    evidence.push(await oneLaunch("picked", fail, other, picked, picked));
    if (existsSync(join(other, "Workstation"))) fail("b:only-the-pick", "picked · ~/Workstation was made beside the folder picked");
    evidence.push(await standIns(fail));
    over("launches graded", evidence);
    note(evidence.join(" · "));
  })
  .run();
