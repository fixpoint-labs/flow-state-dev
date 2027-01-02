/**
 * The one place that runs a browser: it photographs the running app, keeps a copy of the page it
 * photographed, and photographs an idea's page. It drives the Chrome already on this computer over
 * a pipe, so no port is opened, in a profile of its own that is deleted afterwards.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, open, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, extname, join, sep } from "node:path";
import type { Readable, Writable } from "node:stream";
import { BOX_HEADER, errorIn, guarded } from "../ui/frame";
import { MOST, Refused, type Size, SIZES } from "../ui/rules";
import { type Copied, copyPage } from "./copy-page";
import { openWay } from "./reach";

/** Where browsers built on Chromium are, by system. */
function installed(): string[] {
  const home = homedir();
  const mac = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"].flatMap((name) => ["/Applications", join(home, "Applications")].map((dir) => join(dir, `${name}.app/Contents/MacOS/${name}`)));
  const windows = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].flatMap((dir) => (dir === undefined ? [] : [join(dir, "Google/Chrome/Application/chrome.exe"), join(dir, "Microsoft/Edge/Application/msedge.exe")]));
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
  const linux = (process.env.PATH ?? "").split(delimiter).flatMap((dir) => names.map((name) => join(dir, name)));
  return process.platform === "darwin" ? mac : process.platform === "win32" ? windows : linux;
}
/** The browsers Playwright downloaded, newest first: many projects have one where Chrome isn't installed. */
function downloaded(): string[] {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : process.platform === "win32" ? "AppData/Local/ms-playwright" : ".cache/ms-playwright");
  const inside = ["chrome-linux/chrome", "chrome-linux64/chrome", "chrome-win/chrome.exe", "chrome-win64/chrome.exe", ...["chrome-mac", "chrome-mac-arm64", "chrome-mac-x64"].flatMap((dir) => [`${dir}/Chromium.app/Contents/MacOS/Chromium`, `${dir}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`])];
  try {
    return readdirSync(root).filter((name) => /^chromium-\d+$/.test(name)).sort().reverse().flatMap((name) => inside.map((path) => join(root, name, path)));
  } catch {
    return [];
  }
}
/** The browser to use: the one `UX_STUDIO_BROWSER` names, else the first found. */
export function findBrowser(): string | undefined {
  const named = process.env.UX_STUDIO_BROWSER;
  return named !== undefined && named !== "" ? named : [...installed(), ...downloaded()].find((path) => existsSync(path));
}
const NO_BROWSER = "There is no Chrome, Edge or Chromium on the computer Workstation runs on, and UX Studio needs one to take pictures. Install Chrome and try again.";

type Params = Record<string, unknown>;
type Heard = (params: Params) => void;

/** One tab, spoken to in Chrome's own protocol. */
interface Tab {
  send<T = Params>(method: string, params?: Params): Promise<T>;
  on(method: string, heard: Heard): void;
}

/** Run `work` in a fresh browser with one tab, and close it whatever happens. */
async function withTab<T>(flags: readonly string[], limitMs: number, work: (tab: Tab) => Promise<T>): Promise<T> {
  const path = findBrowser();
  if (path === undefined) throw new Refused(NO_BROWSER);
  const profile = await mkdtemp(join(tmpdir(), "ux-studio-"));
  const child: ChildProcess = spawn(
    path,
    ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--mute-audio", "--hide-scrollbars", "--force-color-profile=srgb", ...(asRoot() ? ["--no-sandbox"] : []), ...flags, "about:blank"],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  const heard = new Map<string, Heard[]>();
  let ended: Error | undefined;
  const end = (error: Error) => {
    ended ??= error;
    for (const one of waiting.values()) one.reject(ended);
    waiting.clear();
  };
  const input = child.stdio[3] as Writable;
  const output = child.stdio[4] as Readable;
  child.on("error", () => end(new Refused("Chrome didn't start on this computer.")));
  child.on("exit", () => end(new Refused("Chrome closed before the picture was taken. Try again.")));
  input.on("error", () => undefined);
  const parts: Buffer[] = [];
  output.on("data", (chunk: Buffer) => {
    for (let from = 0; from < chunk.length; ) {
      const at = chunk.indexOf(0, from);
      parts.push(chunk.subarray(from, at === -1 ? undefined : at));
      if (at === -1) return;
      const message = JSON.parse(Buffer.concat(parts.splice(0)).toString("utf8")) as { id?: number; result?: Params; error?: { message: string }; method?: string; params?: Params };
      from = at + 1;
      if (message.id !== undefined) {
        const asker = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.error === undefined) asker?.resolve((message.result ?? {}) as never);
        else asker?.reject(new Error(message.error.message));
      } else if (message.method !== undefined) for (const one of heard.get(message.method) ?? []) one(message.params ?? {});
    }
  });
  let last = 0;
  const say = <R,>(method: string, params: Params, sessionId?: string): Promise<R> =>
    new Promise<R>((resolve, reject) => {
      if (ended !== undefined) return reject(ended);
      const id = (last += 1);
      waiting.set(id, { resolve: resolve as never, reject });
      input.write(`${JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) })}\0`);
    });
  const limit = setTimeout(() => end(new Refused("The page took too long, so there is no picture. Try again.")), limitMs);
  try {
    const { targetId } = await say<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await say<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    return await work({
      send: (method, params = {}) => say(method, params, sessionId),
      on: (method, one) => void heard.set(method, [...(heard.get(method) ?? []), one]),
    });
  } finally {
    clearTimeout(limit);
    end(new Error("closed"));
    if (child.exitCode === null && child.pid !== undefined) {
      const gone = new Promise((done) => child.once("exit", done));
      child.kill("SIGKILL");
      await Promise.race([gone, new Promise((done) => setTimeout(done, 2_000))]);
    }
    // Chrome's helpers can still be writing for a moment.
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  }
}

/** What a picture is: sharp for the screen, and plain for a coding agent to read. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  /** WebP at twice the size. */
  readonly sharp: Buffer;
  /** PNG at the page's own size. */
  readonly plain: Buffer;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function sized(tab: Tab, size: Size): Promise<void> {
  const { width, height, phone } = SIZES[size];
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: phone });
  if (phone) await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
}

/** Photograph the page as it stands: the whole page, up to `MOST.height`. */
async function photograph(tab: Tab, size: Size): Promise<Picture> {
  const { width, height } = SIZES[size];
  const { cssContentSize } = await tab.send<{ cssContentSize: { height: number } }>("Page.getLayoutMetrics");
  const tall = Math.round(Math.min(MOST.height, Math.max(height, cssContentSize.height)));
  const shoot = async (format: "webp" | "png", scale: number) => {
    const { data } = await tab.send<{ data: string }>("Page.captureScreenshot", { format, ...(format === "webp" ? { quality: 86 } : {}), clip: { x: 0, y: 0, width, height: tall, scale }, captureBeyondViewport: true });
    return Buffer.from(data, "base64");
  };
  // The tab draws two dots for each of the page's: half of that is the page's own size.
  return { width, height: tall, sharp: await shoot("webp", 1), plain: await shoot("png", 0.5) };
}

/** Go to `url` and wait for it to load. Answers why it didn't, if it didn't. */
async function goTo(tab: Tab, url: string): Promise<string | undefined> {
  const loaded = new Promise<void>((done) => tab.on("Page.loadEventFired", () => done()));
  const { errorText } = await tab.send<{ errorText?: string }>("Page.navigate", { url });
  if (errorText !== undefined && errorText !== "") return errorText;
  // A page that keeps loading something is photographed as far as it got.
  await Promise.race([loaded, wait(12_000)]);
  return undefined;
}

/** Resolves once the page has drawn its data: fonts in, and nothing changed for a moment. Never waits for ever: some pages always move. */
const QUIET = `new Promise((done) => {
  const most = setTimeout(end, 6000);
  let still = setTimeout(end, 900);
  const watch = new MutationObserver(() => { clearTimeout(still); still = setTimeout(end, 900); });
  function end() { clearTimeout(most); clearTimeout(still); watch.disconnect(); Promise.race([document.fonts.ready, new Promise((late) => setTimeout(late, 2000))]).then(() => done(true)); }
  watch.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
})`;

/** Whether the browser must run without its own sandbox: Chrome doesn't start as root with it. */
const asRoot = (): boolean => process.getuid?.() === 0;
const HERE_ONLY = "Workstation runs as root here, where Chrome can't be shut in, so UX Studio opens only apps on this computer. Give it an image instead.";
/** Throws where a page's scripts mustn't run: as root, a page that breaks out of Chrome has the whole computer. */
export function mayRunPages(): void {
  if (asRoot()) throw new Refused("Workstation runs as root here, where Chrome can't be shut in, so UX Studio draws no ideas you can try. Ask for pictures instead.");
}
const NOTHING: Copied = { html: "", css: "", assets: [] };

/**
 * Photograph the app running at `url`. A page on this computer is copied too, so it can be redrawn. One from the
 * web isn't, also when an app here sends the browser there: a coding agent reads the copy, and a stranger's page could tell it what to do.
 * With `localOnly` the page may not send the browser off this computer either.
 */
export async function photographApp(url: string, size: Size, localOnly: boolean): Promise<Picture & { copy: Copied; title: string }> {
  const { host, hostname } = new URL(url);
  const way = await openWay();
  try {
    const where = await way.where(hostname);
    if (where === "nowhere") throw new Refused(`Nothing answers at ${url}. Start the app, then try again.`);
    if (where === "private") throw new Refused(`${host} is on a private network. UX Studio opens apps on this computer and pages on the web. Give it an image of this one instead.`);
    if (where === "web" && asRoot()) throw new Refused(HERE_ONLY);
    way.local = where === "here";
    // Else Chrome stops at a warning, with nobody to press on, before a web page that has no https.
    return await withTab([...way.flags, "--disable-features=HttpsFirstBalancedMode"], 60_000, async (tab) => {
      await sized(tab, size);
      await tab.send("Page.enable");
      const { frameTree } = await tab.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
      let stopped: string | undefined;
      // Every page the tab goes to, also by a redirect or a script.
      tab.on("Fetch.requestPaused", (paused) => {
        const { requestId, request, frameId } = paused as { requestId: string; request: { url: string }; frameId: string };
        const answer = async () => {
          const to = new URL(request.url);
          const there = frameId === frameTree.frame.id ? await way.where(to.hostname) : undefined;
          const shut = there === "web" && !localOnly && asRoot();
          if (there === undefined || there === "nowhere" || (!shut && (localOnly ? there === "here" : way.allows(there)))) {
            if (there === "web") way.leave();
            return tab.send("Fetch.continueRequest", { requestId });
          }
          stopped = shut ? `${host} sends the browser on to ${to.host}. ${HERE_ONLY}` : `${host} sends the browser on to ${to.host}, and UX Studio doesn't follow it there. ${localOnly ? "The user can type that address in UX Studio, or give it an image." : "Give it an image instead."}`;
          return tab.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
        };
        answer().catch(() => undefined);
      });
      await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document" }] });
      const failed = await goTo(tab, url);
      if (failed !== undefined && stopped === undefined) throw new Refused(/REFUSED|CONNECTION|NAME_NOT_RESOLVED/.test(failed) ? `Nothing answers at ${url}. Start the app, then try again.` : `${url} didn't open (${failed}).`);
      if (stopped === undefined) await tab.send("Runtime.evaluate", { expression: QUIET, awaitPromise: true });
      if (stopped !== undefined) throw new Refused(stopped);
      const picture = await photograph(tab, size);
      const { result: named } = await tab.send<{ result: { value?: string } }>("Runtime.evaluate", { expression: "document.title", returnByValue: true });
      const title = String(named.value ?? "");
      if (!way.local) return { ...picture, copy: NOTHING, title };
      const { result, exceptionDetails } = await tab.send<{ result: { value?: Copied }; exceptionDetails?: unknown }>("Runtime.evaluate", {
        // A build that keeps function names wraps them in a helper the page doesn't have.
        expression: `((__name) => (${copyPage.toString()}))((one) => one)(${JSON.stringify({ assets: MOST.assets, assetBytes: MOST.assetBytes })})`,
        awaitPromise: true,
        returnByValue: true,
      });
      // The picture is what matters: a page that can't be copied, or that has left for the web by now, is redrawn from it.
      return { ...picture, copy: way.local && exceptionDetails === undefined && result.value !== undefined ? result.value : NOTHING, title };
    });
  } finally {
    way.close();
  }
}

export const TYPES: Readonly<Record<string, string>> = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf" };
/** An address no network has. Everything an idea's page asks for is under it, and answered from its own files. */
const NOWHERE = "https://idea.invalid/";

/** The file `path` of `folder`: a plain file of a fair size, really inside it. */
export async function readInside(folder: string, path: string): Promise<Buffer | undefined> {
  try {
    const [root, file] = await Promise.all([realpath(folder), realpath(join(folder, path))]);
    if (!file.startsWith(root + sep)) return undefined;
    // Open first and look at what was opened, so it can't be swapped in between.
    const held = await open(file, "r");
    try {
      const stat = await held.stat();
      return stat.isFile() && stat.size <= MOST.fileBytes ? await held.readFile() : undefined;
    } finally {
      await held.close();
    }
  } catch {
    return undefined;
  }
}

/**
 * Photograph the page `file`, one a coding agent wrote. Its scripts don't run, and it reaches
 * nothing but the files `read` has: every request is answered here, and the browser finds no address at all.
 */
export function photographIdea(read: (path: string) => Promise<Buffer | undefined>, file: string, size: Size): Promise<Picture> {
  return withTab(CUT_OFF, 40_000, async (tab) => {
    await sized(tab, size);
    await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
    if (!(await openOwn(tab, read, file))) throw new Refused("Its page is missing.");
    await wait(300);
    return photograph(tab, size);
  });
}
/**
 * Photograph `page`, a working idea in one file, as it stands once its scripts ran. They run in the same box as in
 * the user's window (`ui/frame.ts`). Answers the first thing that went wrong in it too. One that never comes to rest is refused here.
 */
export function photographWorking(page: string, size: Size): Promise<Picture & { broke?: string }> {
  mayRunPages();
  return withTab(CUT_OFF, 40_000, async (tab) => {
    await sized(tab, size);
    let broke: string | undefined;
    tab.on("Runtime.exceptionThrown", (thrown) => {
      const { exception, text } = (thrown as { exceptionDetails: { text: string; exception?: { description?: string; value?: unknown } } }).exceptionDetails;
      broke ??= errorIn((exception?.description?.split("\n")[0] ?? String(exception?.value ?? "")) || text);
    });
    await tab.send("Runtime.enable");
    if (!(await openOwn(tab, async (path) => (path === "idea.html" ? Buffer.from(guarded(page)) : undefined), "idea.html", BOX_HEADER))) throw new Refused("Its page didn't open.");
    await tab.send("Runtime.evaluate", { expression: QUIET, awaitPromise: true });
    return { ...(await photograph(tab, size)), broke };
  });
}

/** A browser that finds no address at all, this computer's own included, and offers none to a script. */
const CUT_OFF = ["--host-resolver-rules=MAP * ~NOTFOUND", "--proxy-server=127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-features=NetworkPrediction"];
/** Open `file` from what `read` has, and answer every request from there. `policy` is its page's own. Answers whether there was such a file. */
async function openOwn(tab: Tab, read: (path: string) => Promise<Buffer | undefined>, file: string, policy?: string): Promise<boolean> {
  await tab.send("Page.enable");
  let found = false;
  tab.on("Fetch.requestPaused", (paused) => {
    const { requestId, request } = paused as { requestId: string; request: { url: string } };
    const answer = async () => {
      const path = request.url.startsWith(NOWHERE) ? decodeURIComponent(new URL(request.url).pathname.slice(1)) : undefined;
      const body = path === undefined ? undefined : await read(path);
      if (body === undefined) return tab.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      if (path === file) found = true;
      return tab.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: TYPES[extname(path!).toLowerCase()] ?? "application/octet-stream" }, { name: "Access-Control-Allow-Origin", value: "*" }, ...(policy === undefined ? [] : [{ name: "Content-Security-Policy", value: policy }])], body: body.toString("base64") });
    };
    answer().catch(() => tab.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => undefined));
  });
  await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
  await goTo(tab, NOWHERE + encodeURIComponent(file));
  return found;
}
