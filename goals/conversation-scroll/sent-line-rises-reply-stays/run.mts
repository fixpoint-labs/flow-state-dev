/**
 * Goal check: a line you send rises to near the top of the view and its reply
 * streams in below it; after that, nothing you didn't do moves the view
 * (FIX-2360). See goal.md.
 *
 * Each app's own conversation views, built by the app's own Vite config from a
 * scratch copy of its source, run in headless Chromium on scripted reads
 * (`pages/script.ts`): no server, no model. The registry's are a fresh host the
 * registry items are installed into with `fsdev ui add` (`goals/lib/registry-host.mts`).
 * One leg per surface:
 *
 *   registry/send                    the registry Conversation with the page's feed; its composer calls `sent()`
 *   registry/read-only               the registry Conversation with no feed (b, d, e)
 *   devtool/stream                   DevTool's stream view
 *   devtool/first-send               a first request into an empty session, sent while the stream is its empty state (f.empty only)
 *   workstation/conversation           the Workstation lab's conversation
 *   workstation/popup                  a session popup (never sends: b, d, e)
 *
 * Signals, read off rendered boxes and `scrollTop`, never the hook:
 *
 *   a.short  a send from the end with a short reply: the sent line's top is 0–48px below the feed's top
 *   a.long   a send from far up with a long reply: the same
 *   b        as the reply grows past the bottom edge, `scrollTop` moves no more than 1px, and the arrow shows
 *   c        a wheel scroll mid-reply, then no move for the rest of it
 *   d        a line that isn't the person's lands: `scrollTop` stays, and the arrow shows
 *   e        a switch to the other conversation is at its end on every frame it is drawn, from the first
 *   f.empty  a first send made while the view draws an empty state in place of the feed: the line lands near
 *            the top, and the long reply grows past the bottom edge with `scrollTop` moving no more than 1px,
 *            and the arrow shows
 *
 * Workstation's conversation shows a reader at the end what arrives (`follow`), so there two of them read
 * the other way, and it has one more:
 *
 *   c        a wheel turned up mid-reply, then no move for the rest of it, and the arrow shows
 *   d        a line that isn't the person's, short enough to show whole, lands: the view is at its end, with no arrow
 *   h        a reply taller than the view lands all at once: its first words rest in the upper half of the view,
 *            the arrow shows, and the view glides there, moving under a third of its height on any one frame
 *
 *   g        (registry/send) a send whose landing holds no line of the person's: `scrollTop` moves no more than 1px
 *
 * Built on the goal DSL: each surface is a leg, its id the surface's, so a signal's tag reads
 * `registry/send:a.short`. Each control must fail its signals on every surface in its scope that
 * has them; `--list` prints the tags. `GOAL_ONLY=<prefix>` declares only the surfaces whose id
 * starts with it, controls included.
 *
 * Run:     PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/conversation-scroll/sent-line-rises-reply-stays/run.mts
 * Control: GOAL_CONTROL=main-rule | no-reserve | mount-history | no-follow | main-registry, same command (goal.md → Controls).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Locator, Page } from "playwright";
import { goalTmpDir, REPO_ROOT, repoPath } from "../../lib/index.mts";
import { goal as defineGoal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { installRegistryHost } from "../../lib/registry-host.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const SCRATCH = goalTmpDir("sent-line-rises");
const say = (s: string) => console.error(`[sent-line-rises] ${s}`);
/** How far below the feed's top a risen line may sit. */
const NEAR_TOP = 48;
/** Workstation's notch needs a larger gap (`Conversation.tsx`'s `gapAboveLine`). */
const NEAR_TOP_WORKSTATION = 72;
const NEAR_TOP_FOR = (surfaceId: string) => (surfaceId.startsWith("workstation/") ? NEAR_TOP_WORKSTATION : NEAR_TOP);
/** The commit before FIX-2456's registry change: what `main-registry` installs the registry items from. */
const REGISTRY_BEFORE = "f459e5fce";
/**
 * What the registry surfaces install. The spec's input names `tokens` too; named, it is a theme and shadcn stops
 * to ask before installing it, so it arrives as the items' dependency instead (`request-group` → `tool` → `tokens`),
 * the way it does for any app, and the build checks the stylesheet holds it.
 */
const REGISTRY_ITEMS = ["conversation", "request-group", "prompt-input", "message"];
/** The registry files `main-registry` puts back as they were. */
const REGISTRY_CHANGED = ["conversation.tsx", "request-group.tsx", "prompt-input.tsx"];

// ---- the controls ----------------------------------------------------------------

type Signal = "a.short" | "a.long" | "b" | "c" | "d" | "e" | "f.empty" | "g" | "h";
/**
 * Each control serves the hook patched (`build.mts`), or the registry items as on `main`, and must fail exactly
 * these signals, on every surface that has them. `only`: the control changes only the surfaces whose id starts with it.
 * `followFails`: the signals it must also fail on a surface that follows.
 * `ungraded`: signals whose outcome the control does not fix, allowed red but not required.
 */
const CONTROLS: Record<string, { why: string; fails: Signal[]; only?: string; ungraded?: Signal[]; followFails?: Signal[] }> = {
  // The registry's own rule: ScrollOnNewRequest goes to the end on any new request, over a 70dvh last group.
  "main-registry": {
    why: `the registry items as on main (${REGISTRY_BEFORE}): ScrollOnNewRequest, the 50px rule and the 70dvh last group`,
    fails: ["a.short", "a.long", "d", "g"],
    only: "registry/",
    // main's registry never follows a stream, but with no hook holding the view the browser's layout sometimes
    // nudges it up to 3px as the reply grows, and sometimes not at all: run to run, the same code reads either.
    ungraded: ["b"],
  },
  "main-rule": { why: "useJumpToLatest as it was before this change (581142fb): a send goes to the end", fails: ["a.short", "a.long", "f.empty", "g"], followFails: ["d", "h"] },
  "no-follow": { why: "useJumpToLatest ignores `follow`: new content stays below", fails: [], followFails: ["d", "h"], only: "workstation/" },
  // The person's line lands before its reply starts, so with no space it can't reach the top under either length.
  "no-reserve": { why: "useJumpToLatest keeps no space under the sent line", fails: ["a.short", "a.long"] },
  // A send made before the feed mounts is not kept for the line the feed mounts with: the reply scrolls as history.
  "mount-history": { why: "useJumpToLatest counts the lines a feed mounts with as shown, even with a send waiting", fails: ["f.empty"] },
};

// ---- the apps and their surfaces --------------------------------------------------

/** `registry`: not an app in the repo, but a fresh host the registry items are installed into. */
type App = { name: string; dir: string; entry: string; aliases?: Record<string, string>; registry?: true };
const APPS: App[] = [
  { name: "registry", dir: repoPath("packages", "ui"), entry: "goal/registry.tsx", registry: true },
  { name: "devtool", dir: repoPath("apps", "devtool"), entry: "src/goal/devtool.tsx", aliases: { "@devtool-src": repoPath("packages", "devtool", "src") } },
  { name: "workstation", dir: repoPath("packages", "workstation"), entry: "src/goal/workstation.tsx" },
];

/** How a surface sends: through its own composer, or as the app learns of a send from elsewhere (`goal.send`). */
type Send = { composer: string; key: string } | "goal" | "none";
/**
 * `first`: the surface makes one send, the conversation's first, while the view draws the text `first` in place of the feed.
 */
type Surface = { id: string; app: string; query: string; feed: string; send: Send; first?: string; unmarked?: true; follows?: true };
/** `follows`: a reader at the end is shown what arrives (signals d and h). `unmarked`: the page offers `goal.unmarked()`, a send whose landing has no line of the person's (signal g). */
const SURFACES: Surface[] = [
  { id: "registry/send", app: "registry", query: "send", feed: '[role="log"]', send: { composer: '[data-testid="message-input"]', key: "Enter" }, unmarked: true },
  { id: "registry/read-only", app: "registry", query: "read-only", feed: '[role="log"]', send: "none" },
  { id: "devtool/stream", app: "devtool", query: "stream", feed: ".overflow-auto.bg-fs-surface", send: "goal" },
  { id: "devtool/first-send", app: "devtool", query: "first-send", feed: ".overflow-auto.bg-fs-surface", send: "goal", first: "No requests yet" },
  { id: "workstation/conversation", app: "workstation", query: "conversation", feed: "[data-scroller]", send: { composer: 'textarea[placeholder^="Message Helper"]', key: "Enter" }, follows: true },
  { id: "workstation/popup", app: "workstation", query: "popup", feed: '[role="dialog"] div.overflow-y-auto', send: "none" },
];

// ---- building and serving ----------------------------------------------------------

/** Run `build.mts` for `root` in its own process, into `<scratch>/<name>/pages`. */
function buildPages(app: App, root: string, control: string, host = false): string {
  const pages = join(SCRATCH, app.name, "pages");
  const built = spawnSync(repoPath("node_modules", ".bin", "tsx"), [join(HERE, "build.mts"), JSON.stringify({ repo: REPO_ROOT, root, outDir: pages, control, aliases: app.aliases ?? {}, host })], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production" },
  });
  if (built.status !== 0) throw new Error(`setup [${app.name}]: the page build failed: ${(built.stderr || built.stdout).slice(-2500)}`);
  return pages;
}

/**
 * The registry items installed into a fresh host with `fsdev ui add`, proven byte-equal to the registry, then
 * (under `main-registry`) the changed files put back as on `main`; the goal's registry page at `goal/`.
 */
async function buildRegistry(app: App, control: string): Promise<string> {
  const { host } = await installRegistryHost(join(SCRATCH, app.name), REGISTRY_ITEMS);
  if (!/--attention:/.test(readFileSync(join(host, "app", "globals.css"), "utf8"))) throw new Error("setup [registry]: the install did not add the tokens item to the host's stylesheet");
  if (control === "main-registry") {
    for (const file of REGISTRY_CHANGED) {
      const old = execFileSync("git", ["show", `${REGISTRY_BEFORE}:packages/ui/registry/components/${file}`], { cwd: REPO_ROOT, encoding: "utf8" });
      writeFileSync(join(host, "components", "flow-state", file), old);
    }
  }
  mkdirSync(join(host, "goal"), { recursive: true });
  for (const file of ["script.ts", "registry.tsx"]) cpSync(join(HERE, "pages", file), join(host, "goal", file));
  writeFileSync(join(host, "index.html"), `<!doctype html>\n<html lang="en">\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/${app.entry}"></script>\n  </body>\n</html>\n`);
  return buildPages(app, host, control, true);
}

/** The app copied to scratch with the goal's pages at `src/goal/`, built by its own config, into `<scratch>/<name>/pages`. */
async function build(app: App, control: string): Promise<string> {
  if (app.registry) return await buildRegistry(app, control);
  const root = join(SCRATCH, app.name, "source");
  cpSync(app.dir, root, { recursive: true, filter: (src) => !/[/\\](node_modules|dist|dist-client|\.flow-state)$/.test(src) });
  symlinkSync(join(app.dir, "node_modules"), join(root, "node_modules"));
  // The copy sits outside the workspace: what its configs reach by `../..` is the checkout.
  for (const file of ["tsconfig.json", "vite.config.ts"]) {
    const path = join(root, file);
    if (existsSync(path)) writeFileSync(path, readFileSync(path, "utf8").replaceAll('"../../', `"${REPO_ROOT}/`).replaceAll('"../.."', JSON.stringify(REPO_ROOT)));
  }
  cpSync(join(HERE, "pages"), join(root, "src", "goal"), { recursive: true });
  const html = join(root, "index.html");
  writeFileSync(html, readFileSync(html, "utf8").replace(/src="\/src\/main\.tsx"/, `src="/${app.entry}"`));
  return buildPages(app, root, control);
}

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf" };
/** The built pages, on a local port. */
async function serve(pages: string): Promise<{ origin: string; server: Server }> {
  const server = createServer((req, res) => {
    const path = join(pages, decodeURIComponent((req.url ?? "/").split("?")[0]!));
    const file = existsSync(path) && statSync(path).isFile() ? path : join(pages, "index.html");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("setup: no port");
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

// ---- reading the page --------------------------------------------------------------

/** The feed's scroll state and, for `text`, where the innermost element holding it sits below the feed's top. */
type Read = { top: number; height: number; view: number; arrow: boolean; lineTop: number | null };
const read = (page: Page, feed: string, text?: string): Promise<Read | null> =>
  page.evaluate(
    ({ feed, text }) => {
      const el = document.querySelector<HTMLElement>(feed);
      if (el === null) return null;
      let lineTop: number | null = null;
      if (text !== undefined) {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          if (node.textContent?.includes(text)) {
            lineTop = node.parentElement!.getBoundingClientRect().top - (el.getBoundingClientRect().top + el.clientTop);
            break;
          }
        }
      }
      const arrow = el.querySelector<HTMLElement>('button[aria-label="Jump to latest"]');
      return { top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight, arrow: arrow !== null && arrow.offsetParent !== null, lineTop };
    },
    { feed, text },
  );

async function must(page: Page, feed: string, text?: string): Promise<Read> {
  const r = await read(page, feed, text);
  if (r === null) throw new Error(`no feed at ${feed}`);
  return r;
}

/** Wait until the feed's `scrollTop` has held for `ms`: a smooth move has ended. */
async function settled(page: Page, feed: string, ms = 400, limit = 6_000): Promise<Read> {
  let last = await must(page, feed);
  let since = Date.now();
  for (const until = Date.now() + limit; Date.now() < until; ) {
    await page.waitForTimeout(50);
    const now = await must(page, feed);
    if (Math.abs(now.top - last.top) > 0.5) since = Date.now();
    last = now;
    if (Date.now() - since >= ms) return now;
  }
  return last;
}

const busy = (page: Page) => page.evaluate(() => (window as unknown as { goal: { busy(): boolean } }).goal.busy());
const goal = (page: Page, call: string, arg?: string) =>
  page.evaluate(({ call, arg }) => (window as unknown as { goal: Record<string, (a?: string) => void> }).goal[call]!(arg), { call, arg });

/** Sample `scrollTop` every 50ms until the reply ends: how far it moved from `from`. */
async function driftUntilDone(page: Page, feed: string, from: number): Promise<{ drift: number; last: Read }> {
  let drift = 0;
  for (const until = Date.now() + 20_000; Date.now() < until; ) {
    const last = await must(page, feed);
    drift = Math.max(drift, Math.abs(last.top - from));
    if (!(await busy(page))) break;
    await page.waitForTimeout(50);
  }
  return { drift, last: await must(page, feed) };
}

async function send(page: Page, surface: Surface, text: string) {
  if (surface.send === "goal") return await goal(page, "send", text);
  if (surface.send === "none") throw new Error(`${surface.id} never sends`);
  const box: Locator = page.locator(surface.send.composer);
  await box.fill(text);
  await box.press(surface.send.key);
}

/** Wait for the line holding `text` to be drawn in the feed, then for the feed to come to rest. */
async function landed(page: Page, surface: Surface, text: string): Promise<Read> {
  for (const until = Date.now() + 8_000; Date.now() < until; await page.waitForTimeout(50)) {
    // A view with an empty state draws no feed until the line lands.
    if (((await read(page, surface.feed, text))?.lineTop ?? null) !== null) break;
  }
  await settled(page, surface.feed);
  return await must(page, surface.feed, text);
}

const nearTop = (r: Read, limit = NEAR_TOP) => r.lineTop !== null && r.lineTop >= -0.5 && r.lineTop <= limit;
/** At the end of the feed, with nothing to jump to: where a view that follows keeps its reader. */
const keptAtEnd = (r: Read) => r.height - r.top - r.view <= 1 && !r.arrow;
const ending = (r: Read) => `${(r.height - r.top - r.view).toFixed(0)}px from the end; arrow ${r.arrow ? "shown" : "not shown"}`;
const where = (r: Read) => (r.lineTop === null ? "the line is not in the feed" : `the line's top is ${r.lineTop.toFixed(0)}px below the feed's top (view ${r.view}px)`);

// ---- one surface -------------------------------------------------------------------

type Verdict = { pass: boolean; note: string };

async function runSurface(browser: Browser, origin: string, surface: Surface): Promise<Map<Signal, Verdict>> {
  const out = new Map<Signal, Verdict>();
  const grade = (signal: Signal, pass: boolean, note: string) => out.set(signal, { pass, note });
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  // tsx compiles this file with esbuild's keepNames, which wraps the functions `evaluate` ships in `__name(…)`.
  await context.addInitScript("window.__name = (fn) => fn");
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`${origin}/?surface=${surface.query}`);
    await page.waitForFunction(() => (window as unknown as { goal?: { ready: boolean } }).goal?.ready === true, undefined, { timeout: 15_000 });
    if (surface.first === undefined) {
      await page.waitForSelector(surface.feed, { timeout: 15_000 });
      await settled(page, surface.feed);
    } else {
      await page.getByText(surface.first).waitFor({ timeout: 15_000 });
      if ((await read(page, surface.feed)) !== null) throw new Error(`${surface.id}: the feed is drawn before the first send`);
    }
    const stamp = Date.now().toString(36);
    const topSlack = NEAR_TOP_FOR(surface.id);

    if (surface.first !== undefined) {
      // f.empty: the first line, sent before the feed is drawn; a reply of a few screens.
      await goal(page, "reply", "long");
      const first = `goal line ${stamp} first`;
      await send(page, surface, first);
      const r = await landed(page, surface, first);
      const { drift, last } = await driftUntilDone(page, surface.feed, r.top);
      const below = last.height - last.top - last.view > 40;
      grade(
        "f.empty",
        nearTop(r, topSlack) && drift <= 1 && last.arrow && below,
        `landed: ${where(r)}; scrollTop moved ${drift.toFixed(1)}px while the reply grew; ${below ? "content below the view" : "no content below the view"}; arrow ${last.arrow ? "shown" : "not shown"}`,
      );
      return out;
    }

    if (surface.send !== "none") {
      // a.short: from the end, a two-line reply.
      await goal(page, "reply", "short");
      const short = `goal line ${stamp} short`;
      await send(page, surface, short);
      const r1 = await landed(page, surface, short);
      for (let i = 0; i < 100 && (await busy(page)); i++) await page.waitForTimeout(50);
      const r1done = await must(page, surface.feed, short);
      grade("a.short", nearTop(r1, topSlack) && nearTop(r1done, topSlack), `landed: ${where(r1)}; reply done: ${where(r1done)}`);

      // a.long and b: from far up, a reply of a few screens.
      await page.evaluate((feed) => document.querySelector<HTMLElement>(feed)!.scrollTo({ top: 0, behavior: "instant" }), surface.feed);
      await settled(page, surface.feed, 200);
      await goal(page, "reply", "long");
      const long = `goal line ${stamp} long`;
      await send(page, surface, long);
      const r2 = await landed(page, surface, long);
      grade("a.long", nearTop(r2, topSlack), where(r2));
      const { drift, last } = await driftUntilDone(page, surface.feed, r2.top);
      const below = last.height - last.top - last.view > 40;
      grade("b", drift <= 1 && last.arrow && below, `scrollTop moved ${drift.toFixed(1)}px while the reply grew; ${below ? "content below the view" : "no content below the view"}; arrow ${last.arrow ? "shown" : "not shown"}`);

      // c: a wheel mid-reply, then nothing moves.
      const wheeled = `goal line ${stamp} wheel`;
      await send(page, surface, wheeled);
      await landed(page, surface, wheeled);
      await page.waitForTimeout(700);
      const box = await page.locator(surface.feed).boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.mouse.wheel(0, surface.follows ? -120 : 120);
      const after = await settled(page, surface.feed, 300);
      const stillBusy = await busy(page);
      const c = await driftUntilDone(page, surface.feed, after.top);
      grade("c", stillBusy && c.drift <= 1 && (!surface.follows || c.last.arrow), `${stillBusy ? "wheel mid-reply" : "the reply had ended before the wheel"}; scrollTop moved ${c.drift.toFixed(1)}px after it`);
    } else {
      // b on a view that never sends: the worker writes while the reader is at the end.
      await goal(page, "reply", "long");
      const start = await must(page, surface.feed);
      await goal(page, "stream");
      const { drift, last } = await driftUntilDone(page, surface.feed, start.top);
      grade("b", drift <= 1 && last.arrow, `scrollTop moved ${drift.toFixed(1)}px while the reply grew; arrow ${last.arrow ? "shown" : "not shown"}`);
    }

    // d: at the end (by the arrow, as a reader gets there), a line that isn't theirs lands.
    const arrow = page.locator(`${surface.feed} button[aria-label="Jump to latest"]`);
    if (await arrow.isVisible().catch(() => false)) await arrow.click();
    const before = await settled(page, surface.feed);
    await goal(page, "background");
    await page.waitForTimeout(600);
    const bg = await settled(page, surface.feed, 200);
    if (surface.follows) grade("d", bg.top - before.top > 40 && keptAtEnd(bg), `scrollTop ${before.top.toFixed(0)} → ${bg.top.toFixed(0)}; ${ending(bg)}`);
    else grade("d", Math.abs(bg.top - before.top) <= 1 && bg.arrow, `scrollTop ${before.top.toFixed(0)} → ${bg.top.toFixed(0)}; arrow ${bg.arrow ? "shown" : "not shown"}`);

    // h: at the end again, a reply taller than the view lands in one change; every frame of the move is read.
    if (surface.follows) {
      if (await arrow.isVisible().catch(() => false)) await arrow.click();
      await settled(page, surface.feed);
      const step = await page.evaluate(
        (feed) =>
          new Promise<number>((resolve) => {
            const el = document.querySelector<HTMLElement>(feed)!;
            let last = el.scrollTop;
            let most = 0;
            let frames = 0;
            (window as unknown as { goal: { whole(): void } }).goal.whole();
            const tick = () => {
              most = Math.max(most, Math.abs(el.scrollTop - last));
              last = el.scrollTop;
              if (++frames < 90) requestAnimationFrame(tick);
              else resolve(most);
            };
            requestAnimationFrame(tick);
          }),
        surface.feed,
      );
      await settled(page, surface.feed);
      const whole = await must(page, surface.feed, "This reply lands whole.");
      const inUpperHalf = whole.lineTop !== null && whole.lineTop >= -0.5 && whole.lineTop <= whole.view / 2;
      grade("h", inUpperHalf && whole.arrow && step > 0 && step < whole.view / 3, `${where(whole)}; at most ${step.toFixed(0)}px on one frame; arrow ${whole.arrow ? "shown" : "not shown"}`);
    }

    // g: the page says the person sent, and what lands has no line of theirs: nothing rises, nothing moves.
    if (surface.unmarked) {
      const was = await settled(page, surface.feed, 200);
      await goal(page, "unmarked");
      await page.waitForTimeout(600);
      const now = await settled(page, surface.feed, 200);
      grade("g", Math.abs(now.top - was.top) <= 1, `scrollTop ${was.top.toFixed(0)} → ${now.top.toFixed(0)} after a send with no marked line`);
    }

    // e: switch, from scrolled up, and read every frame after.
    await page.evaluate((feed) => document.querySelector<HTMLElement>(feed)!.scrollTo({ top: 0, behavior: "instant" }), surface.feed);
    await settled(page, surface.feed, 200);
    const frames = await page.evaluate(
      (feed) =>
        new Promise<{ shows: boolean; distance: number | null }[]>((resolve) => {
          const goalApi = (window as unknown as { goal: { switch(): void } }).goal;
          const seen: { shows: boolean; distance: number | null }[] = [];
          goalApi.switch();
          const tick = () => {
            const el = document.querySelector<HTMLElement>(feed);
            seen.push(
              el === null
                ? { shows: false, distance: null }
                : { shows: (el.textContent ?? "").includes("conversation b"), distance: el.scrollHeight - el.scrollTop - el.clientHeight },
            );
            if (seen.length < 40) requestAnimationFrame(tick);
            else resolve(seen);
          };
          requestAnimationFrame(tick);
        }),
      surface.feed,
    );
    const shown = frames.filter((f) => f.shows);
    const off = shown.filter((f) => f.distance === null || f.distance > 2);
    grade(
      "e",
      shown.length > 0 && off.length === 0,
      shown.length === 0 ? "the other conversation never drew in 40 frames" : off.length === 0 ? `at its end on all ${shown.length} frames it was drawn` : `${off.length} of ${shown.length} frames drawn away from the end (first ${off[0]!.distance}px)`,
    );
  } finally {
    if ([...out.values()].some((v) => !v.pass)) await page.screenshot({ path: join(SCRATCH, `${surface.id.replace("/", "-")}.png`) }).catch(() => undefined);
    if (errors.length > 0) say(`${surface.id} page errors: ${errors.join(" | ").slice(0, 600)}`);
    await context.close();
  }
  return out;
}

// ---- the run -----------------------------------------------------------------------

/** The signals a surface is graded on. */
const signalsOf = (surface: Surface): Signal[] =>
  surface.first
    ? ["f.empty"]
    : surface.send === "none"
      ? ["b", "d", "e"]
      : ["a.short", "a.long", "b", "c", "d", ...(surface.unmarked ? (["g"] as const) : []), ...(surface.follows ? (["h"] as const) : []), "e"];

// GOAL_ONLY=<prefix>: only the surfaces whose id starts with it, while working on one. Undeclared, the rest run
// under no control either, so a control's tags are only its signals on the surfaces declared.
const DECLARED = SURFACES.filter((s) => s.id.startsWith(process.env.GOAL_ONLY ?? ""));
const inScope = (only = "") => DECLARED.filter((s) => s.id.startsWith(only));
/** `signals` as tags, on every surface in scope that has them. */
const tagsOf = (signals: Signal[], only?: string, followed: Signal[] = []) =>
  inScope(only).flatMap((surface) => signalsOf(surface).filter((signal) => signals.includes(signal) || (surface.follows && followed.includes(signal))).map((signal) => `${surface.id}:${signal}`));

let declared = defineGoal("conversation-scroll › a sent line rises, and its reply stays in view", { model: "n/a", issue: "FIX-2360" });
for (const [name, control] of Object.entries(CONTROLS)) {
  declared = declared.control(name, {
    mustFail: tagsOf(control.fails, control.only, control.followFails),
    alsoRed: tagsOf(control.ungraded ?? [], control.only),
    // A control that changes only some surfaces runs only those: on the rest it changes nothing, so its reds could not show.
    ...(control.only === undefined ? {} : { legs: inScope(control.only).map((s) => s.id) }),
  });
}
let built = declared.setup(async ({ control, defer }) => {
  say(`scratch ${SCRATCH}${control === "" ? "" : `; control ${control}: ${CONTROLS[control]!.why}`}`);
  mkdirSync(SCRATCH, { recursive: true });
  const browser = await launchChromium();
  defer(() => browser.close());
  // Each app is built and served once, by the first leg that needs it.
  const served = new Map<string, Promise<string>>();
  const originOf = (name: string): Promise<string> => {
    if (!served.has(name)) {
      served.set(
        name,
        (async () => {
          say(`building ${name}`);
          const { origin, server } = await serve(await build(APPS.find((a) => a.name === name)!, control));
          defer(() => server.close());
          return origin;
        })(),
      );
    }
    return served.get(name)!;
  };
  return { browser, originOf };
});
for (const surface of DECLARED) {
  built = built.leg(surface.id, `${surface.app}, ${surface.query}: ${signalsOf(surface).join(", ")}`, async ({ browser, originOf, fail, check, evidence }) => {
    let verdicts: Map<Signal, Verdict>;
    try {
      verdicts = await runSurface(browser, await originOf(surface.app), surface);
    } catch (error) {
      fail("setup", (error as Error).message.slice(0, 600));
      return;
    }
    for (const signal of signalsOf(surface)) {
      const v = verdicts.get(signal) ?? { pass: false, note: "never ran" };
      say(`${surface.id} ${signal} ${v.pass ? "PASS" : "FAIL"} ${v.note}`);
      if (check(signal, v.pass, v.note)) evidence(`${signal} ${v.note}`);
    }
  });
}
await built.run();
