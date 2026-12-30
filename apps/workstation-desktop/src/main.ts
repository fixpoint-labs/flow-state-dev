/**
 * Workstation's desktop app: the main process. A window over the one command every route runs,
 * `flow-state start`, on the team folder the command opens by default, `~/Workstation`.
 *
 * - **First run** asks only for the folder and trust's one question: it runs `flow-state init` over
 *   the launcher channel and puts the question `init` sends. Then Workstation opens, on its Settings
 *   screen while no key is set. Keys and coding agents are Settings', never this window's.
 * - **The window** loads only the loopback page `start` reports, after its server's listen, and
 *   leaves it for the app's own status page whenever that server can stop answering: a restart, an
 *   exit, the channel closing. Links off the page open in the browser.
 * - **Quit** closes the launcher channel; `start` stops its server and exits. A window that crashes
 *   closes the channel too.
 *
 * Platform-neutral: every per-OS decision is a row in `platform.ts`.
 */
// Spec: specs/issues/FIX-3156/ (slice 1: the window, first run and the stop).
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from "electron";
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, type WriteStream } from "node:fs";
import { PLUGIN_MAX_BYTES } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GOAL_CONTROL } from "./control.ts";
import { DEFAULT_FOLDER } from "./default-folder.ts";
import { badgeCount } from "./dock-badge.ts";
import { willNavigate } from "./navigation.ts";
import { PACK_EXTENSION, packName, packPath, packsInArgv, picked } from "./packs.ts";
import { platformDecisions } from "./platform.ts";
import { pluginsAddress, restartRequest } from "./menu.ts";
import { nodeFirstOnPath, serverCommand } from "./server-command.ts";
import { initFolder, launchEnv, startServer, type RunningServer, type ServerState } from "./server.ts";
import { memoryIn, rememberFolder, rememberPort } from "./memory.ts";
import { PAGE_PACK, SHELL, type FirstRunStep } from "./shell.ts";
import { withStartSecretHeader, type GrantedSecret } from "./start-secret.ts";
import { pageOnOpen } from "./window-page.ts";

/** This app's folder: `dist/..`. */
const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PRELOAD = join(APP_ROOT, "dist", "preload.cjs");
const PAGES = join(APP_ROOT, "pages");
const PAGES_URL = pathToFileURL(PAGES).href;
const BACKGROUND = { light: "#f7f5ef", dark: "#0c0b0a" };

const platform = platformDecisions();
// The window's own browser data stays where Electron puts it per OS, never in the team folder (D2).
const memoryFile = () => join(app.getPath("userData"), "desktop.json");
const logFile = () => join(app.getPath("logs"), "workstation.log");

/** The Node and `flow-state` command the server runs on: the packaged app's own, or a checkout's. */
const serverRun = () => serverCommand({ packaged: app.isPackaged, resources: process.resourcesPath, appRoot: APP_ROOT, control: GOAL_CONTROL, env: process.env, decisions: platform });

/** Where the app kept it under its old name, "Teammates": read until this one has a file of its own. */
const formerMemoryFile = () => join(app.getPath("appData"), "Teammates", "desktop.json");

/** The folder this app opened last, or `undefined` before the first run finished. */
function rememberedFolder(): string | undefined {
  return memoryIn(memoryFile()).folder ?? memoryIn(formerMemoryFile()).folder;
}

/** `~` and `~/…` as the home folder. */
const expand = (folder: string) => (folder === "~" ? homedir() : folder.startsWith("~/") ? join(homedir(), folder.slice(2)) : folder);

let window: BrowserWindow | undefined;
let server: RunningServer | undefined;
let serverState: ServerState = { status: "starting" };
/** The origin of the page `start` last reported; cleared whenever its server can stop answering. */
let pageOrigin: string | undefined;
let folder: string | undefined;
let step: FirstRunStep = { step: "folder", folder: expand(DEFAULT_FOLDER) };
let answerTrust: ((yes: boolean) => void) | undefined;
let quitting = false;
/** The start secret `ready` reported, for its page's origin only; `undefined` while no page is ready. */
let granted: GrantedSecret | undefined;
/** Packs opened or dropped, by path, until the page is up to take them. */
const packs: string[] = [];

// A pack opened from the OS: macOS hands it here (before the app is ready, too), the others in argv.
app.on("open-file", (event, path) => {
  event.preventDefault();
  openPack(path);
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, argv) => {
    showWindow();
    for (const path of packsInArgv(argv.slice(1))) openPack(path);
  });
  void app.whenReady().then(launch);
}

async function launch(): Promise<void> {
  openLog();
  // The secret goes on requests to the page's own origin only, added here: the page never reads it.
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) =>
    callback({ requestHeaders: withStartSecretHeader(details.url, details.requestHeaders, GOAL_CONTROL === "no-secret-header" ? undefined : granted) }),
  );
  for (const path of packsInArgv(process.argv.slice(1))) openPack(path);
  Menu.setApplicationMenu(Menu.buildFromTemplate(menu()));
  registerShell();
  folder = rememberedFolder();
  showWindow();
  if (folder !== undefined) void runServer();
}

function env(): NodeJS.ProcessEnv {
  return launchEnv(process.env, platform.toolPaths, delimiter, nodeFirstOnPath(serverRun(), app.isPackaged));
}

/** The app's log: the server's output and Quit's steps, appended through one stream opened at launch. */
let logStream: WriteStream | undefined;

function openLog(): void {
  try {
    mkdirSync(dirname(logFile()), { recursive: true });
    logStream = createWriteStream(logFile(), { flags: "a" });
    // A log that can't be written never stops the app.
    logStream.on("error", () => (logStream = undefined));
  } catch {
    logStream = undefined;
  }
}

function log(text: string): void {
  logStream?.write(text);
}

// --- The window ------------------------------------------------------------------------------------

function showWindow(): BrowserWindow {
  if (window !== undefined) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return window;
  }
  const opened = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: "Workstation",
    backgroundColor: nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light,
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window = opened;
  guard(opened);
  opened.webContents.on("did-finish-load", () => sendPacks());
  // The page counts the teammates that have something for you in its title; the Dock shows it too.
  opened.on("page-title-updated", (_event, title) => app.setBadgeCount(badgeCount(title)));
  opened.on("closed", () => {
    window = undefined;
    app.setBadgeCount(0);
  });
  const page = pageOnOpen({ serverReady: serverState.status === "ready", folderSet: folder !== undefined });
  if (page === "workstation" && serverState.status === "ready") void opened.loadURL(serverState.url);
  else if (page !== "workstation") showPage(page);
  return opened;
}

/** Only the reported page's origin and the app's own pages load; any other link opens in the browser. */
function guard(target: BrowserWindow): void {
  const allowed = (url: string) => (pageOrigin !== undefined && new URL(url).origin === pageOrigin) || url.startsWith(PAGES_URL);
  const outside = (url: string) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
  };
  // A file is never loaded; a pack dropped on the window is opened as a pack instead.
  target.webContents.on("will-navigate", (event, url) => willNavigate(event, url, { allowed, pack: openPack, outside }));
  target.webContents.on("will-redirect", (event, url) => {
    if (!allowed(url)) event.preventDefault();
  });
  target.webContents.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: "deny" };
  });
}

function showPage(page: "first-run.html" | "status.html"): void {
  const target = window;
  if (target === undefined) return;
  if (target.webContents.getURL() === `${PAGES_URL}/${page}`) return void sendShell();
  void target.loadFile(join(PAGES, page));
}

/** Tell the app's own pages where things stand. */
function sendShell(): void {
  for (const open of BrowserWindow.getAllWindows()) {
    if (open.webContents.getURL().startsWith(PAGES_URL)) open.webContents.send(SHELL.state, { step, server: serverState, folder: folder ?? null });
  }
}

// --- The server ------------------------------------------------------------------------------------

function onServer(state: ServerState, startSecret?: string): void {
  serverState = state;
  granted = state.status === "ready" && startSecret !== undefined ? { origin: state.origin, secret: startSecret } : undefined;
  if (state.status === "ready") {
    pageOrigin = state.origin;
    keepAddress(state.origin);
    if (window !== undefined && new URL(window.webContents.getURL() || "about:blank").origin !== state.origin) void window.loadURL(state.url);
  } else {
    // The server can stop answering: leave its page, so nothing it sends reaches whoever takes the port.
    pageOrigin = undefined;
    if (!quitting) showPage("status.html");
  }
  sendShell();
}

/** Keep the page's port for the next launch, so what the page remembers is still there. */
function keepAddress(origin: string): void {
  if (folder === undefined) return;
  try {
    rememberPort(memoryFile(), folder, Number(new URL(origin).port));
  } catch (error) {
    log(`[desktop] ${new Date().toISOString()} the page's address wasn't kept: ${errorText(error)}\n`);
  }
}

async function runServer(): Promise<void> {
  if (folder === undefined) return;
  await server?.stop();
  serverState = { status: "starting" };
  showPage("status.html");
  try {
    server = await startServer({ ...serverRun(), folder, ports: memoryIn(memoryFile()).ports, env: env(), onOutput: log, onChange: onServer });
  } catch (error) {
    onServer({ status: "stopped", code: null, log: String(error) });
  }
}

// --- Plugin packs ----------------------------------------------------------------------------------

/** Take a pack the person opened or dropped: it goes to the page once the page is up. Every way in comes here. */
function openPack(path: string): void {
  if (packPath(path) === undefined) return;
  log(`[desktop] ${new Date().toISOString()} pack opened: ${packName(path)}\n`);
  packs.push(path);
  if (app.isReady()) showWindow();
  sendPacks();
}

/**
 * Hand each waiting pack to the page, as its file name and bytes, over the one receive-only bridge
 * (the page sends it on to the upload route; the Plugins screen's preview then asks the person).
 * Only to the reported page, once it has loaded; a pack the app can't read is said here.
 */
function sendPacks(): void {
  const target = window;
  if (packs.length === 0 || target === undefined || target.webContents.isLoading() || reportedPageOrigin(target) === undefined) return;
  for (const path of packs.splice(0)) {
    const name = packName(path);
    try {
      // Refused before it is read: the upload route takes no more, and the file is never all in memory.
      if (statSync(path).size > PLUGIN_MAX_BYTES) throw new Error(`a plugin pack is at most ${PLUGIN_MAX_BYTES / 1024 / 1024} MB, and this one is larger`);
      target.webContents.send(PAGE_PACK, name, new Uint8Array(readFileSync(path)));
      log(`[desktop] ${new Date().toISOString()} pack sent to the page: ${name}\n`);
    } catch (error) {
      void dialog.showMessageBox(target, { type: "warning", message: `Workstation can't install ${name}.`, detail: errorText(error) });
    }
  }
  target.show();
}

async function pickPack(): Promise<void> {
  // The filter takes the extension without its dot; `slice(1)` keeps all of it, where `split(".").pop()` keeps only the last part.
  const chosen = await dialog.showOpenDialog({ title: "Install a plugin", properties: ["openFile"], filters: [{ name: "Plugin pack", extensions: [PACK_EXTENSION.slice(1)] }] });
  for (const path of chosen.filePaths) {
    const pick = picked(path);
    if ("pack" in pick) openPack(pick.pack);
    else void dialog.showMessageBox({ type: "warning", message: pick.refusal });
  }
}

// --- First run -------------------------------------------------------------------------------------

async function firstRun(chosen: string): Promise<void> {
  step = { step: "working", folder: chosen };
  sendShell();
  const result = await initFolder({
    ...serverRun(),
    folder: chosen,
    env: env(),
    onOutput: log,
    putQuestion: (question, said) =>
      new Promise<boolean>((resolve) => {
        answerTrust = resolve;
        step = { step: "trust", folder: chosen, question, said: [...said] };
        sendShell();
      }),
  });
  answerTrust = undefined;
  if (result.code !== 0) {
    step = { step: "failed", folder: chosen, log: result.log };
    return sendShell();
  }
  folder = chosen;
  rememberFolder(memoryFile(), chosen);
  await runServer();
}

/** A `shell:` message only from the app's own pages, never from the Workstation page. */
function fromShell(event: IpcMainInvokeEvent): void {
  if (!(event.senderFrame?.url ?? "").startsWith(PAGES_URL)) throw new Error("Not from Workstation's own pages.");
}

function registerShell(): void {
  const handle = (channel: string, run: (...args: never[]) => unknown) =>
    ipcMain.handle(channel, (event, ...args) => {
      fromShell(event);
      return run(...(args as never[]));
    });
  handle(SHELL.current, () => ({ step, server: serverState, folder: folder ?? null }));
  handle(SHELL.chooseFolder, async () => {
    const picked = await dialog.showOpenDialog(window!, { title: "The folder your team lives in", buttonLabel: "Choose", properties: ["openDirectory", "createDirectory"] });
    if (picked.canceled || picked.filePaths[0] === undefined) return;
    step = { step: "folder", folder: picked.filePaths[0] };
    sendShell();
  });
  handle(SHELL.useFolder, () => {
    if (step.step === "folder" || step.step === "failed") void firstRun(step.folder);
  });
  handle(SHELL.answerTrust, (yes: boolean) => {
    if (step.step !== "trust") return;
    step = { step: "working", folder: step.folder };
    sendShell();
    answerTrust?.(yes === true);
  });
  handle(SHELL.startAgain, () => void runServer());
  handle(SHELL.showLogs, () => void shell.openPath(existsSync(logFile()) ? logFile() : app.getPath("logs")));
  handle(SHELL.openFolder, () => void shell.openPath(folder ?? step.folder));
}

// --- The menu --------------------------------------------------------------------------------------

/** The menu's Plugins: the reported page, at Settings' Plugins section. Nothing while no page is up. */
function openPlugins(): void {
  const target = window;
  if (target === undefined || reportedPageOrigin(target) === undefined) return;
  showWindow();
  void target.loadURL(pluginsAddress(target.webContents.getURL()));
}

/** The reported page's origin while `target` shows that page; `undefined` on any other page, or before one is reported. */
function reportedPageOrigin(target: BrowserWindow): string | undefined {
  if (pageOrigin === undefined) return undefined;
  try {
    return new URL(target.webContents.getURL()).origin === pageOrigin ? pageOrigin : undefined;
  } catch {
    return undefined;
  }
}

/** The menu's Restart: the app's own restart, asked of the server the window shows. Nothing while none is up. */
async function restartWorkstation(): Promise<void> {
  const secret = granted;
  if (secret === undefined) return;
  const { url, init } = restartRequest(secret.origin, secret.secret);
  try {
    const answer = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    if (!answer.ok) throw new Error(`the server answered ${answer.status}`);
  } catch (error) {
    const target = window;
    const message = { type: "warning" as const, message: "Workstation didn't restart.", detail: errorText(error) };
    void (target === undefined ? dialog.showMessageBox(message) : dialog.showMessageBox(target, message));
  }
}

function menu(): MenuItemConstructorOptions[] {
  return [
    ...(process.platform === "darwin" ? [{ role: "appMenu" } as MenuItemConstructorOptions] : []),
    {
      label: "File",
      submenu: [
        { label: "Install Plugin…", accelerator: "CmdOrCtrl+O", click: () => void pickPack() },
        { label: "Plugins", click: () => openPlugins() },
        { type: "separator" },
        { label: "Restart Workstation", click: () => void restartWorkstation() },
        { type: "separator" },
        { label: "Open Team Folder", click: () => void shell.openPath(folder ?? step.folder) },
        { label: "Show Logs", click: () => void shell.openPath(existsSync(logFile()) ? logFile() : app.getPath("logs")) },
        { type: "separator" },
        process.platform === "darwin" ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
}

// --- Leaving ---------------------------------------------------------------------------------------

app.on("window-all-closed", () => {
  if (!platform.staysOpenWithNoWindow) app.quit();
});
app.on("activate", () => void showWindow());
app.on("before-quit", (event) => {
  // The goal's leave-host control: Quit closes the window only, and the app and its server stay.
  if (GOAL_CONTROL === "leave-host") {
    event.preventDefault();
    for (const open of BrowserWindow.getAllWindows()) open.destroy();
    return;
  }
  if (quitting) return;
  quitting = true;
  answerTrust?.(false);
  if (server === undefined) return;
  event.preventDefault();
  // Leave the page and close every connection the window holds to the server first: an open one
  // holds the server's drain. Then close the launcher channel: `start` stops its server, and the
  // app leaves once it has exited.
  const target = window;
  const step = (what: string) => log(`[desktop] ${new Date().toISOString()} quit: ${what}\n`);
  step("leaving the page");
  const left = pageOrigin !== undefined && target !== undefined ? target.loadFile(join(PAGES, "status.html")).catch(() => undefined) : Promise.resolve();
  pageOrigin = undefined;
  void left
    // The page is gone, but the network service still holds its sockets to the server (kept alive,
    // or with a response still coming), and the server's close waits up to 10 s on an open one.
    .then(() => session.defaultSession.closeAllConnections())
    .catch(() => undefined)
    .then(() => {
      step("closing the launcher channel");
      return server?.stop();
    })
    .then(
      () => step("flow-state start has exited"),
      (error: unknown) => step(`stopping flow-state start failed: ${String(error)}`),
    )
    // The log's last lines are written before the app leaves.
    .finally(() => (logStream === undefined ? app.quit() : logStream.end(() => app.quit())));
});
