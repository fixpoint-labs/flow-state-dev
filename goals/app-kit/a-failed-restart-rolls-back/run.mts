/**
 * Goal check: when a restart the app asked for fails, whether its server fails
 * to build or a settings file fails to load, the app kit puts back the
 * settings files of the last good start, starts once more, and the settings
 * page shows what failed and what was put back. A cold start never rewrites
 * settings (FIX-3191).
 *
 * Model-free. Runs the fixture app's own command (`fixture/undo-app/bin.mts`,
 * built only on `createAppCli`) as a real process against a temp home and
 * working root, saves and restarts through the kit's admin flow as the page
 * does, and reads the server over HTTP, its pids and the files on disk, never
 * `last-failure.json` alone, a helper's return or the view's JSON (legs a to d).
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-failed-restart-rolls-back/run.mts
 * Controls: GOAL_CONTROL=no-rollback, GOAL_CONTROL=rollback-cold (see goal.md)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { freePort, REPO_ROOT } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_DIR = join(HERE, "fixture", "undo-app");
const BIN = join(APP_DIR, "bin.mts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const CLI = "packages/app/src/host/cli/cli.ts";

/** Build the app's Settings screen into its `dist/`, which `getAssetPath()` names. */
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
    `<!doctype html><html><head><meta charset="utf-8"><title>Settings</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`,
  );
}

/** The header the page sends on every admin change: the start secret `start` wrote for this account in the app's data root. */
const startSecret = (root: string) => ({ "x-fsd-start-secret": readFileSync(join(root, ".flow-state", "data", "undo-app", "start-secret"), "utf8").trim() });

/** The page's restart: the guarded admin action. */
const restart = (origin: string, root: string) => action(origin, "app-admin-guarded", "restart", {}, startSecret(root));

/** Run one action on the server at `origin` and read its stored output. */
async function action(origin: string, flow: string, name: string, input: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const sessionId = `goal-${Math.random().toString(36).slice(2)}`;
  const sent = await fetch(`${origin}/api/flows/${flow}/${sessionId}/actions/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ input, userId: "goal", sessionId }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await sent.json()) as { request?: { id?: string } };
  if (!sent.ok) throw new Error(`${name}: ${sent.status} ${JSON.stringify(body)}`);
  const id = body.request?.id;
  for (let i = 0; i < 50; i++) {
    const status = (await (await fetch(`${origin}/api/flows/${flow}/requests/${id}/status?include_result_output=true&userId=goal`, { headers })).json()) as {
      result?: { output?: unknown };
      status?: string;
      error?: unknown;
    };
    if (status.result?.output !== undefined) return status.result.output as Record<string, unknown>;
    if (status.status === "failed") throw new Error(`${name}: ${JSON.stringify(status)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${name}: no output for request ${id}`);
}

/** The pids the start hook saw, in order. */
function starts(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

await goal("app-kit › a failed restart rolls back", { model: "n/a", issue: "FIX-3191" })
  // The rollback skipped: a failed restart is recorded and the app stays down, as before this issue.
  .control("no-rollback", {
    patches: [{ module: CLI, from: "const undo = afterRestart \\? ", to: "const undo = false ? " }],
    mustFail: ["a:answers"],
    // The later legs restart the server leg a left up; with none up they only add noise.
    legs: ["a"],
  })
  // Every failed start rolls back, a cold one included: a person's own edit at the terminal is undone.
  .control("rollback-cold", {
    patches: [{ module: CLI, from: "const undo = afterRestart \\? ", to: "const undo = true ? " }],
    mustFail: ["d:untouched"],
    // The cold start puts settings back and starts once more, so it may serve until the leg's timeout ends it.
    alsoRed: ["d:exit"],
  })
  .setup(async ({ scratch, defer }) => {
    const home = join(scratch, "home");
    const root = join(scratch, "work", "undo");
    mkdirSync(home, { recursive: true });
    mkdirSync(root, { recursive: true });
    const startsLog = join(scratch, "starts.log");
    const failAll = join(scratch, "fail-all");
    // The goal's home, and no fsdev flag from the shell.
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !key.startsWith("FSDEV_")) env[key] = value;
    Object.assign(env, { HOME: home, UNDO_APP_DEFAULT_FOLDER: join(home, "UndoApp"), UNDO_APP_STARTS: startsLog, UNDO_APP_FAIL_ALL: failAll });
    const app = (args: string[], timeout = 60_000) => {
      const ran = spawnSync(TSX, [BIN, ...args], { cwd: scratch, env, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout });
      return { status: ran.status, signal: ran.signal, out: `${ran.stdout}${ran.stderr}` };
    };
    const settingsFile = join(root, ".flow-state", "settings.json");
    const good = `${JSON.stringify({ "undo-app": { title: "Title A" } }, null, 2)}\n`;
    const trusted = app(["init", root, "--trust"]);
    if (trusted.status !== 0) throw new Error(`init --trust failed: ${trusted.out}`);
    writeFileSync(settingsFile, good);
    await buildPages();
    const browser = await launchChromium();
    defer(() => browser.close());
    return { home, root, env, app, browser, settingsFile, good, startsLog, failAll, server: { origin: "", pid: 0 as unknown, log: () => "", host: undefined as unknown } };
  })
  .it("the app is built on the kit alone", ({ check }) => {
    for (const file of readdirSync(APP_DIR).filter((f) => /\.(m?ts|mjs|tsx)$/.test(f))) {
      check("anti-game", !/@flow-state-dev\/(workstation|fsdev)/.test(readFileSync(join(APP_DIR, file), "utf8")), `${file} imports Workstation or fsdev`);
    }
  })
  .leg("a", "a save the start hook rejects, then the page's restart: the app answers again on a new pid with the last good settings", async ({ host, env, root, settingsFile, good, server, check, evidence, until, say }) => {
    const port = await freePort();
    const started = await host({ name: "undo-app start", command: TSX, args: [BIN, "start", root, "--port", String(port), "--no-open"], cwd: root, env, port, readyLog: /API:/ });
    Object.assign(server, { origin: started.origin, log: started.log, host: started });
    const first = await action(started.origin, "undo", "info");
    check("good", first.title === "Title A", `the good start answered ${JSON.stringify(first)}`);
    // The page's save, then its restart: the title the start hook rejects.
    await action(started.origin, "app-admin", "saveSettings", { scope: "folder", value: { title: "bad B" } }, startSecret(root));
    check("saved", readFileSync(settingsFile, "utf8").includes("bad B"), "the save didn't reach settings.json");
    await restart(started.origin, root);
    say("restart asked; waiting for a new pid");
    const after = await until(
      () => action(started.origin, "undo", "info").catch(() => undefined),
      (answer) => answer !== undefined && answer.pid !== first.pid,
      { ms: 60_000, every: 500 },
    );
    if (!check("answers", after !== undefined && after.pid !== first.pid, `no new server answered on ${started.origin} after the failed restart: ${started.log().slice(-800)}`)) return;
    check("title", after!.title === "Title A", `the new server answered ${JSON.stringify(after)}, not the last good title`);
    const now = readFileSync(settingsFile, "utf8");
    check("file", now === good, `settings.json is ${JSON.stringify(now)}, not its text at the good start`);
    server.pid = after!.pid;
    evidence(`pid ${String(first.pid)} → (failed start) → ${String(after!.pid)} on ${started.origin}, title ${JSON.stringify(after!.title)}, settings.json equals the good start's text`);
  })
  .leg("e", "Chromium shows the settings page naming the setting put back", async ({ server, browser, check, evidence }) => {
    if (!check("served", server.origin !== "", "no server from leg a")) return;
    const page = await browser.newPage();
    await page.goto(server.origin);
    await page.locator("[data-rolled-back]").first().waitFor({ timeout: 15_000 }).catch(() => undefined);
    const drawn = await page.locator("main").innerText();
    await page.close();
    if (check("named", /Put back undo-app\.title in .*settings\.json/.test(drawn) && drawn.includes("failed-settings.folder.json"), `the page doesn't name the setting put back; it shows: ${JSON.stringify(drawn)}`)) {
      evidence(`the page drew ${JSON.stringify(drawn)}`);
    }
    check("no-value", !drawn.includes("bad B"), `the page shows the value that failed: ${JSON.stringify(drawn)}`);
  })
  .leg("b", "bad JSON written by hand, then the page's restart: undone the same way", async ({ server, root, settingsFile, good, check, evidence, until }) => {
    if (!check("served", server.origin !== "", "no server from leg a")) return;
    writeFileSync(settingsFile, "{ this is not json");
    await restart(server.origin, root);
    const after = await until(
      () => action(server.origin, "undo", "info").catch(() => undefined),
      (answer) => answer !== undefined && answer.pid !== server.pid,
      { ms: 60_000, every: 500 },
    );
    if (!check("answers", after !== undefined && after.pid !== server.pid, `no new server answered after the bad-JSON restart: ${server.log().slice(-800)}`)) return;
    check("title", after!.title === "Title A", `the new server answered ${JSON.stringify(after)}`);
    const now = readFileSync(settingsFile, "utf8");
    check("file", now === good, `settings.json is ${JSON.stringify(now)}, not the last good text`);
    server.pid = after!.pid;
    evidence(`bad JSON undone: pid ${String(after!.pid)} answers title ${JSON.stringify(after!.title)}`);
  })
  .leg("c", "when every start now fails, the command exits non-zero after exactly two child starts, settings.json the last good text", async ({ server, root, settingsFile, good, startsLog, failAll, check, evidence, until }) => {
    if (!check("served", server.origin !== "", "no server from leg a")) return;
    const host = server.host as { exited: Promise<void>; child: { exitCode: number | null; signalCode: string | null } };
    await action(server.origin, "app-admin", "saveSettings", { scope: "folder", value: { title: "bad C" } }, startSecret(root));
    const before = starts(startsLog).length;
    writeFileSync(failAll, "");
    await restart(server.origin, root);
    const ended = await until(
      () => host.child.exitCode !== null || host.child.signalCode !== null,
      (done) => done,
      { ms: 60_000, every: 300 },
    );
    rmSync(failAll, { force: true });
    if (!check("exit", ended && host.child.exitCode !== 0 && host.child.exitCode !== null, `the command didn't exit non-zero: exit ${host.child.exitCode}, signal ${host.child.signalCode}: ${server.log().slice(-800)}`)) return;
    const children = starts(startsLog).length - before;
    check("two-starts", children === 2, `${children} child starts after the restart, not 2: ${starts(startsLog).join(", ")}`);
    const now = readFileSync(settingsFile, "utf8");
    check("file", now === good, `settings.json is ${JSON.stringify(now)}, not the last good text`);
    evidence(`exit ${host.child.exitCode} after ${children} child starts; settings.json is the last good text`);
  })
  .leg("d", "a cold start on bad settings exits non-zero and leaves settings.json byte for byte as written", async ({ app, root, settingsFile, check, evidence }) => {
    const bad = `{"undo-app":{"title":"bad D"}}`;
    writeFileSync(settingsFile, bad);
    const port = await freePort();
    const ran = app(["start", root, "--port", String(port), "--no-open"], 45_000);
    check("exit", ran.status !== 0 && ran.status !== null, `the cold start exited ${ran.status} (signal ${ran.signal}): ${ran.out.slice(-600)}`);
    const now = readFileSync(settingsFile, "utf8");
    if (check("untouched", now === bad, `settings.json was rewritten to ${JSON.stringify(now)}`)) evidence(`cold start exited ${ran.status}; settings.json byte for byte as written`);
  })
  .run();
