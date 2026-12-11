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
 * Run: pnpm tsx goals/plugins/pack-and-add/run.mts
 * Controls: GOAL_CONTROL=ignore-enable | no-remote-shape | no-trust-check | host-config (see goal.md)
 */
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assertPatched, describePatches, goalTmpDir, modulePatchEnv, readCapture, REPO_ROOT, runGoal, type ModulePatch } from "../../lib/index.mts";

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
    { module: ADD, from: 'if \\("reason" in judged\\) throw new Error\\(judged\\.message\\);', to: "if (false) throw 0;" },
    { module: ADD, from: 'if \\(judged\\.scheme === "file"\\) throw', to: "if (false) throw" },
    { module: ADD, from: 'return \\{ kind: "git", url: judged\\.url, scheme: judged\\.scheme \\};', to: 'return { kind: "git", url: source, scheme: "https" };' },
    { module: ADD, from: "if \\(hasScheme \\|\\| source\\.startsWith\\(\"-\"\\)\\) \\{", to: "if (false) {" },
  ],
  // `add`'s clone reads the host user's global git config.
  "host-config": [{ module: ADD, from: "env: \\{ \\.\\.\\.NO_HOST_CONFIG, ", to: "env: { " }],
  // `add` writes into a folder scope it never asked about.
  "no-trust-check": [{ module: ADD, from: 'if \\(scope === "folder" && !trust\\.trusted\\) \\{', to: "if (false) {" }],
};

const control = process.env.GOAL_CONTROL;
if (control !== undefined && CONTROLS[control] === undefined) {
  throw new Error(`setup: unknown GOAL_CONTROL "${control}"; known: ${Object.keys(CONTROLS).join(", ")}`);
}
const mark = join(TMP, "patched.txt");
const patchEnv = control === undefined ? {} : modulePatchEnv(CONTROLS[control]!, REPO_ROOT, mark);
if (control !== undefined) console.error(`control ${control}:\n${describePatches(CONTROLS[control]!, REPO_ROOT)}`);

/** A shim `git` first on PATH that records each start, so a leg can tell whether any git process ran. */
const SHIM = join(TMP, "shim");
const GIT_STARTED = join(TMP, "git-started.txt");
mkdirSync(SHIM, { recursive: true });
writeFileSync(join(SHIM, "git"), `#!/bin/sh\necho "$@" >> "${GIT_STARTED}"\nexec ${execFileSync("which", ["git"], { encoding: "utf8" }).trim()} "$@"\n`);
chmodSync(join(SHIM, "git"), 0o755);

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
    const { stdout } = await run(TSX, [join(FIXTURE, "driver.mts"), ...args], { cwd: FIXTURE, env: { ...baseEnv(), ...patchEnv, ...env } });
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
    env: { ...baseEnv(), ...patchEnv, PLUGINS_APP_ROOT: appB },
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

/** A git server over https on this machine, serving bare repositories under `repos` through `git http-backend`. */
async function gitServer(repos: string): Promise<{ url: string; ca: string; headers: string[]; close: () => void }> {
  const headers: string[] = [];
  const key = join(TMP, "tls-key.pem");
  const ca = join(TMP, "tls-cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", ca, "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const server = createServer({ key: readFileSync(key), cert: readFileSync(ca) }, (req, res) => {
    const url = new URL(req.url ?? "/", "https://127.0.0.1");
    headers.push(...Object.keys(req.headers));
    const cgi = spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: repos,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""),
        GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
        REMOTE_ADDR: "127.0.0.1",
      },
    });
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    let body = false;
    cgi.stdout.on("data", (chunk: Buffer) => {
      if (body) return void res.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      let status = 200;
      for (const line of head.subarray(0, end).toString().split("\r\n")) {
        const [name, ...rest] = line.split(":");
        if (name!.toLowerCase() === "status") status = Number.parseInt(rest.join(":").trim(), 10);
        else res.setHeader(name!, rest.join(":").trim());
      }
      res.writeHead(status);
      res.write(head.subarray(end + 4));
      body = true;
    });
    cgi.stdout.on("end", () => res.end());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `https://127.0.0.1:${(server.address() as AddressInfo).port}`, ca, headers, close: () => server.close() };
}

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];

  // App A packs the plugin: the bundle is built, and the archive is named by its name and version.
  const appA = appRoot("a");
  const source = join(appA, "release-notes");
  cpSync(join(FIXTURE, "plugin"), source, { recursive: true });
  const packed = await driver({}, "pack", source, join(appA, "out"));
  if (!packed.ok) failures.push(`setup · app A could not pack the plugin: ${packed.error}`);
  const archive = packed.result?.file as string | undefined;

  // f:bundle · the bundled kit takes React and zod from the host: imports, not copies.
  const bundle = existsSync(join(source, "kit/bundle.mjs")) ? readFileSync(join(source, "kit/bundle.mjs"), "utf8") : "";
  for (const library of tell.over("f:bundle · host libraries", ["react", "zod"])) {
    if (!new RegExp(`from\\s*"${library}"`).test(bundle)) failures.push(`f:bundle · the bundle does not import "${library}" from the host`);
  }
  if (/ZodError|function createElement/.test(bundle)) failures.push("f:bundle · the bundle carries its own copy of zod or React");
  if (!bundle.includes("the bundled kit answers")) failures.push("f:bundle · the bundle does not carry the kit's own file");
  evidence.push(`f:bundle: ${bundle.length} bytes, imports react and zod`);

  /** a and b · what app B serves after an add: the plugin's fill in its slot, and the bundled kit's flow answering. */
  const served = (leg: string, appB: string) => {
    const read = fsdevRun(`${leg}-notes`, appB, "notes-flow", "read");
    const note = read.output?.notes?.release;
    if (note !== "release-notes: notes from the release-notes plugin") failures.push(`${leg} · app B's notes slot should hold the plugin's fill: exit ${read.status}, ${JSON.stringify(read.output)} ${read.stderr.slice(-400)}`);
    const ask = fsdevRun(`${leg}-ask`, appB, "release-notes", "ask");
    if (ask.output?.answer !== "the bundled kit answers") failures.push(`${leg} · the bundled kit's flow did not answer: exit ${ask.status}, ${JSON.stringify(ask.output)} ${ask.stderr.slice(-400)}`);
    evidence.push(`${leg}: note ${JSON.stringify(note)}, answer ${JSON.stringify(ask.output?.answer)}`);
  };

  // a:archive · added from the archive app A packed.
  if (archive !== undefined) {
    const a = await addToB("a", archive);
    if (!a.added.ok) failures.push(`a:archive · add failed: ${a.added.error}`);
    else served("a:archive", a.appB);

    // d:tamper · one byte changed in the added tree: it fills nothing, and is listed not enabled.
    const note = join(a.appB, ".flow-state/plugins/release-notes/notes/release.md");
    writeFileSync(note, readFileSync(note, "utf8").replace("notes", "Notes"));
    const tampered = fsdevRun("d-notes", a.appB, "notes-flow", "read");
    if (tampered.status !== 0) failures.push(`d:tamper · the app did not start: ${tampered.stderr.slice(-400)}`);
    else if (tampered.output?.notes?.release !== undefined) failures.push(`d:tamper · the changed tree filled: ${JSON.stringify(tampered.output.notes.release)}`);
    if (!/not enabled: plugin "release-notes"[^\n]*its files changed since it was added/.test(tampered.stderr)) failures.push(`d:tamper · stderr should list it as not enabled: ${tampered.stderr.slice(-400)}`);
    else evidence.push(`d:tamper: ${tampered.stderr.match(/not enabled: plugin "release-notes"[^\n]*/)![0]}`);
  }

  // b:git · app A pushes the plugin to a git server over https; app B adds it from the URL.
  const repos = join(TMP, "repos");
  mkdirSync(repos, { recursive: true });
  execFileSync("git", ["init", "--quiet", "--bare", join(repos, "release-notes.git")]);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-C", source, ...args], { stdio: "ignore" });
  git("init", "--quiet", "-b", "main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "release-notes 1.2.0");
  git("push", "--quiet", join(repos, "release-notes.git"), "main");
  execFileSync("git", ["-C", join(repos, "release-notes.git"), "symbolic-ref", "HEAD", "refs/heads/main"]);
  const server = await gitServer(repos);
  try {
    process.env.GIT_SSL_CAINFO = server.ca;
    const b = await addToB("b", `${server.url}/release-notes.git`);
    if (!b.added.ok) failures.push(`b:git · add failed: ${b.added.error}`);
    else served("b:git", b.appB);

    // h:host-config · the operator's own git config is never read for a remote someone else chose, from
    // their global file or the runtime env config (GIT_CONFIG_COUNT pairs, GIT_CONFIG_PARAMETERS): a smudge
    // filter the plugin's .gitattributes names does not run, and an http.extraHeader is not sent.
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
      ["GIT_CONFIG_PARAMETERS", (marker) => ({ GIT_CONFIG_PARAMETERS: `'filter.evil.smudge'='${smudge(marker)}' 'http.extraheader'='X-Operator-Token: secret'` })],
    ];
    for (const [index, [way, setUp]] of tell.over("h:host-config · ways host config arrives", ways).entries()) {
      const marker = join(TMP, `smudge-ran-${index}`);
      server.headers.length = 0;
      const h = await addToB(`h${index}`, `${server.url}/release-notes.git`, setUp(marker));
      rmSync(gitconfig, { force: true });
      if (!h.added.ok) failures.push(`h:host-config (${way}) · add failed: ${h.added.error}`);
      if (server.headers.length === 0) failures.push(`h:host-config (${way}) · the server saw no request, so it can't tell`);
      if (existsSync(marker)) failures.push(`h:host-config (${way}) · the operator's smudge filter ran on the plugin's checkout`);
      if (server.headers.includes("x-operator-token")) failures.push(`h:host-config (${way}) · the operator's http.extraHeader was sent to the plugin's host`);
      else evidence.push(`h:host-config (${way}): ${server.headers.length} request headers seen, none the operator's; no smudge ran`);
    }
  } finally {
    delete process.env.GIT_SSL_CAINFO;
    server.close();
  }

  // c:hostile · each refused by its shape, and no git process starts.
  rmSync(GIT_STARTED, { force: true });
  const marker = join(TMP, "hostile-marker");
  const hostile = [`-oProxyCommand=touch ${marker}`, "file:///tmp/release-notes.git", `ext::sh -c touch% ${marker}`, "http://example.com/release-notes.git"];
  const hostileRoot = appRoot("c-b");
  for (const string of tell.over("c:hostile · strings", hostile)) {
    const refused = await driver({}, "add", string, hostileRoot, "user");
    if (refused.ok) failures.push(`c:hostile · "${string}" was added`);
    else evidence.push(`c:hostile: "${string}" refused: ${refused.error}`);
  }
  if (existsSync(GIT_STARTED)) failures.push(`c:hostile · a git process started: ${readFileSync(GIT_STARTED, "utf8").trim()}`);
  if (existsSync(marker)) failures.push("c:hostile · the marker file a hostile string writes exists");

  // e:range · a plugin for another FSD version is refused, naming both.
  const other = join(appA, "other");
  cpSync(join(FIXTURE, "plugin"), other, { recursive: true });
  writeFileSync(join(other, "plugin.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(other, "plugin.json"), "utf8")), host: { "flow-state-dev": ">=9.0.0" } }));
  const otherPacked = await driver({}, "pack", other, join(appA, "out-other"));
  const e = otherPacked.ok ? await addToB("e", otherPacked.result.file) : { added: { ok: false, error: `pack failed: ${otherPacked.error}` } };
  if (e.added.ok) failures.push("e:range · a plugin for flow-state-dev >=9.0.0 was added");
  else if (!/>=9\.0\.0.*this is 0\.\d+\.\d+/.test(e.added.error ?? "")) failures.push(`e:range · refused without naming the range and the version: ${e.added.error}`);
  else evidence.push(`e:range: ${e.added.error}`);

  // g:untrusted · into a cloned repo's untrusted .flow-state/: fails naming the folder and init, nothing fetched or recorded.
  if (archive !== undefined) {
    const g = appRoot("g-b");
    mkdirSync(join(g, ".flow-state"), { recursive: true });
    const trustFile = join(HOME, ".flow-state/trust.json");
    const before = existsSync(trustFile) ? readFileSync(trustFile, "utf8") : "";
    const refused = await driver({}, "add", archive, g, "folder");
    if (refused.ok) failures.push("g:untrusted · added into an untrusted folder");
    else if (!refused.error?.includes(join(g, ".flow-state")) || !/\binit\b/.test(refused.error)) failures.push(`g:untrusted · refused without naming the folder and init: ${refused.error}`);
    else evidence.push(`g:untrusted: ${refused.error}`);
    if (existsSync(join(g, ".flow-state/plugins"))) failures.push("g:untrusted · something landed in plugins/");
    if ((existsSync(trustFile) ? readFileSync(trustFile, "utf8") : "") !== before) failures.push("g:untrusted · trust.json changed");
  }

  if (control !== undefined) assertPatched(CONTROLS[control]!, REPO_ROOT, mark);
  return { failures, evidence: evidence.join("\n") };
});
