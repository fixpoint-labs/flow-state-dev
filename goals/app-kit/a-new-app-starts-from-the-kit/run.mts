/**
 * Goal check: a new app gets `init`, `start` and `doctor` from the app kit
 * alone, served by the one host under the one restart parent, and fsdev and
 * Shift Manager serve through that same host (FIX-3181). The app's start hook
 * builds its kits' UI fills from the folder it opened, and its page draws a
 * plugin's fill in a real browser (FIX-3189).
 *
 * Model-free. Runs the fixture app's own command (`fixture/note-app/bin.mts`,
 * built only on `createAppCli`) and `fsdev dev --app` as real processes against
 * a temp home and working root, and reads the running servers, the trust record
 * and the disk, never the CLI's return value.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-new-app-starts-from-the-kit/run.mts
 * Controls: GOAL_CONTROL=init-trusts-unasked, GOAL_CONTROL=no-ui-fills (see goal.md)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { freePort, REPO_ROOT } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_DIR = join(HERE, "fixture", "note-app");
const BIN = join(APP_DIR, "bin.mts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");

/** Build the app's pages into its `dist/`, which `getAssetPath()` names: a page that draws the app's panels and knows no fill. */
async function buildPages(): Promise<void> {
  const dist = join(APP_DIR, "dist");
  await build({
    entryPoints: [join(APP_DIR, "page.tsx")],
    bundle: true,
    outfile: join(dist, "app.js"),
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  writeFileSync(
    join(dist, "index.html"),
    `<!doctype html><html><head><meta charset="utf-8"><meta name="app" content="goal-note-app-page"><title>Notes</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`,
  );
}

/** The trust record's entry for `root`, as on disk under `home`. */
function trustEntry(home: string, root: string): { trusted?: boolean } | undefined {
  const file = join(home, ".flow-state", "trust.json");
  if (!existsSync(file)) return undefined;
  const record = JSON.parse(readFileSync(file, "utf8")) as Record<string, { trusted?: boolean }>;
  return record[join(realpathSync(root), ".flow-state")];
}

/** Run one action on the server at `origin` and read its stored output. */
async function action(origin: string, flow: string, name: string): Promise<Record<string, unknown>> {
  const sessionId = `goal-${Math.random().toString(36).slice(2)}`;
  const sent = await fetch(`${origin}/api/flows/${flow}/${sessionId}/actions/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input: {}, userId: "goal", sessionId }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await sent.json()) as { request?: { id?: string } };
  if (!sent.ok) throw new Error(`${name}: ${sent.status} ${JSON.stringify(body)}`);
  const id = body.request?.id;
  for (let i = 0; i < 50; i++) {
    const status = (await (await fetch(`${origin}/api/flows/${flow}/requests/${id}/status?include_result_output=true&userId=goal`)).json()) as {
      result?: { output?: unknown };
    };
    if (status.result?.output !== undefined) return status.result.output as Record<string, unknown>;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${name}: no output for request ${id}`);
}

await goal("app-kit › it starts a new app from the kit", { model: "n/a", issue: "FIX-3181" })
  // init grants trust without anyone confirming: the side effect A1 forbids.
  .control("init-trusts-unasked", {
    patches: [{ module: "packages/app/src/host/cli/confirm-trust.ts", from: "let yes = o\\.trust;", to: "let yes = true;" }],
    mustFail: ["a:untrusted"],
    alsoRed: ["a:says-how"],
  })
  // The app's start hook never takes the kit's fills step: its kits' fills are neither built nor served.
  .control("no-ui-fills", {
    patches: [
      { module: "goals/app-kit/a-new-app-starts-from-the-kit/fixture/note-app/app.mts", from: "const fills = await opened\\.uiFills\\(kits, \\{ root: import\\.meta\\.url \\}\\);", to: "" },
      { module: "goals/app-kit/a-new-app-starts-from-the-kit/fixture/note-app/app.mts", from: "kits: \\[\\.\\.\\.kits, fills\\.kit\\],\\s*adapters: \\[fills\\.adapter\\],", to: "kits," },
    ],
    mustFail: ["c:fill"],
  })
  .setup(async ({ scratch, defer }) => {
    const home = join(scratch, "home");
    const root = join(scratch, "work", "notes");
    mkdirSync(home, { recursive: true });
    mkdirSync(root, { recursive: true });
    // The goal's home, and no fsdev flag from the shell.
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !key.startsWith("FSDEV_")) env[key] = value;
    Object.assign(env, { HOME: home, NOTE_APP_DEFAULT_FOLDER: join(home, "NoteApp") });
    // stdin is a pipe, not a terminal: init has nobody to ask.
    const app = (args: string[], cwd = scratch) => {
      const ran = spawnSync(TSX, [BIN, ...args], { cwd, env, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 60_000 });
      return { status: ran.status ?? 1, out: `${ran.stdout}${ran.stderr}` };
    };
    await buildPages();
    const browser = await launchChromium();
    defer(() => browser.close());
    return { home, root, env, app, browser };
  })
  .it("the app is built on the kit alone", ({ check }) => {
    for (const file of readdirSync(APP_DIR).filter((f) => /\.(m?ts|mjs)$/.test(f))) {
      check("anti-game", !/@flow-state-dev\/(workstation|fsdev)/.test(readFileSync(join(APP_DIR, file), "utf8")), `${file} imports Workstation or fsdev`);
    }
  })
  .leg("a", "init with no terminal and no --trust writes the folder and leaves it untrusted", ({ app, home, root, check, evidence }) => {
    const a = app(["init", root]);
    check("init", a.status === 0 && existsSync(join(root, ".flow-state", "settings.json")), `exited ${a.status}, settings.json ${existsSync(join(root, ".flow-state", "settings.json"))}: ${a.out.slice(-400)}`);
    check("untrusted", trustEntry(home, root)?.trusted !== true, "init with no terminal and no --trust recorded trust");
    check("says-how", a.out.includes("init --trust"), `init didn't name how to trust the folder: ${a.out.slice(-300)}`);
    evidence(`trust after a bare init ${JSON.stringify(trustEntry(home, root) ?? null)}`);
  })
  .leg("b", "init --trust records trust", ({ app, home, root, check }) => {
    app(["init", root, "--trust"]);
    check("trusted", trustEntry(home, root)?.trusted === true, "init --trust recorded no trust");
    writeFileSync(join(root, ".flow-state", "settings.json"), JSON.stringify({ "note-app": { title: "Goal notes" } }));
  })
  .leg("c", "start, run inside the folder, serves its settings, data root and a plugin's UI fill, and restarts on exit 75", async ({ host, env, root, browser, check, evidence, until }) => {
    const port = await freePort();
    const started = await host({ name: "c: note-app start", command: TSX, args: [BIN, "start", "--port", String(port), "--no-open"], cwd: root, env, port, readyLog: /API:/ });
    check("pages", (await (await fetch(`${started.origin}/`)).text()).includes("goal-note-app-page"), "the app's own pages are not at the root");
    check("folder", started.log().includes(`Folder: ${root}`) && started.log().includes("this folder has .flow-state/settings.json"), `the banner doesn't name this folder as the one opened: ${started.log().slice(-600)}`);
    const first = await action(started.origin, "notes", "info");
    const dataRoot = join(root, ".flow-state", "data", "note-app");
    check("settings", first.title === "Goal notes", `title ${JSON.stringify(first.title)}, not settings.json's`);
    check("data", first.dataRoot === dataRoot && existsSync(join(dataRoot, "notes.sqlite")), `data root ${JSON.stringify(first.dataRoot)}, store at ${dataRoot}: ${existsSync(join(dataRoot, "notes.sqlite"))}`);
    evidence(`${started.origin} answered ${JSON.stringify(first)}`);

    // The page knows no fill: the plugin's draws only if the start hook built and served it.
    const page = await browser.newPage();
    await page.goto(started.origin);
    await page.getByText("pinned notes for").first().waitFor({ timeout: 15_000 }).catch(() => undefined);
    const drawn = await page.locator("main").innerText();
    await page.close();
    if (check("fill", drawn.includes("pinned notes for goal-user"), `the plugin's fill isn't drawn on the app's page; it shows: ${JSON.stringify(drawn)}`)) {
      evidence(`the page drew ${JSON.stringify(drawn)}`);
    }

    await action(started.origin, "notes", "restart");
    const after = await until(
      () => action(started.origin, "notes", "info").catch(() => undefined),
      (answer) => answer !== undefined && answer.pid !== first.pid,
      { ms: 30_000, every: 300 },
    );
    if (check("restart", after !== undefined && after.pid !== first.pid, `no new server answered on the same address after exit 75: ${started.log().slice(-600)}`)) {
      evidence(`after exit 75, pid ${String(first.pid)} → ${String(after!.pid)} on the same port`);
    }
  })
  .leg("d", "doctor lists the harnesses' readiness and the trust, and passes on this folder", ({ app, root, check }) => {
    const d = app(["doctor", root]);
    check("readiness", /Goal harness.*not set up/.test(d.out), `doctor lists no harness readiness: ${d.out}`);
    check("trust", /Trust\s+trusted/.test(d.out), `doctor doesn't report the folder's trust: ${d.out}`);
    check("exit", d.status === 0, `doctor exited ${d.status} on a healthy folder: ${d.out}`);
  })
  .leg("e", "fsdev dev --app serves the same app through the same host, and so does Shift Manager", async ({ host, env, scratch, check, evidence }) => {
    const port = await freePort();
    const dev = await host({
      name: "e: fsdev dev --app",
      command: TSX,
      args: [FSDEV, "dev", "--app", join(APP_DIR, "index.mjs"), "--config", join(APP_DIR, "fsdev.config.mts"), "--port", String(port), "--no-open"],
      cwd: scratch,
      env,
      port,
      readyLog: /API:/,
    });
    check("fsdev-pages", (await (await fetch(`${dev.origin}/`)).text()).includes("goal-note-app-page"), "fsdev dev --app doesn't serve the app's pages");
    const answer = await action(dev.origin, "notes", "info");
    check("fsdev-api", answer.title === "from fsdev", JSON.stringify(answer));
    evidence(`fsdev dev --app answered ${JSON.stringify(answer)}`);

    for (const file of ["packages/fsdev/src/commands/dev.ts", "packages/shift-manager/cli/bin.ts"]) {
      const source = readFileSync(join(REPO_ROOT, file), "utf8");
      check("one-host", /\brunAppHost\(/.test(source), `${file} doesn't serve through the app kit's runAppHost`);
      check("one-host", !/import\s*\{[^}]*\bserve\b[^}]*\}\s*from\s*["']@flow-state-dev\/node["']/.test(source), `${file} still serves on its own: it imports serve()`);
      if (file.startsWith("packages/shift-manager")) check("one-host", !/executeDevCommand/.test(source), `${file} still calls fsdev's executeDevCommand`);
    }
  })
  .run();
