/**
 * Goal: a plugin adds a component to an app's screen without the app's code
 * changing or its page being rebuilt, and a broken one breaks only its own
 * place. See goal.md.
 *
 * Model-free, real host, real browser. The app's page (`fixtures/page.tsx`) is
 * built once with esbuild, knowing no fill. The host (`fixtures/server.mts`) is
 * started as its own process: it builds every UI slot fill with `buildUiFills`
 * and serves them with `serveUiFills`, to a caller signed in by cookie. Headless Chromium opens the page and
 * reads what it draws. Then the host restarts with one more plugin, the page
 * untouched, and the page is read again.
 *
 * Signals:
 *   a:good       the good fill's text is on the page
 *   a:in-place   the throwing fill's error is drawn where it would be, and the good fill stays
 *   a:one-react  the good fill shows the user the page's FlowProvider names, read with a hook:
 *                only the page's one React and one @flow-state-dev/react can do that
 *   a:bundled    the good fill's `clsx` output is on the page: a library outside
 *                HOST_LIBRARIES came with the fill
 *   a:styled     the good fill's line is drawn in the colour its own stylesheet gives it:
 *                the stylesheet the fill imports loads with it
 *   b:late       after a restart with one more plugin, its fill draws
 *   b:no-rebuild the page's bundle is byte-for-byte the one built before the restart
 *
 * Controls:
 *   GOAL_CONTROL=no-import      the page is built with a `UiSlot` that never imports a fill
 *                               (the view still lists them): must FAIL a:good
 *   GOAL_CONTROL=no-stylesheet  the page is built with a `UiSlot` that never links a fill's
 *                               stylesheet (it imports every module): must FAIL a:styled alone
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-ui-slot-fill-draws/run.mts
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, type Plugin } from "esbuild";
import type { Page } from "playwright";
import { fixturePath, freePort, goalTmpDir, REPO_ROOT, type Host, type StartHostOptions } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const scratch = goalTmpDir("a-ui-slot-fill-draws");
const staticDir = join(scratch, "static");
const fixture = (name: string) => fixturePath(import.meta.url, name);

/** A control: the page's loader of a fill (`load-fill.ts`) as `contents`. */
const loaderAs = (name: string, contents: string): Plugin => ({
  name: `goal-control-${name}`,
  setup(on) {
    on.onLoad({ filter: /packages[\\/]app[\\/]src[\\/]react[\\/]load-fill\.ts$/ }, () => ({ contents, loader: "ts" }));
  },
});
const CONTROLS: Record<string, Plugin> = {
  /** `UiSlot` lists its fills and imports none of them. */
  "no-import": loaderAs("no-import", "export const importFill = () => new Promise(() => {});\nexport const loadFillStylesheet = () => Promise.resolve();"),
  /** `UiSlot` imports every fill and links no stylesheet, saying it has. */
  "no-stylesheet": loaderAs(
    "no-stylesheet",
    "export const importFill = (url: string) => import(/* @vite-ignore */ new URL(url, document.baseURI).href);\nexport const loadFillStylesheet = () => Promise.resolve();",
  ),
};

/** Build the app's page once, under `control`'s loader when one is named, and return its bundle's hash. */
async function buildPage(control: string): Promise<string> {
  await build({
    entryPoints: [fixture("page.tsx")],
    bundle: true,
    outfile: join(staticDir, "app.js"),
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
    plugins: control === "" ? [] : [CONTROLS[control]!],
  });
  writeFileSync(join(staticDir, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>goal app</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
  return pageHash();
}

const pageHash = () => createHash("sha256").update(readFileSync(join(staticDir, "app.js"))).digest("hex");

function startGoalHost(host: (options: StartHostOptions) => Promise<Host>, fills: string, port: number): Promise<Host> {
  return host({
    name: `the goal host (${fills})`,
    command: "pnpm",
    args: ["exec", "tsx", fixture("server.mts")],
    cwd: join(REPO_ROOT, "goals"),
    env: { ...process.env, GOAL_FILLS: fills, GOAL_PORT: String(port), GOAL_STATIC: staticDir, GOAL_OUT: join(scratch, "fills") },
    port,
    ready: "/healthz",
    readyLog: /goal host serving/,
  });
}

/** Open the page and wait until `text` is drawn, or a few seconds pass. What the page shows, as text. */
async function read(page: Page, origin: string, waitFor: string): Promise<{ text: string; alerts: string[]; goodColor: string | undefined }> {
  await page.goto(origin);
  await page.getByText(waitFor).first().waitFor({ timeout: 10_000 }).catch(() => undefined);
  // Every fill had its chance: the control's never land, so this is the settled page.
  await page.waitForTimeout(500);
  return {
    text: await page.locator("main").innerText(),
    alerts: await page.getByRole("alert").allInnerTexts(),
    goodColor: await page
      .locator("main")
      .getByText("good fill drawn")
      .first()
      .evaluate((node) => getComputedStyle(node).color, undefined, { timeout: 1_000 })
      .catch(() => undefined),
  };
}

await goal("app-kit › a ui slot fill draws", { model: "n/a" })
  .control("no-import", { mustFail: ["a:good"], alsoRed: ["a:one-react", "a:bundled", "a:styled", "a:in-place", "b:late"] })
  .control("no-stylesheet", { mustFail: ["a:styled"] })
  .setup(async ({ control, defer, host }) => {
    const builtHash = await buildPage(control);
    const browser = await launchChromium();
    defer(() => browser.close());
    const port = await freePort();
    const first = await startGoalHost(host, "good,bad", port);
    // The page's sign-in: the host reads this cookie on the view and on every fill's import.
    const signedIn = await browser.newContext();
    await signedIn.addCookies([{ name: "goal-session", value: "goal-user", url: first.origin }]);
    const page = await signedIn.newPage();
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    return { builtHash, port, first, page, consoleErrors };
  })
  .leg("a", "the page draws the good fill with the page's React, its library and stylesheet, and the bad one's error in its place", async ({ page, first: host, consoleErrors, check, fail, over, evidence }) => {
    const first = await read(page, host.origin, "good fill drawn");
    over("the page's text", first.text.split("\n").filter((line) => line.trim() !== ""));
    check("good", first.text.includes("good fill drawn, 2 times over"), `the good fill's text isn't on the page; it shows: ${JSON.stringify(first.text)}`);
    check("one-react", first.text.includes("page user: goal-user"), `the good fill didn't read the page's user through a hook; the page shows: ${JSON.stringify(first.text)}`);
    const secondReact = consoleErrors.filter((line) => /Invalid hook call|more than one copy of React/i.test(line));
    check("one-react", secondReact.length === 0, `the browser reported a second React: ${secondReact.join(" | ")}`);
    check("bundled", first.text.includes("library bundled"), `the good fill's clsx output isn't on the page`);
    // `fixtures/ui/good.css` colours the line rgb(12, 34, 56); the page's own colour is the browser's default.
    check("styled", first.goodColor === "rgb(12, 34, 56)", `the good fill's line isn't drawn in its stylesheet's colour; it is ${JSON.stringify(first.goodColor)}`);
    const badAlert = first.alerts.find((alert) => alert.includes("the bad fill threw on purpose"));
    if (badAlert === undefined) fail("in-place", `no error for the bad fill is drawn; alerts: ${JSON.stringify(first.alerts)}`);
    else check("in-place", badAlert.includes("The bad panel"), `the error doesn't name the bad fill's place: ${JSON.stringify(badAlert)}`);
    evidence(`first page: ${JSON.stringify(first.text)}; good fill's colour: ${first.goodColor}; alerts: ${JSON.stringify(first.alerts)}`);
  })
  .leg("b", "after a restart with one more plugin, its fill draws and the page is not rebuilt", async ({ page, port, first: firstHost, builtHash, host, check, evidence }) => {
    firstHost.stop();
    await firstHost.exited;
    const restarted = await startGoalHost(host, "good,bad,late", port);
    const second = await read(page, restarted.origin, "late fill drawn");
    check("late", second.text.includes("late fill drawn after a restart"), `the fill added after the restart isn't on the page; it shows: ${JSON.stringify(second.text)}`);
    check("no-rebuild", pageHash() === builtHash, "the page's bundle changed");
    evidence(`after restart: ${JSON.stringify(second.text)}; page bundle ${builtHash.slice(0, 12)} unchanged`);
  })
  .run();
