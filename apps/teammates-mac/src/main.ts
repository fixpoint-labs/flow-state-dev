/**
 * Teammates for macOS: the main process. It runs the same `teammates start` npm users run, on the
 * Node bundled with the app, against the app folder in `~/Library/Application Support/Teammates`, and
 * shows its page in a window.
 *
 * - **First run.** With no app folder yet, a window asks for a model key and a working folder, makes
 *   the folder, then shows each coding agent's readiness and which one the team codes with
 *   (`first-run.ts`). Teammates starts once that window is done.
 * - **The window** shows the page once the server is up, and the app's own status page while it
 *   starts or if it stops. Links off the page open in the browser.
 * - **The menu**: Settings and Kits open those screens in the page, *Install Kit…* and a
 *   `.teammates-kit` opened from Finder hand the file to the page's Kits screen, which shows what it
 *   adds before anything is installed. *Open App Folder*, *Show Logs* and *Restart Teammates*.
 * - **`--self-check`** runs all of it with no person: the first run filled in, the page drawn, a kit
 *   file opened, then quits with `self-check: ok`. CI runs it on the built app.
 */
// Spec: FIX-3151 DECISIONS.md D9.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { errorText } from "@flow-state-dev/contracts/helpers";
import { agentReadiness, applySetup, chooseHarness, needsFirstRun, otherProblems, runDoctor, setupChoices, type SetupAnswers } from "./first-run.ts";
import { PAGE, SHELL } from "./ipc.ts";
import { FALLBACK_PATH, joinPaths, loginShellPath } from "./login-path.ts";
import { APP_FOLDER_VARIABLE, appPaths } from "./paths.ts";
import { TeammatesServer, type ServerState } from "./server-process.ts";

/** This app's folder: `dist/..`, inside `app.asar` when packaged. */
const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PRELOAD = join(APP_ROOT, "dist", "preload.cjs");
const PAGES = join(APP_ROOT, "pages");
const KIT_EXTENSION = ".teammates-kit";
const SELF_CHECK = process.argv.includes("--self-check");

/** The page's colors before it draws, so a window never flashes white in the dark. */
const BACKGROUND = { light: "#f7f5ef", dark: "#0c0b0a" };

const paths = appPaths({
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  appData: app.getPath("appData"),
  logs: app.getPath("logs"),
  appRoot: APP_ROOT,
  env: process.env,
  devNode: process.env.npm_node_execpath ?? "node",
});
const LOG_FILE = join(paths.logsDir, "teammates.log");
// The window's own storage goes beside the app folder, never in it: `init` wants the folder empty.
app.setPath("userData", paths.windowDataDir);

/** What the app remembers between launches: the window's size and place, and the port the page was on. */
interface WindowMemory {
  bounds?: { x: number; y: number; width: number; height: number };
  port?: number;
}
const MEMORY_FILE = join(paths.windowDataDir, "window.json");
function remembered(): WindowMemory {
  try {
    return JSON.parse(readFileSync(MEMORY_FILE, "utf8")) as WindowMemory;
  } catch {
    return {};
  }
}
function remember(change: WindowMemory): void {
  mkdirSync(paths.windowDataDir, { recursive: true });
  writeFileSync(MEMORY_FILE, `${JSON.stringify({ ...remembered(), ...change })}\n`);
}

/** Files opened from Finder or picked with Install Kit…, and screens the menu asked for, until the page is up. */
const forPage: Array<{ channel: string; args: () => unknown[] }> = [];
let mainWindow: BrowserWindow | undefined;
let setupWindow: BrowserWindow | undefined;
let server: TeammatesServer | undefined;
let serverEnv: NodeJS.ProcessEnv = process.env;
let pageOrigin: string | undefined;
let pageUp = false;
let quitting = false;

// A file opened before the app is ready arrives here too, so this is set before anything waits.
app.on("open-file", (event, file) => {
  event.preventDefault();
  offerKit(file);
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => focusWindow());
  void app.whenReady().then(start);
}

async function start(): Promise<void> {
  if (SELF_CHECK && process.env[APP_FOLDER_VARIABLE] === undefined) {
    process.stderr.write(`self-check: set ${APP_FOLDER_VARIABLE} to a folder it may make; it never touches yours.\n`);
    app.exit(2);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate()));
  registerShellHandlers();
  const loginPath = process.platform === "darwin" ? await loginShellPath(process.env.SHELL || "/bin/zsh") : undefined;
  serverEnv = serverEnvironment(loginPath);
  if (SELF_CHECK) void selfCheck();
  if (needsFirstRun(paths.appDir)) openSetup();
  else void runServer();
}

/** The server's environment: the person's PATH (with the bundled Node first), and nothing of Electron's. */
function serverEnvironment(loginPath: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) if (!name.startsWith("ELECTRON_") && !name.startsWith("CHROME_")) env[name] = value;
  env.PATH = joinPaths(paths.nodeBinDir, loginPath, process.env.PATH, FALLBACK_PATH);
  return env;
}

// --- Windows ---------------------------------------------------------------------------------------

function background(): string {
  return nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light;
}

function openSetup(): void {
  setupWindow = new BrowserWindow({
    width: 620,
    height: 720,
    minWidth: 520,
    minHeight: 600,
    title: "Set up Teammates",
    show: false,
    backgroundColor: background(),
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true },
  });
  guardNavigation(setupWindow);
  setupWindow.once("ready-to-show", () => setupWindow?.show());
  setupWindow.on("closed", () => {
    setupWindow = undefined;
    // Closed before Finish (which starts the server first), at any step: a cancelled first run, so the
    // app goes rather than stay in the Dock with no server. The next launch starts with what was saved.
    if (!quitting && server === undefined) app.quit();
  });
  void setupWindow.loadFile(join(PAGES, "setup.html"));
}

function openMain(): BrowserWindow {
  if (mainWindow !== undefined) return mainWindow;
  const { bounds } = remembered();
  const window = new BrowserWindow({
    width: bounds?.width ?? 1280,
    height: bounds?.height ?? 840,
    ...(bounds === undefined ? {} : { x: bounds.x, y: bounds.y }),
    minWidth: 900,
    minHeight: 600,
    title: "Teammates",
    show: false,
    backgroundColor: background(),
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, spellcheck: true },
  });
  mainWindow = window;
  guardNavigation(window);
  window.once("ready-to-show", () => window.show());
  window.on("close", () => remember({ bounds: window.getNormalBounds() }));
  window.on("closed", () => {
    mainWindow = undefined;
    pageUp = false;
  });
  window.webContents.on("did-finish-load", () => {
    pageUp = pageOrigin !== undefined && window.webContents.getURL().startsWith(pageOrigin);
    if (pageUp) flushToPage();
  });
  showState(server?.state ?? { status: "starting" });
  return window;
}

function focusWindow(): void {
  const window = setupWindow ?? mainWindow ?? (needsFirstRun(paths.appDir) ? undefined : openMain());
  if (window === undefined) return openSetup();
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** Only the page's own origin and the app's pages load in a window; any other link opens in the browser. */
function guardNavigation(window: BrowserWindow): void {
  const allowed = (url: string) => (pageOrigin !== undefined && url.startsWith(pageOrigin)) || url.startsWith(pathToFileURL(PAGES).href);
  const external = (url: string) => {
    if (/^(https?|mailto):/.test(url)) void shell.openExternal(url);
  };
  window.webContents.on("will-navigate", (event, url) => {
    if (allowed(url)) return;
    event.preventDefault();
    external(url);
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (pageOrigin !== undefined && url.startsWith(pageOrigin)) {
      return { action: "allow", overrideBrowserWindowOptions: { backgroundColor: background(), webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true } } };
    }
    external(url);
    return { action: "deny" };
  });
}

/** The main window shows the page once the server is up, and the app's status page otherwise. */
function showState(state: ServerState): void {
  for (const window of BrowserWindow.getAllWindows()) if (window.webContents.getURL().startsWith("file:")) window.webContents.send(SHELL.state, state);
  const window = mainWindow;
  if (window === undefined) return;
  if (state.status === "ready") {
    pageOrigin = new URL(state.url).origin;
    // A restart from the page comes back on the same address, and the page reconnects on its own.
    if (!window.webContents.getURL().startsWith(pageOrigin)) void window.loadURL(state.url);
  } else if (state.status === "starting" || state.status === "failed") {
    if (!window.webContents.getURL().endsWith("status.html")) void window.loadFile(join(PAGES, "status.html"));
  }
}

// --- The server ------------------------------------------------------------------------------------

async function runServer(): Promise<void> {
  server ??= new TeammatesServer({
    node: paths.node,
    teammates: paths.teammates,
    appDir: paths.appDir,
    logFile: LOG_FILE,
    env: serverEnv,
    ...(remembered().port === undefined ? {} : { preferredPort: remembered().port }),
    onChange: showState,
  });
  openMain();
  try {
    await (server.state.status === "stopped" || server.state.status === "failed" ? server.start() : server.restart());
    if (server.port !== undefined) remember({ port: server.port });
  } catch {
    // The status page shows why, from the server's state.
  }
}

// --- The page --------------------------------------------------------------------------------------

/** Send to the page now if it is up, or once it is. */
function toPage(channel: string, args: () => unknown[]): void {
  forPage.push({ channel, args });
  if (pageUp) flushToPage();
  else if (app.isReady() && !needsFirstRun(paths.appDir)) focusWindow();
}

function flushToPage(): void {
  const window = mainWindow;
  if (window === undefined) return;
  for (const { channel, args } of forPage.splice(0)) {
    try {
      window.webContents.send(channel, ...args());
    } catch (error) {
      void dialog.showMessageBox(window, { type: "warning", message: "Teammates couldn't open that file.", detail: String(error) });
    }
  }
  window.show();
}

/** Hand a `.teammates-kit` to the page's Kits screen: it shows what the kit adds, and installs only when asked. */
function offerKit(file: string): void {
  if (!file.endsWith(KIT_EXTENSION)) {
    void dialog.showMessageBox({ type: "info", message: `${basename(file)} isn't a Teammates kit.`, detail: `Teammates opens ${KIT_EXTENSION} files.` });
    return;
  }
  toPage(PAGE.kitFile, () => [basename(file), new Uint8Array(readFileSync(file))]);
}

function openScreen(screen: "settings" | "kits"): void {
  toPage(PAGE.openScreen, () => [screen]);
}

async function pickKit(): Promise<void> {
  const picked = await dialog.showOpenDialog({ title: "Install a kit", properties: ["openFile", "multiSelections"], filters: [{ name: "Teammates kit", extensions: [KIT_EXTENSION.slice(1)] }] });
  for (const file of picked.filePaths) offerKit(file);
}

// --- The menu --------------------------------------------------------------------------------------

function menuTemplate(): MenuItemConstructorOptions[] {
  const ready = () => !needsFirstRun(paths.appDir);
  return [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { id: "settings", label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => ready() && openScreen("settings") },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { id: "install-kit", label: "Install Kit…", accelerator: "CmdOrCtrl+O", click: () => ready() && void pickKit() },
        { id: "kits", label: "Kits", accelerator: "CmdOrCtrl+Shift+K", click: () => ready() && openScreen("kits") },
        { type: "separator" },
        { id: "open-folder", label: "Open App Folder", click: () => void shell.openPath(paths.appDir) },
        { id: "show-logs", label: "Show Logs", click: () => showLogs() },
        { type: "separator" },
        { id: "restart", label: "Restart Teammates", accelerator: "CmdOrCtrl+Shift+R", click: () => ready() && void runServer() },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
}

function showLogs(): void {
  if (existsSync(LOG_FILE)) void shell.openPath(LOG_FILE);
  else void shell.openPath(paths.logsDir);
}

// --- The app's own pages ---------------------------------------------------------------------------

/** A `shell:` message only from the app's own pages, never from the Teammates page or a kit's screen in it. */
function fromShell(event: IpcMainInvokeEvent): void {
  if (!(event.senderFrame?.url ?? "").startsWith(pathToFileURL(PAGES).href)) throw new Error("Not from Teammates' own pages.");
}

function registerShellHandlers(): void {
  const handle = (channel: string, run: (...args: never[]) => unknown) =>
    ipcMain.handle(channel, (event, ...args) => {
      fromShell(event);
      return run(...(args as never[]));
    });
  handle(SHELL.choices, () => setupChoices());
  handle(SHELL.chooseFolder, async () => {
    const picked = await dialog.showOpenDialog(setupWindow ?? mainWindow!, { title: "The folder the team works in", buttonLabel: "Choose", properties: ["openDirectory", "createDirectory"] });
    return picked.canceled ? undefined : picked.filePaths[0];
  });
  handle(SHELL.apply, (answers: SetupAnswers) => {
    try {
      applySetup(paths.appDir, answers, serverEnv);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: errorText(error) };
    }
  });
  handle(SHELL.check, async () => {
    try {
      const checks = await runDoctor(paths.node, paths.teammates, paths.appDir, serverEnv);
      const settings = JSON.parse(readFileSync(join(paths.appDir, "teammates.json"), "utf8")) as { harness?: string };
      return { agents: agentReadiness(checks), problems: otherProblems(checks), harness: settings.harness ?? null };
    } catch (error) {
      return { error: errorText(error) };
    }
  });
  handle(SHELL.finish, (harness: string) => {
    try {
      chooseHarness(paths.appDir, harness, serverEnv);
    } catch (error) {
      return { ok: false, message: errorText(error) };
    }
    void runServer();
    setupWindow?.close();
    return { ok: true };
  });
  handle(SHELL.status, () => ({ state: server?.state ?? { status: "starting" }, appDir: paths.appDir, logFile: LOG_FILE }));
  handle(SHELL.retry, () => void runServer());
  handle(SHELL.showLogs, () => showLogs());
  handle(SHELL.openFolder, () => void shell.openPath(paths.appDir));
}

// --- Leaving ---------------------------------------------------------------------------------------

app.on("window-all-closed", () => {
  // On a Mac the app stays in the Dock with Teammates running; elsewhere (a checkout on Linux) it goes.
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => focusWindow());
app.on("before-quit", (event) => {
  if (quitting) return;
  quitting = true;
  if (mainWindow !== undefined) remember({ bounds: mainWindow.getNormalBounds() });
  if (server === undefined) return;
  event.preventDefault();
  void server.stop().finally(() => app.quit());
});

// --- The self-check --------------------------------------------------------------------------------

/** Wait until `test` is true, or fail naming `what`. */
async function until(what: string, test: () => boolean | Promise<boolean>, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // A test that throws has failed for good; one whose promise rejects just isn't there yet.
    const ready = test();
    try {
      if (await ready) return;
    } catch {
      // Not there yet: a window loading, a page between reads.
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Run JavaScript in `window`'s page and return what it returns. */
const inPage = <T>(window: BrowserWindow | undefined, script: string) => (window === undefined ? Promise.reject(new Error("no window")) : (window.webContents.executeJavaScript(script, true) as Promise<T>));

async function selfCheck(): Promise<void> {
  const say = (line: string) => process.stdout.write(`self-check: ${line}\n`);
  try {
    if (needsFirstRun(paths.appDir)) {
      await until("the setup window", () => inPage<boolean>(setupWindow, `!!document.querySelector("#setup-form select[name=key]")`));
      await inPage(setupWindow, `(() => { const f = document.querySelector("#setup-form"); f.elements.key.value = "OPENAI_API_KEY"; f.elements.value.value = "sk-self-check"; f.requestSubmit(); return true; })()`);
      await until("the coding agents", () => inPage<boolean>(setupWindow, `document.querySelectorAll("#agents input[name=harness]").length === 3`));
      say("first run made the app folder and checked the coding agents");
      await inPage(setupWindow, `(() => { document.querySelector("#agents input[value=claude-code]").click(); document.querySelector("#open").click(); return true; })()`);
      const env = readFileSync(join(paths.appDir, ".env.local"), "utf8");
      if (!/^OPENAI_API_KEY=sk-self-check$/m.test(env)) throw new Error(".env.local doesn't hold the key the first run was given");
      const settings = JSON.parse(readFileSync(join(paths.appDir, "teammates.json"), "utf8")) as { harness?: string };
      if (settings.harness !== "claude-code") throw new Error(`teammates.json's harness is ${settings.harness}, not the one picked`);
    }
    await until("the page", () => {
      // A server that stopped won't come up: say why now, not at the timeout.
      if (server?.state.status === "failed") throw new Error(server.state.message);
      return pageUp && inPage<boolean>(mainWindow, `!!document.querySelector('[aria-label="Workers"]')`);
    });
    say(`the page is up at ${pageOrigin}`);
    openScreen("settings");
    await until("the Settings screen", () => inPage<boolean>(mainWindow, `new URLSearchParams(location.search).get("screen") === "settings" && !!document.querySelector('main[aria-label="Settings"]')`));
    say("the menu's Settings opened the Settings screen");
    const kit = process.env.TEAMMATES_SELF_CHECK_KIT;
    if (kit !== undefined) {
      offerKit(kit);
      const name = basename(kit).replace(/-\d[^-]*\.teammates-kit$/, "");
      const review = JSON.stringify(`[aria-label="Install ${name}?"]`);
      await until(`the Kits screen asking to install ${name}`, () => inPage<boolean>(mainWindow, `new URLSearchParams(location.search).get("screen") === "kits" && !!document.querySelector(${review})`));
      if (existsSync(join(paths.appDir, "kits", name))) throw new Error(`${name} was installed before Install was pressed`);
      await inPage(mainWindow, `(() => { [...document.querySelector(${review}).querySelectorAll("button")].find((b) => b.textContent.trim() === "Install").click(); return true; })()`);
      await until(`${name} installed`, () => inPage<boolean>(mainWindow, `!!document.querySelector(${JSON.stringify(`article[data-kit="${name}"]`)})`));
      if (!existsSync(join(paths.appDir, "kits", name, "kit.json"))) throw new Error(`the page shows ${name} installed, but kits/${name} has no kit.json`);
      say(`a kit file opened went to the Kits screen, asked first, and installed ${name}`);
    }
    say("ok");
    await server?.stop();
    app.exit(0);
  } catch (error) {
    process.stderr.write(`self-check: failed: ${errorText(error)}\n`);
    if (server?.state.status === "failed") process.stderr.write(`${server.state.log}\n`);
    await server?.stop();
    app.exit(1);
  }
}
