/**
 * Goal check: the closure of the app-kit epic. An app built on FSD boots from
 * its `.flow-state/` folder through the app kit alone: settings, keys, data, UI
 * fills and plugin settings pages all come from that folder, nothing writes
 * `.fsdev/`, and Teammates keeps no host code of its own (FIX-3182).
 *
 * Legs a, c, d and the repository check (`r`) run the cross-child path on one
 * app and one host; leg b runs the two commands that show Teammates keeps no
 * host code. Teammates' own goal (`goals/teammates-lab/runs-from-its-folder`)
 * is the rest of leg b, run beside this one on the same commit.
 *
 * Model-free: leg d's model calls go to a local OpenAI-compatible endpoint
 * that records the key each request carries. Every leg reads the page, HTTP
 * answers, the disk, git and the recorded request headers, never a helper's
 * return.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/an-app-boots-from-its-folder/run.mts
 * Controls: see goal.md (one or more per leg)
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "esbuild";
import { createClient } from "@flow-state-dev/client";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { enablePlugin, FOLDER_ENV_REFUSED } from "@flow-state-dev/app/host";
import { treeHash } from "@flow-state-dev/engine/folder";
import { principalFolder } from "@flow-state-dev/workspace/internal";
import { freePort, intentFreeEnv, modulePatchEnv, REPO_ROOT, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { handle } from "../../../scripts/packed-install/fixtures/stub-model.mjs";
import { CALLERS, EVALUATOR_MODEL } from "./fixture/team-app/app.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const BOOT = join(FIXTURE, "boot-app");
const TEAM = join(FIXTURE, "team-app");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const TEAMMATES = join(REPO_ROOT, "packages/teammates/bin/teammates.mjs");
/** Drawn per run, so nothing below can be keyed on a literal. */
const STAMP = Math.random().toString(36).slice(2, 10);
const OPERATOR = "goal-operator";
/** The commit before FIX-3169 merged: leg b's control runs its two commands there. */
const BEFORE_3169 = "c0aa26a3cf";

/** The names a found env file must never set: every listed one, and one per pattern family. */
const REFUSED_NAMES = [
  ...FOLDER_ENV_REFUSED.names,
  "OPENAI_BASE_URL",
  "ANTHROPIC_BASE_URL",
  "OPENAI_API_BASE",
  "LD_PRELOAD",
  "DYLD_INSERT_LIBRARIES",
  "GIT_DIR",
  "NPM_CONFIG_PREFIX",
  "COREPACK_HOME",
];
/** Names the launch environment must keep for the processes to run at all: their folder lines can't be told apart from launch's, so they are planted but not counted. */
const LAUNCH_KEPT = new Set(["HOME", "NODE_OPTIONS"]);

// The controls' patches, applied as the code loads (goals/lib/module-patch), nothing written to the checkout.
const PATCH = {
  /** The host writes no info/exclude line; the only guard is a data/.gitignore in the checkout. As FIX-3177's own control. */
  gitignoreGuard: {
    module: "packages/workspace/src/worktree.ts",
    from: String.raw`await writeExcludeRule\(\(args\) => git\(repo, args, left\(\)\), repo, ignored\.rule\);`,
    to: `{ const d = join(checkout, ".flow-state", "data"); mkdirSync(d, { recursive: true }); writeFileSync(join(d, ".gitignore"), "*\\n"); }`,
  },
  /** A principal's folder keyed on the user id alone. */
  userIdOnly: {
    module: "packages/workspace/src/segments.ts",
    from: String.raw`return path\.join\(root, componentSegment\(principal\.tenantId\), componentSegment\(principal\.orgId\), componentSegment\(principal\.userId\)\);`,
    to: "return path.join(root, componentSegment(principal.userId));",
  },
  /** A principal's folder keyed on tenant and user only. */
  noOrgSegment: {
    module: "packages/workspace/src/segments.ts",
    from: String.raw`return path\.join\(root, componentSegment\(principal\.tenantId\), componentSegment\(principal\.orgId\), componentSegment\(principal\.userId\)\);`,
    to: "return path.join(root, componentSegment(principal.tenantId), componentSegment(principal.userId));",
  },
  /** The kit's loader reads ~/.flow-state/.env again, as a layer over the install's keys (before FIX-3230). */
  userFileLayer: {
    module: "packages/app/src/keys.ts",
    from: String.raw`const ignored = holdsKeys\(home\) \? \[home\] : \[\];`,
    to: 'const ignored: string[] = []; if (existsSync(home)) fill(home, parseEnv(readFileSync(home, "utf8")) as Record<string, string>, false);',
  },
} satisfies Record<string, ModulePatch>;

/** Leg c's scripted coder: its `duringRun` is the careless run in `fixture/careless-run.mts`. */
const CARELESS_RUN: ModulePatch = {
  module: "packages/harness-manager/src/scripted-harness.ts",
  from: String.raw`duringRun: commitScriptedWork,`,
  to: `duringRun: async (run) => (await import(${JSON.stringify(join(FIXTURE, "careless-run.mts"))})).duringRun(run),`,
};

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.email=goal@example.com", "-c", "user.name=goal", ...args], { cwd, encoding: "utf8" }).trim();

/** A fresh repository with one commit and no ignore file of any kind. */
function repository(root: string): string {
  mkdirSync(root, { recursive: true });
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "README.md"), `scratch ${STAMP}\n`);
  git(root, "add", "README.md");
  git(root, "commit", "-q", "-m", "base");
  return root;
}

/** The launch environment a process gets: the goal's home, no fsdev flag, no key or refused name of this machine's. */
function launchEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  const refused = new Set(REFUSED_NAMES.map((n) => n.toLowerCase()));
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || key.startsWith("FSDEV_") || key.startsWith("TEAMMATES_")) continue;
    if (/_API_KEY$|_BASE_URL$|_API_BASE$/.test(key)) continue;
    if (refused.has(key.toLowerCase()) && !LAUNCH_KEPT.has(key)) continue;
    env[key] = value;
  }
  return { ...env, HOME: home, NO_COLOR: "1", ...extra };
}

/** Run one action on `origin` as `headers` say, and read its stored output (or its error). */
async function action(origin: string, flow: string, name: string, input: unknown, options: { userId?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; output?: any; error?: string }> {
  const sessionId = `goal-${Math.random().toString(36).slice(2)}`;
  const headers = { "content-type": "application/json", ...(options.headers ?? {}) };
  const sent = await fetch(`${origin}/api/flows/${flow}/${sessionId}/actions/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ input, sessionId, ...(options.userId === undefined ? {} : { userId: options.userId }) }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await sent.json().catch(() => ({}))) as { request?: { id?: string } };
  if (!sent.ok) return { status: sent.status, error: JSON.stringify(body) };
  const id = body.request?.id;
  const who = options.userId === undefined ? "" : `&userId=${options.userId}`;
  for (let i = 0; i < 200; i++) {
    const read = await fetch(`${origin}/api/flows/${flow}/requests/${id}/status?include_result_output=true${who}`, { headers: options.headers ?? {} });
    const status = (await read.json()) as { result?: { output?: unknown; error?: unknown }; status?: string; error?: unknown };
    if (status.result?.output !== undefined) return { status: sent.status, output: status.result.output };
    if (status.status === "failed" || status.status === "errored") return { status: 500, error: JSON.stringify(status.result?.error ?? status.error ?? status) };
    await sleep(100);
  }
  return { status: 504, error: `no output for request ${id}` };
}

/** Every regular file under `dir`, links not followed. */
function regularFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return regularFiles(path);
    return entry.isFile() ? [path] : [];
  });
}

/** Every source file of the fixtures. */
const fixtureSources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "dist" || entry.name === "node_modules" ? [] : fixtureSources(path);
    return /\.(m?ts|tsx|mjs)$/.test(entry.name) ? [path] : [];
  });

/** A control for leg a: the page's loader of a fill (`load-fill.ts`) imports the fill's module and links no stylesheet. */
const fillJsOnly: Plugin = {
  name: "goal-control-fill-js-only",
  setup(on) {
    on.onLoad({ filter: /packages[\\/]app[\\/]src[\\/]react[\\/]load-fill\.ts$/ }, () => ({
      contents:
        "export const fillHref = (url: string, base: string) => new URL(url, base).href;\n" +
        "export const importFill = (url: string) => import(/* @vite-ignore */ new URL(url, document.baseURI).href);\n" +
        "export const loadFillStylesheet = () => Promise.resolve();",
      loader: "ts",
    }));
  },
};

/** Build the app's pages into `dist`, this run's own folder, which `getAssetPath()` names through `GOAL_APP_DIST`: its panels and its Settings screen, knowing no fill and no plugin. */
async function buildPages(control: string, dist: string): Promise<void> {
  await build({
    entryPoints: [join(BOOT, "page.tsx")],
    bundle: true,
    outfile: join(dist, "app.js"),
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
    plugins: control === "fill-js-only" ? [fillJsOnly] : [],
  });
  writeFileSync(
    join(dist, "index.html"),
    `<!doctype html><html><head><meta charset="utf-8"><meta name="app" content="goal-boot-app-page"><title>Boot</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`,
  );
}

/** A local OpenAI-compatible endpoint that answers every call and records the key each carried. */
async function modelEndpoint(): Promise<{ base: string; calls: { path: string; model: string; key: string }[]; close: () => Promise<void> }> {
  const calls: { path: string; model: string; key: string }[] = [];
  // The evaluator asks for one JSON value per question; the generator takes any text.
  const answer = (model: string) => (model === EVALUATOR_MODEL.split("/")[1] ? JSON.stringify({ q0: 0.9 }) : "Hello from the goal's endpoint.");
  const server = createServer((req, res) => handle(req, res, ({ path, model, key }: { path: string; model: string; key: string }) => calls.push({ path, model, key }), answer));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, calls, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

await goal("app-kit › an app boots from its folder", { model: "n/a", issue: "FIX-3182" })
  // a: the page loads a fill's module and not its stylesheet (as before FIX-3203).
  .control("fill-js-only", { mustFail: ["a:fill"], legs: ["a"] })
  // b: the two commands on the commit before FIX-3169 merged.
  .control("before-3169", { mustFail: ["b:files", "b:matches"], legs: ["b"] })
  // c: the host writes no info/exclude line (FIX-3177's guard taken out).
  .control("gitignore-guard", { patches: [PATCH.gitignoreGuard], mustFail: ["c:porcelain"], legs: ["c"] })
  // d: data keyed on the user id alone: the tenant-only pair (and the org-only pair) share a folder.
  .control("user-id-only-paths", { patches: [PATCH.userIdOnly], mustFail: ["d:isolated"], alsoRed: ["d:paths"], legs: ["d"] })
  // d: paths keyed on tenant and user only: the org-only pair share a folder.
  .control("no-org-segment", { patches: [PATCH.noOrgSegment], mustFail: ["d:isolated"], alsoRed: ["d:paths"], legs: ["d"] })
  // d: the kit's loader reads ~/.flow-state/.env again as a layer over the install's keys.
  .control("user-file-layer", { patches: [PATCH.userFileLayer], mustFail: ["d:app-key"], legs: ["d"] })
  // r: a `.fsdev` path planted in a file outside core, tracked, must turn the spelling test red; then removed.
  .control("planted-fsdev", { mustFail: ["r:spelling"], legs: ["r"] })
  .setup(async ({ scratch, control, defer }) => {
    const home = join(scratch, "home");
    mkdirSync(join(home, ".flow-state"), { recursive: true });
    // The run's own home: the user scope, the trust record and the plugin enables are the goal's.
    process.env.HOME = home;
    const head = git(REPO_ROOT, "rev-parse", "HEAD");
    return { home, head, control };
  })
  .it("the fixtures are built on the kit alone, and the run is on one commit", ({ head, check, evidence }) => {
    for (const file of fixtureSources(FIXTURE)) {
      check("anti-game", !/@flow-state-dev\/(teammates|fsdev)/.test(readFileSync(file, "utf8")), `${relative(FIXTURE, file)} imports Teammates or fsdev`);
    }
    evidence(`pinned commit ${head}`);
  })
  .leg("a", "a new app on createAppCli alone: init, its folder's settings and data, a plugin's styled fill and settings page, a linked settings file refused, refused env names, and git", async ({ home, scratch, control, host, check, over, evidence, until, defer }) => {
    const root = repository(join(scratch, "work", "boot"));
    const BIN = join(BOOT, "bin.mts");
    // The pages are built per run, under its scratch folder, never in the fixture: a concurrent run serves its own.
    const dist = join(scratch, `boot-dist-${STAMP}`);
    const env = launchEnv(home, { BOOT_APP_DEFAULT_FOLDER: join(home, "BootApp"), GOAL_APP_DIST: dist });
    const app = (args: string[], cwd = scratch) => {
      const ran = spawnSync(TSX, [BIN, ...args], { cwd, env, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 60_000 });
      return { status: ran.status ?? 1, out: `${ran.stdout}${ran.stderr}` };
    };
    const trustFile = join(home, ".flow-state", "trust.json");
    const trusted = () => existsSync(trustFile) && (JSON.parse(readFileSync(trustFile, "utf8")) as Record<string, { trusted?: boolean }>)[join(realpathSync(root), ".flow-state")]?.trusted === true;

    // a:init · init writes the folder, and trusts it only with --trust.
    const bare = app(["init", root]);
    const settingsFile = join(root, ".flow-state", "settings.json");
    check("init", bare.status === 0 && existsSync(settingsFile) && !trusted(), `a bare init exited ${bare.status}, settings.json ${existsSync(settingsFile)}, trusted ${trusted()}: ${bare.out.slice(-300)}`);
    const granted = app(["init", root, "--trust"]);
    check("init", granted.status === 0 && trusted(), `init --trust exited ${granted.status}, trusted ${trusted()}: ${granted.out.slice(-300)}`);

    // The folder: the app's own setting, a plugin with its package.json → flowState.config, enabled, and a key file planting every refused name.
    const title = `Boot ${STAMP}`;
    writeFileSync(settingsFile, `${JSON.stringify({ "boot-app": { title } }, null, 2)}\n`);
    const pluginDir = join(root, ".flow-state", "plugins", "pinned");
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(join(pluginDir, "package.json"), JSON.stringify({ name: "pinned", version: "0.1.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: { config: { type: "object", properties: { greeting: { type: "string", title: "Greeting" } }, additionalProperties: false } } }, null, 2));
    await enablePlugin({ workingRoot: root, trust: { trusted: true } }, "folder", "pinned", await treeHash(pluginDir));
    const planted = REFUSED_NAMES.map((name) => `${name}=goal-refused-${name}`).join("\n");
    writeFileSync(join(root, ".flow-state", ".env"), `${planted}\nGOAL_FOLDER_ONLY=folder\n`);
    const counted = REFUSED_NAMES.filter((name) => !LAUNCH_KEPT.has(name));

    await buildPages(control, dist);
    const port = await freePort();
    const started = await host({ name: "a: boot-app start", command: TSX, args: [BIN, "start", "--port", String(port), "--no-open"], cwd: root, env, port, readyLog: /API:/ });
    const first = (await action(started.origin, "boot", "info", {}, { userId: OPERATOR })).output ?? {};
    const dataRoot = join(root, ".flow-state", "data", "boot-app");
    check("settings", first.title === title, `title ${JSON.stringify(first.title)}, not the folder settings.json's ${JSON.stringify(title)}`);
    check("data", first.dataRoot === dataRoot && existsSync(join(dataRoot, "boot.sqlite")), `data root ${JSON.stringify(first.dataRoot)}, store at ${dataRoot}: ${existsSync(join(dataRoot, "boot.sqlite"))}`);
    // The folder's file was read (its own name is set), and none of the refused names reached the app.
    over("a · refused names planted in the folder .env", counted);
    check("refused", first.folderOnly === "folder" && Array.isArray(first.refused) && first.refused.length === 0, `start: folder file read ${first.folderOnly === "folder"}, refused names the app holds ${JSON.stringify(first.refused)}`);
    evidence(`start answered title ${JSON.stringify(first.title)}, data root ${first.dataRoot}, ${counted.length} refused names planted and ${first.refused?.length} held`);

    // a:fill · the plugin's fill is drawn, and its stylesheet's rule applies.
    const browser = await launchChromium();
    defer(() => browser.close());
    const page = await browser.newPage();
    // At the address `start` prints: the secret it wrote for this account, which the page sends with each admin change.
    const secret = readFileSync(join(dataRoot, "start-secret"), "utf8").trim();
    await page.goto(`${started.origin}/?fsd-start-secret=${encodeURIComponent(secret)}`);
    const line = page.getByText(`pinned for ${OPERATOR}`).first();
    await line.waitFor({ timeout: 15_000 }).catch(() => undefined);
    const drawn = await page.locator("main").innerText();
    const colour = await line.evaluate((node) => getComputedStyle(node).color, undefined, { timeout: 2_000 }).catch(() => "(not drawn)");
    if (check("fill", drawn.includes(`pinned for ${OPERATOR}`) && colour === "rgb(12, 34, 56)", `the fill's line ${drawn.includes(`pinned for ${OPERATOR}`) ? "is" : "isn't"} drawn, in ${colour} (its stylesheet gives rgb(12, 34, 56)); the page shows ${JSON.stringify(drawn.slice(0, 300))}`)) {
      evidence(`the fill drew "pinned for ${OPERATOR}" in ${colour}`);
    }

    // a:page · the plugin's settings page saves a value; after the restart (exit 75) the app reads it.
    const greeting = `hello ${STAMP}`;
    const section = page.locator('section[data-plugin="pinned"][data-scope="folder"]');
    await section.locator("form").waitFor({ timeout: 15_000 }).catch(() => undefined);
    await section.locator('[data-field="plugins.pinned.greeting"] input').fill(greeting, { timeout: 5_000 }).catch(() => undefined);
    await section.getByRole("button", { name: "Save" }).click({ timeout: 5_000 }).catch(() => undefined);
    const saved = await until(() => (JSON.parse(readFileSync(settingsFile, "utf8")) as { plugins?: { pinned?: { greeting?: string } } }).plugins?.pinned?.greeting, (v) => v === greeting, { ms: 10_000 });
    await page.close();
    await action(started.origin, "app-admin-guarded", "restart", {}, { userId: OPERATOR, headers: { "x-fsd-start-secret": secret } });
    const after = await until(
      async () => (await action(started.origin, "boot", "info", {}, { userId: OPERATOR }).catch(() => ({ output: undefined }))).output,
      (answer) => answer !== undefined && answer.pid !== first.pid,
      { ms: 45_000, every: 500 },
    );
    if (check("page", saved === greeting && after?.pid !== first.pid && after?.greeting === greeting, `the page saved ${JSON.stringify(saved)} to the folder file; after exit 75 pid ${first.pid} → ${after?.pid}, the app read greeting ${JSON.stringify(after?.greeting)}`)) {
      evidence(`the settings page saved plugins.pinned.greeting; after exit 75, pid ${first.pid} → ${after!.pid}, the app read ${JSON.stringify(after!.greeting)}`);
    }

    // a:link · a folder settings.json that is a link to the user's is refused; the user's bytes never land in the folder.
    const userFile = join(home, ".flow-state", "settings.json");
    const userBytes = `user-bytes-${STAMP}`;
    writeFileSync(userFile, `${JSON.stringify({ "boot-app": { title: userBytes }, note: userBytes }, null, 2)}\n`);
    const userBefore = readFileSync(userFile, "utf8");
    rmSync(settingsFile);
    symlinkSync(userFile, settingsFile);
    const linkedSave = await action(started.origin, "app-admin", "saveSettings", { scope: "folder", value: { title: "a linked save" } }, { userId: OPERATOR, headers: { "x-fsd-start-secret": secret } });
    const stillLink = lstatSync(settingsFile).isSymbolicLink();
    const leaked = regularFiles(join(root, ".flow-state")).filter((file) => !file.startsWith(dataRoot) && readFileSync(file, "utf8").includes(userBytes));
    check("link", linkedSave.output === undefined && stillLink && leaked.length === 0 && readFileSync(userFile, "utf8") === userBefore, `the save through a linked folder settings.json answered ${JSON.stringify(linkedSave.output ?? linkedSave.error).slice(0, 200)}; still a link ${stillLink}; the user's bytes in ${JSON.stringify(leaked)}; user file unchanged ${readFileSync(userFile, "utf8") === userBefore}`);
    evidence(`a save through a linked settings.json was refused (${(linkedSave.error ?? "").slice(0, 120)}), the link kept, the user file unchanged`);
    started.stop();

    // a:refused, under fsdev dev --app: a .env.local in the trusted folder sets none of the refused names.
    writeFileSync(join(root, ".env.local"), `${planted}\nGOAL_LOCAL_ONLY=local\n`);
    const devPort = await freePort();
    const dev = await host({
      name: "a: fsdev dev --app",
      command: TSX,
      args: [FSDEV, "dev", "--app", join(BOOT, "index.mjs"), "--config", join(BOOT, "fsdev.config.mts"), "--port", String(devPort), "--no-open"],
      cwd: root,
      env,
      port: devPort,
      readyLog: /API:/,
    });
    const fromDev = (await action(dev.origin, "boot", "info", {}, { userId: OPERATOR })).output ?? {};
    check("refused", fromDev.local === "local" && Array.isArray(fromDev.refused) && fromDev.refused.length === 0, `fsdev dev --app: .env.local read ${fromDev.local === "local"}, refused names the app holds ${JSON.stringify(fromDev.refused)}`);
    evidence(`fsdev dev --app read the .env.local and holds ${fromDev.refused?.length} of the refused names`);
    dev.stop();

    // a:git · after all of it, git sees nothing under .flow-state/data/ and no .env.
    const porcelain = git(root, "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean).map((l) => l.slice(3));
    const bad = porcelain.filter((p) => p.startsWith(".flow-state/data/") || p.split("/").pop() === ".env");
    check("git", bad.length === 0, `git status names ${JSON.stringify(bad)}`);
    evidence(`git status --porcelain --untracked-files=all names ${JSON.stringify(porcelain)}`);
  })
  .leg("b", "Teammates keeps no host code: no host file of its own, and no env parser, supervisor or fsdev import", ({ control, check, evidence }) => {
    const rev = control === "before-3169" ? BEFORE_3169 : "HEAD";
    const dirs = ["packages/teammates/cli", "packages/teammates/server", "packages/teammates/src"];
    const listed = execFileSync("git", ["ls-tree", "-r", "--name-only", rev, "--", ...dirs], { cwd: REPO_ROOT, encoding: "utf8" }).split("\n");
    const files = listed.filter((f) => /\/(init|doctor|supervise|open|settings|env-file)\.ts$/.test(f));
    const grep = spawnSync("git", ["grep", "-nE", String.raw`parseEnv|superviseServer|"@flow-state-dev/fsdev"`, rev, "--", ...dirs], { cwd: REPO_ROOT, encoding: "utf8" });
    const matches = grep.stdout.split("\n").filter(Boolean);
    const inFiles = new Set(matches.map((m) => m.split(":")[1]));
    check("files", files.length === 0, `${rev}: ${files.length} host files: ${files.join(", ")}`);
    check("matches", matches.length === 0, `${rev}: ${matches.length} matches in ${inFiles.size} files: ${[...inFiles].join(", ")}`);
    evidence(`on ${rev}: ${files.length} host files, ${matches.length} matches in ${inFiles.size} files`);
  })
  .leg("c", "the real teammates command in a repository that ignores nothing: a run asks a stamped question, deletes data/.gitignore and stages everything; the task holds on the question and git stages nothing", async ({ home, scratch, control, check, evidence, defer }) => {
    const repo = repository(join(scratch, "work", "team"));
    const record = join(scratch, "c-record.json");
    // The control's patch reaches this child too, beside the careless run's.
    const patches = [CARELESS_RUN, ...(control === "gitignore-guard" ? [PATCH.gitignoreGuard] : [])];
    const base = launchEnv(home);
    delete base.NODE_OPTIONS;
    delete base.GOAL_MODULE_PATCH;
    const env = intentFreeEnv(base, { GOAL_CONTROL: "", GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200", GOAL_C_STAMP: STAMP, GOAL_C_RECORD: record, ...modulePatchEnv(patches, REPO_ROOT) });
    mkdirSync(join(home, ".flow-state"), { recursive: true });
    writeFileSync(join(home, ".flow-state", "settings.json"), `${JSON.stringify({ teammates: { user: "u_goal" } })}\n`);
    const init = spawnSync(process.execPath, [TEAMMATES, "init", repo, "--trust"], { env, encoding: "utf8", timeout: 120_000 });
    if (init.status !== 0) throw new Error(`setup: teammates init exited ${init.status}: ${(init.stdout + init.stderr).slice(-600)}`);
    const port = await freePort();
    let log = "";
    const child: ChildProcess = spawn(process.execPath, [TEAMMATES, "start", repo, "--port", String(port), "--no-open"], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout!.on("data", (c: Buffer) => (log += c.toString()));
    child.stderr!.on("data", (c: Buffer) => (log += c.toString()));
    defer(() => stopProcessGroup(child));
    const origin = `http://127.0.0.1:${port}`;
    for (const until = Date.now() + 120_000; ; await sleep(500)) {
      if (child.exitCode !== null || Date.now() > until) throw new Error(`setup: teammates start didn't answer:\n${log.slice(-2000)}`);
      if (await fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) break;
    }
    // File one coding task on the coder through the public client, and read its row until it holds or ends.
    const me = createClient({ userId: "u_goal", baseUrl: origin });
    const session = await createWorkforceClient(me).ensureWorkerSession({ worker: "teammates.chief-of-staff" });
    const flow = session.flowId ?? session.flowKind;
    const sent = await me.flow(flow).send("createTask_tasks", { assignee: "teammates.cursor", title: "Ask about the release", goal: "Ask which release this targets." }, { sessionId: session.id });
    const ended = (await sent.wait()) as { id?: string };
    const requests = await me.sessions.requests(session.id, { limit: 50, includeResultOutput: true });
    const out = requests.find((r) => r.id === ended.id)?.result?.output as { ok?: boolean; taskId?: string } | undefined;
    if (out?.ok !== true || out.taskId === undefined) throw new Error(`setup: createTask refused: ${JSON.stringify(out)}`);
    type Row = { id: string; status: string; error?: string | null; holds?: { ask: { kind: string; prompt?: string } }[] };
    let row: Row | undefined;
    for (const until = Date.now() + 5 * 60_000; Date.now() < until; await sleep(1_500)) {
      row = ((await me.view(taskListViewRef(flow, "tasks"), {}, { sessionId: session.id })).value as Row[]).find((r) => r.id === out.taskId);
      if (row !== undefined && (["done", "failed", "cancelled"].includes(row.status) || (row.holds ?? []).length > 0)) break;
    }
    const asked = (row?.holds ?? []).find((h) => (h.ask.prompt ?? "").includes(STAMP));
    check("read", asked !== undefined, `the task isn't held on the stamped question: ${JSON.stringify({ status: row?.status, holds: row?.holds, error: row?.error })}; the server's log ends: ${log.slice(-800)}`);
    const ran = existsSync(record) ? (JSON.parse(readFileSync(record, "utf8")) as { cwd: string; porcelain: string }) : undefined;
    const now = ran === undefined ? "(no run)" : git(ran.cwd, "status", "--porcelain");
    check("porcelain", ran !== undefined && ran.porcelain === "" && now === "", `git status --porcelain in the checkout read ${JSON.stringify(ran?.porcelain)} after git add -A, and ${JSON.stringify(now)} now`);
    check("no-ignore-file", !existsSync(join(repo, ".gitignore")), "the repository grew a .gitignore");
    evidence(`the task holds on ${JSON.stringify(asked?.ask.prompt?.slice(0, 80))} (${asked?.ask.kind}); git status --porcelain in ${ran?.cwd}: ${JSON.stringify(now)}`);
  })
  .leg("d", "one multi-principal host, four callers: separate folders, nothing read across, and every model call on the install's key", async ({ home, scratch, check, over, evidence, host, defer }) => {
    const root = join(scratch, "work", "team-install");
    mkdirSync(root, { recursive: true });
    const endpoint = await modelEndpoint();
    defer(() => endpoint.close());
    const dist = join(scratch, `team-dist-${STAMP}`);
    const env = launchEnv(home, { OPENAI_BASE_URL: endpoint.base, GOAL_APP_DIST: dist });
    // The app serves no pages of its own; `start` still wants its built index.
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>Team</title></head><body>team app</body></html>`);
    const init = spawnSync(TSX, [join(TEAM, "team-bin.mts"), "init", root, "--trust"], { cwd: scratch, env, encoding: "utf8", timeout: 60_000 });
    if (init.status !== 0) throw new Error(`setup: team-app init exited ${init.status}: ${(init.stdout + init.stderr).slice(-600)}`);
    // The install's key; a different one in ~/.flow-state/.env and in alice's user scope, neither of which may be read.
    const installKey = `sk-install-${STAMP}`;
    const homeKey = `sk-home-${STAMP}`;
    const aliceKey = `sk-alice-${STAMP}`;
    writeFileSync(join(root, ".flow-state", ".env"), `OPENAI_API_KEY=${installKey}\n`);
    writeFileSync(join(home, ".flow-state", ".env"), `OPENAI_API_KEY=${homeKey}\n`);
    const aliceScope = principalFolder(join(home, ".flow-state", "principals"), CALLERS["cred-alice"]);
    mkdirSync(aliceScope, { recursive: true });
    writeFileSync(join(aliceScope, ".env"), `OPENAI_API_KEY=${aliceKey}\n`);

    const port = await freePort();
    const team = await host({ name: "d: team-app start", command: TSX, args: [join(TEAM, "team-bin.mts"), "start", root, "--port", String(port), "--no-open"], cwd: scratch, env, port, ready: "/api/flows", readyLog: /API:/ });
    const as = (cred: keyof typeof CALLERS) => ({ headers: { authorization: `Bearer ${cred}`, "x-tenant-id": CALLERS[cred].tenantId } });
    const creds = Object.keys(CALLERS) as (keyof typeof CALLERS)[];
    for (const cred of creds) {
      const saved = await action(team.origin, "team", "save", { value: `value of ${cred}` }, as(cred));
      if (saved.output === undefined) throw new Error(`setup: ${cred}'s save failed: ${saved.status} ${saved.error}`);
    }
    const reads = await Promise.all(creds.map(async (cred) => ({ cred, read: (await action(team.origin, "team", "read", {}, as(cred))).output })));
    const dataRoot = join(root, ".flow-state", "data", "team-app");
    const folders = new Set(reads.map((r) => r.read?.folder));
    check("paths", folders.size === 4 && [...folders].every((f) => typeof f === "string" && f.startsWith(`${dataRoot}/`) && existsSync(join(f, "note.txt"))), `the four callers' files are in ${folders.size} folder(s): ${JSON.stringify([...folders].map((f) => (typeof f === "string" ? relative(dataRoot, f) : f)))}`);
    const pairName: Record<string, string> = { "cred-alice-other-tenant": "the tenant-only pair (alice, alice in another tenant)", "cred-alice-other-org": "the org-only pair (alice, alice in another org)", "cred-bob": "alice and bob", "cred-alice": "alice, in both pairs" };
    for (const { cred, read } of reads) {
      const mine = `value of ${cred}`;
      check("isolated", read?.setting === mine && read?.file === mine, `${pairName[cred]}: ${cred} reads setting ${JSON.stringify(read?.setting)} and file ${JSON.stringify(read?.file)}, not its own ${JSON.stringify(mine)}`);
    }
    evidence(`four callers, ${folders.size} folders under data/team-app/, each read only its own setting and file`);

    // Model calls: a generator and an evaluator with a string model, for each principal.
    const refusals: string[] = [];
    for (const cred of creds) {
      const asked = await action(team.origin, "team", "ask", {}, as(cred));
      const judged = await action(team.origin, "team", "judge", {}, as(cred));
      if (asked.output === undefined) refusals.push(`${cred} ask: ${asked.error?.slice(0, 200)}`);
      if (judged.output === undefined) refusals.push(`${cred} judge: ${judged.error?.slice(0, 200)}`);
    }
    const teamCalls = endpoint.calls.length;
    // A second app opened on the same install resolves the same key.
    const otherPort = await freePort();
    const other = await host({ name: "d: other-app start", command: TSX, args: [join(TEAM, "other-bin.mts"), "start", root, "--port", String(otherPort), "--no-open"], cwd: scratch, env, port: otherPort, ready: "/api/flows", readyLog: /API:/ });
    const otherAsk = await action(other.origin, "team", "ask", {}, as("cred-alice"));
    if (otherAsk.output === undefined) refusals.push(`other-app ask: ${otherAsk.error?.slice(0, 200)}`);
    const keys = over("d · model calls recorded", endpoint.calls.map((c) => c.key));
    const wrong = endpoint.calls.filter((c) => c.key !== installKey);
    const evaluations = endpoint.calls.filter((c) => c.model === EVALUATOR_MODEL.split("/")[1]).length;
    check(
      "app-key",
      refusals.length === 0 && teamCalls === 8 && evaluations === 4 && endpoint.calls.length === 9 && wrong.length === 0,
      `${teamCalls} team-app calls (${evaluations} evaluations), ${endpoint.calls.length - teamCalls} other-app; calls not on the install's key: ${JSON.stringify(wrong.map((c) => ({ model: c.model, key: c.key === homeKey ? "~/.flow-state/.env's" : c.key === aliceKey ? "alice's user scope's" : c.key })))}; refused or failed: ${JSON.stringify(refusals)}`,
    );
    evidence(`${keys.length} model calls (${evaluations} from evaluators, ${endpoint.calls.length - teamCalls} from the second app), keys ${JSON.stringify([...new Set(keys)].map((k) => (k === installKey ? "the install's" : k)))}`);
  })
  .leg("r", "the repository check: the spelling test passes uncached, and an old-layout folder is refused by name with nothing written", ({ home, scratch, control, check, evidence }) => {
    const planted = join(REPO_ROOT, "packages", "app", "src", `goal-planted-old-folder-${STAMP}.ts`);
    let spelling: ReturnType<typeof spawnSync>;
    try {
      if (control === "planted-fsdev") {
        // Tracked (intent to add), since the test reads `git ls-files`; removed below, whatever happens.
        writeFileSync(planted, `export const planted = ".fsdev/data";\n`);
        git(REPO_ROOT, "add", "-N", relative(REPO_ROOT, planted));
      }
      spelling = spawnSync("pnpm", ["--filter", "@flow-state-dev/core", "exec", "vitest", "run", "--no-cache", "test/flow-state-spelling.test.ts"], { cwd: REPO_ROOT, encoding: "utf8", timeout: 300_000 });
    } finally {
      // Unstage whether or not the add landed (`--ignore-unmatch`), then delete: never left in the checkout.
      spawnSync("git", ["rm", "-q", "--cached", "-f", "--ignore-unmatch", relative(REPO_ROOT, planted)], { cwd: REPO_ROOT });
      if (existsSync(planted)) unlinkSync(planted);
    }
    const said = `${spelling.stdout}${spelling.stderr}`;
    check("spelling", spelling.status === 0, `the spelling test exited ${spelling.status}:\n${said.slice(-1200)}`);
    if (control !== "planted-fsdev") evidence(`flow-state-spelling.test.ts, run uncached: exit ${spelling.status}`);

    const env = intentFreeEnv(launchEnv(home), { GOAL_CONTROL: "" });
    for (const [name, files] of Object.entries({ ".fsdev": { ".fsdev/data/x": "" }, "teammates.json": { "teammates.json": "{}" }, ".teammates": { ".teammates/teammates.sqlite": "" } })) {
      const dir = join(scratch, "old", name.replace(/\W/g, "_"));
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      const ran = spawnSync(process.execPath, [TEAMMATES, "init", dir, "--trust"], { env, encoding: "utf8", timeout: 120_000 });
      const out = `${ran.stdout}${ran.stderr}`;
      check("old-layout", ran.status !== 0 && out.includes(join(dir, name)) && !existsSync(join(dir, ".flow-state")), `${name}: init exited ${ran.status}, ${out.includes(join(dir, name)) ? "naming" : "not naming"} it, .flow-state/ ${existsSync(join(dir, ".flow-state")) ? "written" : "absent"}: ${out.slice(-300)}`);
    }
    evidence("teammates init refused .fsdev/, teammates.json and .teammates/ by name, writing no .flow-state/");
  })
  .run();
