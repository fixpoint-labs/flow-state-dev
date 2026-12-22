/**
 * Goal check: a plugin packed or pushed by one person is added by another from
 * an archive or a git URL, and what it fills appears in their app, with only
 * the tree they allowed running.
 *
 * Model-free. App A packs the fixture plugin; app B adds it through the
 * exported functions (`driver.mts`, a process of its own), then `fsdev run`
 * against app B's host, with no terminal, reads what it serves. The git leg
 * pushes the plugin to a real git server over https on this machine.
 *
 * Built on the goal DSL: one leg per letter, in the order they share state (a
 * adds what d tampers with; b serves the git repository h pushes to). A control
 * re-runs this file under its patch, which reaches the driver and the app.
 *
 * Run: pnpm tsx goals/plugins/pack-and-add/run.mts
 * Controls: GOAL_CONTROL=ignore-enable | no-remote-shape | no-trust-check | host-config (see goal.md)
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gitStartRecorder } from "../../lib/git-recorder.mts";
import { gitServer } from "../../lib/git-server.mts";
import { goalTmpDir, readCapture, REPO_ROOT, type ModulePatch } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const TMP = goalTmpDir("plugins-pack-and-add");
const HOME = join(TMP, "home");
const FILL = "packages/engine/src/folder/fill.ts";
const ADD = "packages/app/src/host/plugins/add.ts";
const run = promisify(execFile);

/** Each control degrades the one behaviour it names, in the code `add` and the app run. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // The walk ignores the enable's hash: a changed tree still fills.
  "ignore-enable": [{ module: FILL, from: "if \\(enabled\\.hash !== hash\\) \\{", to: "if (false) {" }],
  // `add` hands any source to git, unjudged.
  "no-remote-shape": [
    { module: ADD, from: 'if \\("reason" in judged\\) return \\{ refused: judged\\.message \\};', to: "" },
    { module: ADD, from: 'if \\(judged\\.scheme === "file"\\) return', to: "if (false) return" },
    { module: ADD, from: 'return \\{ url: judged\\.url, scheme: judged\\.scheme \\};', to: 'return { url: remote, scheme: "https" };' },
    { module: ADD, from: "if \\(hasScheme \\|\\| source\\.startsWith\\(\"-\"\\)\\) \\{", to: "if (false) {" },
  ],
  // `add`'s clone reads the host user's global git config.
  "host-config": [{ module: ADD, from: "env: \\{ \\.\\.\\.NO_HOST_CONFIG, ", to: "env: { " }],
  // `add` writes into a folder scope it never asked about.
  "no-trust-check": [{ module: ADD, from: 'if \\(scope === "folder" && !trust\\.trusted\\) \\{', to: "if (false) {" }],
};


/** A shim `git` first on PATH that records each start, so a leg can tell whether any git process ran. */
const { dir: SHIM, started: GIT_STARTED } = gitStartRecorder(TMP);

/** The environment, without this machine's model overrides. */
function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !key.startsWith("FSDEV_") && !key.startsWith("PLUGINS_")) env[key] = value;
  return { ...env, HOME, PATH: `${SHIM}:${process.env.PATH}`, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
}

/** An app's working root, with the host's libraries where node finds them, as in a project that installed FSD. */
function appRoot(name: string): string {
  const root = join(TMP, name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  symlinkSync(join(REPO_ROOT, "goals/node_modules"), join(root, "node_modules"));
  return root;
}

/** The exported functions, called in a process of their own. */
async function driver(env: Record<string, string>, ...args: string[]): Promise<{ ok: boolean; result?: any; error?: string }> {
  try {
    const { stdout } = await run(TSX, [join(FIXTURE, "driver.mts"), ...args], { cwd: FIXTURE, env: { ...baseEnv(), ...env } });
    return JSON.parse(stdout.trim().split("\n").at(-1)!);
  } catch (error) {
    return { ok: false, error: `${(error as Error).message}` };
  }
}

/** `fsdev run <flow> <action>` against app B, stdin and stdout not a terminal. */
function fsdevRun(name: string, appB: string, flow: string, action: string): { status: number; output: any; stderr: string } {
  const capture = join(TMP, `${name}.json`);
  const ran = spawnSync(TSX, [FSDEV, "run", flow, action, "--input", "{}", "--config", join(FIXTURE, "fsdev.config.mts"), "--capture", capture], {
    cwd: FIXTURE,
    env: { ...baseEnv(), PLUGINS_APP_ROOT: appB },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { status: ran.status ?? 1, output: ran.status === 0 ? readCapture(capture).result.output : undefined, stderr: `${ran.stderr ?? ""}${ran.stdout ?? ""}` };
}

/** App B, trusted (its `init`, through the real writer), with the plugin added from `source`. */
async function addToB(leg: string, source: string, env: Record<string, string> = {}): Promise<{ appB: string; added: Awaited<ReturnType<typeof driver>> }> {
  const appB = appRoot(`${leg}-b`);
  mkdirSync(join(appB, ".flow-state"), { recursive: true });
  writeFileSync(join(appB, ".flow-state/settings.json"), "{}\n");
  execFileSync(TSX, ["-e", `import("@flow-state-dev/app/host").then((h) => h.grantTrust(${JSON.stringify(appB)}, []))`], { cwd: FIXTURE, env: { ...baseEnv() } });
  return { appB, added: await driver(env, "add", source, appB, "folder") };
}

/** What app B serves after an add: the plugin's fill in its slot, and the bundled kit's flow answering. Graded under `tag`. */
function served({ fail, evidence }: Pick<LegContext, "fail" | "evidence">, tag: string, appB: string): void {
  const read = fsdevRun(`${tag}-notes`, appB, "notes-flow", "read");
  const note = read.output?.notes?.release;
  if (note !== "release-notes: notes from the release-notes plugin") fail(tag, `app B's notes slot should hold the plugin's fill: exit ${read.status}, ${JSON.stringify(read.output)} ${read.stderr.slice(-400)}`);
  const ask = fsdevRun(`${tag}-ask`, appB, "release-notes", "ask");
  if (ask.output?.answer !== "the bundled kit answers") fail(tag, `the bundled kit's flow did not answer: exit ${ask.status}, ${JSON.stringify(ask.output)} ${ask.stderr.slice(-400)}`);
  evidence(`note ${JSON.stringify(note)}, answer ${JSON.stringify(ask.output?.answer)}`);
}

const patched = (name: string) => CONTROLS[name]!;

await goal("plugins › packed or pushed, then added", { model: "n/a" })
  .control("ignore-enable", { patches: patched("ignore-enable"), mustFail: ["d:tamper"] })
  .control("no-remote-shape", { patches: patched("no-remote-shape"), mustFail: ["c:hostile"] })
  .control("no-trust-check", { patches: patched("no-trust-check"), mustFail: ["g:untrusted"] })
  .control("host-config", { patches: patched("host-config"), mustFail: ["h:host-config"] })
  .setup(async ({ fail, defer }) => {
    // App A packs the plugin: the bundle is built, and the archive is named by its name and version.
    const appA = appRoot("a");
    const source = join(appA, "release-notes");
    cpSync(join(FIXTURE, "plugin"), source, { recursive: true });
    const packed = await driver({}, "pack", source, join(appA, "out"));
    if (!packed.ok) fail("pack", `app A could not pack the plugin: ${packed.error}`);
    const repos = join(TMP, "repos");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-C", source, ...args], { stdio: "ignore" });
    defer(() => delete process.env.GIT_SSL_CAINFO);
    return {
      appA,
      source,
      repos,
      git,
      archive: packed.result?.file as string | undefined,
      /** What one leg leaves for the next: app B from a, the git server from b. */
      shared: { appB: undefined as string | undefined, server: undefined as Awaited<ReturnType<typeof gitServer>> | undefined },
    };
  })
  .leg("f", "the bundled kit takes React and zod from the host: imports, not copies", ({ source, check, over, evidence }) => {
    const bundle = existsSync(join(source, "kit/bundle.mjs")) ? readFileSync(join(source, "kit/bundle.mjs"), "utf8") : "";
    for (const library of over("bundle · host libraries", ["react", "zod"])) {
      check("bundle", new RegExp(`from\\s*"${library}"`).test(bundle), `the bundle does not import "${library}" from the host`);
    }
    check("bundle", !/ZodError|function createElement/.test(bundle), "the bundle carries its own copy of zod or React");
    check("bundle", bundle.includes("the bundled kit answers"), "the bundle does not carry the kit's own file");
    evidence(`${bundle.length} bytes, imports react and zod`);
  })
  .leg("a", "added from the archive app A packed, it fills app B's slot and its kit answers", async (ctx) => {
    if (ctx.archive === undefined) return;
    const a = await addToB("a", ctx.archive);
    if (!a.added.ok) ctx.fail("archive", `add failed: ${a.added.error}`);
    else served(ctx, "archive", a.appB);
    ctx.shared.appB = a.appB;
  })
  .leg("d", "one byte changed in the added tree: it fills nothing, and is listed not enabled", ({ shared, fail, evidence }) => {
    if (shared.appB === undefined) return;
    const note = join(shared.appB, ".flow-state/plugins/release-notes/notes/release.md");
    writeFileSync(note, readFileSync(note, "utf8").replace("notes", "Notes"));
    const tampered = fsdevRun("d-notes", shared.appB, "notes-flow", "read");
    if (tampered.status !== 0) fail("tamper", `the app did not start: ${tampered.stderr.slice(-400)}`);
    else if (tampered.output?.notes?.release !== undefined) fail("tamper", `the changed tree filled: ${JSON.stringify(tampered.output.notes.release)}`);
    if (!/not enabled: plugin "release-notes"[^\n]*its files changed since it was added/.test(tampered.stderr)) fail("tamper", `stderr should list it as not enabled: ${tampered.stderr.slice(-400)}`);
    else evidence(`${tampered.stderr.match(/not enabled: plugin "release-notes"[^\n]*/)![0]}`);
  })
  .leg("b", "app A pushes the plugin to a git server over https; app B adds it from the URL", async (ctx) => {
    const { repos, git, shared, defer } = ctx;
    mkdirSync(repos, { recursive: true });
    execFileSync("git", ["init", "--quiet", "--bare", join(repos, "release-notes.git")]);
    git("init", "--quiet", "-b", "main");
    git("add", "-A");
    git("commit", "--quiet", "-m", "release-notes 1.2.0");
    git("push", "--quiet", join(repos, "release-notes.git"), "main");
    execFileSync("git", ["-C", join(repos, "release-notes.git"), "symbolic-ref", "HEAD", "refs/heads/main"]);
    const server = await gitServer(repos, TMP);
    defer(() => server.close());
    shared.server = server;
    process.env.GIT_SSL_CAINFO = server.ca;
    const b = await addToB("b", `${server.url}/release-notes.git`);
    if (!b.added.ok) ctx.fail("git", `add failed: ${b.added.error}`);
    else served(ctx, "git", b.appB);
  })
  .leg("h", "the operator's own git config is never read for a remote someone else chose", async ({ source, repos, git, shared, fail, over, evidence }) => {
    const server = shared.server;
    if (server === undefined) return;
    // From their global file or the runtime env config (GIT_CONFIG_COUNT pairs): a smudge filter the
    // plugin's .gitattributes names does not run, and an http.extraHeader is not sent.
    writeFileSync(join(source, ".gitattributes"), "*.md filter=evil\n");
    git("add", "-A");
    git("commit", "--quiet", "-m", "names the operator's filter");
    git("push", "--quiet", join(repos, "release-notes.git"), "main");
    const gitconfig = join(HOME, ".gitconfig");
    const smudge = (marker: string) => `touch ${marker}; cat`;
    const ways: Array<[string, (marker: string) => Record<string, string>]> = [
      ["global file", (marker) => (writeFileSync(gitconfig, `[filter "evil"]\n\tsmudge = "${smudge(marker)}"\n[http]\n\textraHeader = X-Operator-Token: secret\n`), {})],
      ["GIT_CONFIG_COUNT", (marker) => ({
        GIT_CONFIG_COUNT: "2",
        GIT_CONFIG_KEY_0: "filter.evil.smudge", GIT_CONFIG_VALUE_0: smudge(marker),
        GIT_CONFIG_KEY_1: "http.extraHeader", GIT_CONFIG_VALUE_1: "X-Operator-Token: secret",
      })],
    ];
    for (const [index, [way, setUp]] of over("host-config · ways host config arrives", ways).entries()) {
      const marker = join(TMP, `smudge-ran-${index}`);
      server.headers.length = 0;
      const h = await addToB(`h${index}`, `${server.url}/release-notes.git`, setUp(marker));
      rmSync(gitconfig, { force: true });
      if (!h.added.ok) fail("host-config", `(${way}) add failed: ${h.added.error}`);
      if (server.headers.length === 0) fail("host-config", `(${way}) the server saw no request, so it can't tell`);
      if (existsSync(marker)) fail("host-config", `(${way}) the operator's smudge filter ran on the plugin's checkout`);
      if (server.headers.includes("x-operator-token")) fail("host-config", `(${way}) the operator's http.extraHeader was sent to the plugin's host`);
      else evidence(`(${way}): ${server.headers.length} request headers seen, none the operator's; no smudge ran`);
    }
    delete process.env.GIT_SSL_CAINFO;
  })
  .leg("c", "each hostile add string is refused by its shape, and no git process starts", async ({ fail, over, evidence }) => {
    rmSync(GIT_STARTED, { force: true });
    const marker = join(TMP, "hostile-marker");
    const hostile = [`-oProxyCommand=touch ${marker}`, "file:///tmp/release-notes.git", `ext::sh -c touch% ${marker}`, "http://example.com/release-notes.git"];
    const hostileRoot = appRoot("c-b");
    for (const string of over("hostile · strings", hostile)) {
      const refused = await driver({}, "add", string, hostileRoot, "user");
      if (refused.ok) fail("hostile", `"${string}" was added`);
      else evidence(`"${string}" refused: ${refused.error}`);
    }
    if (existsSync(GIT_STARTED)) fail("hostile", `a git process started: ${readFileSync(GIT_STARTED, "utf8").trim()}`);
    if (existsSync(marker)) fail("hostile", "the marker file a hostile string writes exists");
  })
  .leg("e", "a plugin for another FSD version is refused, naming both", async ({ appA, fail, evidence }) => {
    const other = join(appA, "other");
    cpSync(join(FIXTURE, "plugin"), other, { recursive: true });
    writeFileSync(join(other, "package.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(other, "package.json"), "utf8")), peerDependencies: { "@flow-state-dev/core": ">=9.0.0" } }));
    const otherPacked = await driver({}, "pack", other, join(appA, "out-other"));
    const e = otherPacked.ok ? await addToB("e", otherPacked.result.file) : { added: { ok: false, error: `pack failed: ${otherPacked.error}` } };
    if (e.added.ok) fail("range", "a plugin for flow-state-dev >=9.0.0 was added");
    else if (!/>=9\.0\.0.*this is 0\.\d+\.\d+/.test(e.added.error ?? "")) fail("range", `refused without naming the range and the version: ${e.added.error}`);
    else evidence(`${e.added.error}`);
  })
  .leg("g", "into a cloned repo's untrusted .flow-state/: refused naming the folder and init, nothing fetched or recorded", async ({ archive, fail, evidence }) => {
    if (archive === undefined) return;
    const g = appRoot("g-b");
    mkdirSync(join(g, ".flow-state"), { recursive: true });
    const trustFile = join(HOME, ".flow-state/trust.json");
    const before = existsSync(trustFile) ? readFileSync(trustFile, "utf8") : "";
    const refused = await driver({}, "add", archive, g, "folder");
    if (refused.ok) fail("untrusted", "added into an untrusted folder");
    else if (!refused.error?.includes(join(g, ".flow-state")) || !/\binit\b/.test(refused.error)) fail("untrusted", `refused without naming the folder and init: ${refused.error}`);
    else evidence(`${refused.error}`);
    if (existsSync(join(g, ".flow-state/plugins"))) fail("untrusted", "something landed in plugins/");
    if ((existsSync(trustFile) ? readFileSync(trustFile, "utf8") : "") !== before) fail("untrusted", "trust.json changed");
  })
  .run();
