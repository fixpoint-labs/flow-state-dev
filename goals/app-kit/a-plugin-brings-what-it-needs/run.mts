/**
 * Goal check: someone adds one plugin, and every plugin it needs comes with it on the same yes,
 * installed once, loaded before it and shared by everything that needs it; its libraries install
 * from its lockfile after the yes, with install scripts run only when allowed; a folder dependency
 * is never fetched, and its absence stops only the plugin that needs it; and the author builds and
 * tests the plugin as a normal npm project. See goal.md.
 *
 * Model-free. A registry and a Git server on loopback, named to the host for this run only
 * (`FSD_TEST_ONLY_LOOPBACK_PLUGIN_*`): `tally` from the registry, `board` from a bare repository
 * over https, `base` by folder, and the library `stamp`. notes-extra's source folder is installed
 * with a plain `npm install` and packed through the exported `packPlugin`. One folder adds through
 * the exported `addPlugin` (the terminal's path, `fixture/driver.mts`), a second through
 * Workstation's Plugins page in headless Chromium; each is served by the real `flow-state start`, and
 * the signals read what the served app's flows answer and what is on disk, never the card's text
 * or a log.
 *
 * Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/app-kit/a-plugin-brings-what-it-needs/run.mts
 * Controls: GOAL_CONTROL=bundle-deps | no-resolve | scripts-on (see goal.md)
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Page } from "playwright";
import { createClient, viewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { hashFiles, treeHash } from "@flow-state-dev/engine/folder";
import { freePort, intentFreeEnv, repoPath, type Host, type StartHostOptions } from "../../lib/index.mts";
import { gitServer } from "../../lib/git-server.mts";
import { goal } from "../../lib/goal.mts";
import { launchChromium } from "../../lib/playwright.mts";
import { npmRegistry, type NpmRegistry } from "./fixture/registry.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const PACKAGE = repoPath("packages", "workstation");
const BIN = join(PACKAGE, "bin", "flow-state.mjs");
const TSX = repoPath("packages", "fsdev", "node_modules", ".bin", "tsx");
const ADD = "packages/app/src/host/plugins/add.ts";
/** The library's postinstall leaves this beside it: present only when its install script ran. */
const MARKER = "postinstall-ran.txt";

/** What the legs share. */
interface World {
  scratch: string;
  env: Record<string, string>;
  registry: NpmRegistry;
  /** The Git server's origin. */
  gitUrl: string;
  /** Each plugin's pack, by name. */
  packs: Record<string, string>;
  /** The author's folders: notes-extra's, installed with npm, and the tally source a new version is published from. */
  src: string;
  /** The folder the terminal adds to, and the one the page adds to. */
  folderA: string;
  folderB: string;
  /** The hash of each tree as it was fetched, worked out here from what the registry and Git serve. */
  fetched: Record<string, string>;
  /** What one leg leaves the next. */
  memo: { tallyEnable?: string; pageServed?: Served };
}

/** A server `flow-state start` runs: its origin, the operator its pages are served for, and how many servers it has brought up. */
interface Served {
  host: Host;
  origin: string;
  address: string;
  user: string;
  starts(): number;
}

/** A flow's answer from the served app, or `undefined` when it gave none (the flow isn't served). */
type Answer = Record<string, unknown> | undefined;

/**
 * Run `cmd` and hand back its status and output. Never synchronously: the registry and the Git
 * server answer from this process, so its event loop keeps turning while the command runs.
 */
async function sh(cmd: string, args: string[], options: { cwd?: string; env?: Record<string, string> } = {}): Promise<{ status: number; out: string }> {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd: options.cwd, env: options.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (out += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), 600_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ status: code ?? 1, out });
    });
  });
}

/** The exported plugin functions, in a process of their own (`fixture/driver.mts`), under a temp folder of its own. */
async function driver(env: Record<string, string>, scratch: string, ...args: string[]): Promise<{ ok: boolean; result?: any; error?: string }> {
  const tmp = mkdtempSync(join(scratch, "tmp-"));
  const ran = await sh(TSX, [join(FIXTURE, "driver.mts"), ...args], { cwd: FIXTURE, env: { ...env, TMPDIR: tmp } });
  rmSync(tmp, { recursive: true, force: true });
  try {
    return JSON.parse(ran.out.trim().split("\n").filter((line) => line.startsWith("{")).at(-1) ?? "");
  } catch {
    return { ok: false, error: `driver ${args[0]} printed no result (exit ${ran.status}): ${ran.out.slice(-1500)}` };
  }
}

/** Add `source` to `folder` through the terminal's path, answering `answer`; the card it was shown, and what add said. */
async function add(world: World, source: string, folder: string, answer: string): Promise<{ card?: any; added: { ok: boolean; result?: any; error?: string } }> {
  const cardFile = join(mkdtempSync(join(world.scratch, "card-")), "card.json");
  const added = await driver(world.env, world.scratch, "add", source, folder, answer, cardFile);
  return { ...(existsSync(cardFile) ? { card: JSON.parse(readFileSync(cardFile, "utf8")) } : {}), added };
}

/** Copy fixture plugin `name` to `into`, its placeholders filled in. */
function plant(name: string, into: string, fill: Record<string, string>): string {
  cpSync(join(FIXTURE, "plugins", name), into, { recursive: true });
  for (const file of ["package.json", "kit/index.ts"]) {
    const path = join(into, file);
    if (!existsSync(path)) continue;
    let text = readFileSync(path, "utf8");
    for (const [key, value] of Object.entries(fill)) text = text.replaceAll(key, value);
    writeFileSync(path, text);
  }
  return into;
}

/** Pack the plugin folder at `dir` through `packPlugin`. */
async function pack(world: Pick<World, "env" | "scratch">, dir: string): Promise<string> {
  const packed = await driver(world.env, world.scratch, "pack", dir, join(world.scratch, "packs"));
  if (!packed.ok) throw new Error(`setup: pack ${dir}: ${packed.error}`);
  return packed.result.file as string;
}

/** Extract the archive `file` into a new folder. */
function extract(file: string, scratch: string): string {
  const dir = mkdtempSync(join(scratch, "extract-"));
  execFileSync("tar", ["-xzf", file, "-C", dir]);
  return existsSync(join(dir, "package")) ? join(dir, "package") : dir;
}

/** The plugin folder's enables, read from the allow file under its key: the folder's real path, then `.flow-state`. */
function enables(home: string, folder: string): Record<string, { hash: string; source?: string; pulledInBy?: string[]; developer?: string }> {
  const file = join(home, ".flow-state", "trust.json");
  const record = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return record[join(realpathSync(folder), ".flow-state")]?.plugins ?? {};
}

const pluginsDir = (folder: string) => join(folder, ".flow-state", "plugins");
const installed = (folder: string) => (existsSync(pluginsDir(folder)) ? readdirSync(pluginsDir(folder)).sort() : []);

/** Every path under `dir` whose name is `name`. */
function find(dir: string, name: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((path) => path.split("/").at(-1) === name);
}

/** What a refused change must leave as it was: the allow file, and each installed plugin's tree. */
async function snapshot(home: string, folder: string): Promise<string> {
  const trees: Record<string, string> = {};
  for (const name of installed(folder)) trees[name] = await treeHash(join(pluginsDir(folder), name));
  return JSON.stringify({ trust: readFileSync(join(home, ".flow-state", "trust.json"), "utf8"), trees });
}

/** `flow-state start` over `workdir` on a free port, once it answers. */
async function serve(ctx: { host: (o: StartHostOptions) => Promise<Host> }, workdir: string, env: Record<string, string>): Promise<Served> {
  const port = await freePort();
  const host = await ctx.host({ name: `flow-state start ${workdir}`, command: process.execPath, args: [BIN, "start", workdir, "--port", String(port), "--no-open"], cwd: workdir, env, port, ready: "/api/flows", readyLog: /fsd-start-secret=/, timeoutMs: 180_000 });
  const address = /App:\s+(\S*fsd-start-secret=\S+)/.exec(host.log())?.[1];
  if (address === undefined) throw new Error(`setup: flow-state start printed no address with a start secret:\n${host.log().slice(-1500)}`);
  const page = await (await fetch(host.origin)).text();
  const user = /"userId":"([^"]+)"/.exec(page)?.[1];
  if (user === undefined) throw new Error(`setup: the page served at ${host.origin} names no user`);
  return { host, origin: host.origin, address, user, starts: () => host.log().split("\n").filter((line) => /^\s*API:/.test(line)).length };
}

/** Flow `kind`'s `ask` answer from the served app; `undefined` when it isn't served. */
async function ask(served: Served, kind: string): Promise<Answer> {
  try {
    const me = createClient({ userId: served.user, baseUrl: served.origin });
    const sessionId = oneOffSessionId();
    const ended = (await (await me.flow(kind).send("ask", {}, { sessionId })).wait()) as { id?: string };
    const requests = await me.sessions.requests(sessionId, { limit: 10, includeResultOutput: true });
    return requests.find((request) => request.id === ended.id)?.result?.output as Answer;
  } catch {
    return undefined;
  }
}

/** The plugins the settings view lists, as the page reads them. */
async function listed(served: Served): Promise<{ name: string; state: string; problem: string | null; removeOffers?: string[]; developer?: true }[]> {
  const view = await createClient({ userId: served.user, baseUrl: served.origin }).view(viewRef("app-admin", "settings"), {});
  return (view.value as { plugins: never[] }).plugins;
}

/** A guarded admin action, with the folder's start secret, run to its end: its error, or `undefined` when it completed. */
async function guarded(served: Served, workdir: string, action: string, input: unknown): Promise<string | undefined> {
  const secret = readFileSync(join(workdir, ".flow-state", "data", "workstation", "start-secret"), "utf8").trim();
  const headers = { "content-type": "application/json", "x-fsd-start-secret": secret };
  const sessionId = oneOffSessionId();
  const sent = await fetch(`${served.origin}/api/flows/app-admin-guarded/${sessionId}/actions/${action}`, { method: "POST", headers, body: JSON.stringify({ input, userId: served.user, sessionId }) });
  const body = (await sent.json().catch(() => ({}))) as { request?: { id?: string } };
  if (!sent.ok || body.request?.id === undefined) return `HTTP ${sent.status}`;
  for (let i = 0; i < 150; i++) {
    const status = (await (await fetch(`${served.origin}/api/flows/app-admin-guarded/requests/${body.request.id}/status?userId=${encodeURIComponent(served.user)}`, { headers })).json()) as { status?: string; error?: { message?: string } };
    if (status.status === "completed") return undefined;
    if (status.status === "failed") return status.error?.message ?? "failed";
    await new Promise((done) => setTimeout(done, 200));
  }
  return "never ended";
}

/** A folder Workstation serves: a git repository trusted with `flow-state init --trust`. */
async function trustedFolder(dir: string, env: Record<string, string>): Promise<string> {
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", dir]);
  const init = await sh(process.execPath, [BIN, "init", dir, "--trust"], { env });
  if (init.status !== 0) throw new Error(`setup: flow-state init --trust ${dir} exited ${init.status}: ${init.out.slice(-800)}`);
  return dir;
}

/**
 * Each library in the lockfile of the installed plugin at `dir` (none dev or peer): whether the
 * registry's tarball at its `resolved` address has its `integrity`, and its `node_modules` folder
 * holds each of that tarball's files, byte for byte (an install script, when allowed, may add its
 * own). Then `node_modules` itself: no package the lockfile doesn't name.
 */
function lockfileHeld(dir: string, registry: NpmRegistry, scratch: string): { name: string; problem?: string }[] {
  const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")) as { packages: Record<string, { resolved?: string; integrity?: string; dev?: boolean; peer?: boolean; link?: boolean }> };
  const held: { name: string; problem?: string }[] = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path === "" || !path.startsWith("node_modules/") || entry.dev === true || entry.peer === true) continue;
    // A folder dependency: npm links it, flagging the folder as a peer. It is never installed.
    if (entry.link === true && entry.resolved !== undefined && lock.packages[entry.resolved]?.peer === true) {
      held.push({ name: path.slice("node_modules/".length), ...(existsSync(join(dir, path)) ? { problem: `the folder dependency's link ${path} was installed` } : {}) });
      continue;
    }
    const name = path.slice("node_modules/".length);
    const tarball = entry.resolved === undefined ? undefined : registry.published(name, /-(\d+\.\d+\.\d+)\.tgz$/.exec(entry.resolved)?.[1] ?? "");
    if (tarball === undefined || tarball.integrity !== entry.integrity) {
      held.push({ name, problem: `the registry's tarball for ${entry.resolved} doesn't have the lockfile's integrity ${entry.integrity}` });
      continue;
    }
    const file = join(mkdtempSync(join(scratch, "lock-")), "package.tgz");
    writeFileSync(file, tarball.tarball);
    const unpacked = extract(file, scratch);
    const wanted = readdirSync(unpacked, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(unpacked.length + 1));
    const differs = wanted.filter((p) => !existsSync(join(dir, path, p)) || !readFileSync(join(dir, path, p)).equals(readFileSync(join(unpacked, p))));
    held.push({ name, ...(differs.length === 0 ? {} : { problem: `node_modules/${name} isn't its tarball: ${differs.join(", ")} missing or changed` }) });
  }
  const named = new Set(Object.keys(lock.packages).filter((path) => path.startsWith("node_modules/")).map((path) => path.slice("node_modules/".length)));
  const unnamed = readdirSync(join(dir, "node_modules")).filter((entry) => !entry.startsWith(".") && !named.has(entry));
  held.push({ name: "node_modules", ...(unnamed.length === 0 ? {} : { problem: `node_modules holds ${unnamed.join(", ")}, which the lockfile doesn't name` }) });
  return held;
}

await goal("app-kit › a plugin brings what it needs", { model: "n/a", issue: "FIX-3337" })
  // Pack bundles each plugin dependency into the dependent, instead of leaving it an import.
  .control("bundle-deps", {
    patches: [{ module: "packages/app/src/host/plugins/pack.ts", from: "external: \\[\\.\\.\\.dependencies, ", to: "external: [" }],
    mustFail: ["d:one"],
  })
  // Add still resolves (a loop and ranges that share no version are refused), then installs the dependent alone.
  .control("no-resolve", {
    patches: [
      {
        module: ADD,
        from: "return resolveDependencies\\(manifest, scope, pluginsDirs, await installedPlugins\\(workingRoot, scope\\), createDependencyFetchers\\(work, registry\\)\\);",
        to: "return { ...(await resolveDependencies(manifest, scope, pluginsDirs, await installedPlugins(workingRoot, scope), createDependencyFetchers(work, registry))), dependencies: [] };",
      },
    ],
    mustFail: ["d:card"],
    alsoRed: ["d:order", "d:one", "d:scripts", "d:folder", "d:range", "d:remove", "d:dev"],
  })
  // Add runs install scripts whatever safe mode and the switch say.
  .control("scripts-on", {
    patches: [{ module: ADD, from: "scripts: !safeMode \\|\\| switched\\.has\\(entry\\.name\\)", to: "scripts: true" }],
    mustFail: ["d:scripts"],
  })
  .setup(async ({ scratch, say, defer }): Promise<World> => {
    const home = join(scratch, "home");
    mkdirSync(join(home, ".flow-state"), { recursive: true });
    const registry = await npmRegistry();
    defer(() => registry.close());
    const repos = join(scratch, "repos");
    mkdirSync(repos, { recursive: true });
    const git = await gitServer(repos, scratch);
    defer(() => git.close());
    const loopback = "127.0.0.1,localhost";
    const env = intentFreeEnv(process.env, {
      HOME: home,
      NO_COLOR: "1",
      GOAL_CONTROL: "",
      NO_PROXY: loopback,
      no_proxy: loopback,
      GIT_SSL_CAINFO: git.ca,
      FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY: registry.url,
      FSD_TEST_ONLY_LOOPBACK_PLUGIN_GIT: new URL(git.url).host,
    });
    // Nothing of this machine's Workstation or GitHub setup: the app polls no one.
    for (const name of Object.keys(env)) if (/^WORKSTATION_|^(GH|GITHUB)_TOKEN$/.test(name)) delete env[name];
    const world = { scratch, env } as World;
    const src = join(scratch, "src");
    const fill = { __GIT__: git.url };

    say("publishing the host package for an author's install, and the library stamp");
    // An author's `npm install` brings the host package as a peer: the registry serves one that is this checkout's core,
    // whose TypeScript source the author's tests load through tsx, as everything in this checkout does.
    const core = JSON.parse(readFileSync(repoPath("packages", "core", "package.json"), "utf8")) as { version: string };
    const shim = join(scratch, "core-shim");
    mkdirSync(shim, { recursive: true });
    writeFileSync(join(shim, "package.json"), JSON.stringify({ name: "@flow-state-dev/core", version: core.version, type: "module", exports: { ".": "./index.js" } }));
    writeFileSync(join(shim, "index.js"), `export * from ${JSON.stringify(pathToFileURL(repoPath("packages", "core", "src", "index.ts")).href)};\n`);
    await registry.publish(shim);
    await registry.publish(join(FIXTURE, "libraries", "stamp"));

    say("pushing board to the Git server at v1");
    const board = plant("board", join(src, "board"), fill);
    const boardPack = extract(await pack(world, board), scratch);
    const work = join(scratch, "board-work");
    cpSync(boardPack, work, { recursive: true });
    const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.invalid", ...args], { cwd: work });
    g("init", "-q", "-b", "main");
    g("add", "-A");
    g("commit", "-q", "-m", "board 1.0.0");
    g("tag", "v1");
    execFileSync("git", ["clone", "-q", "--bare", work, join(repos, "board.git")]);

    say("publishing tally 2.0.0, 2.1.3 and 3.0.0");
    const publishTally = async (version: string) => {
      const dir = plant("tally", join(src, `tally-${version}`), { ...fill, __VERSION__: version });
      // Its author's install puts board beside it, so pack can read the kit.
      cpSync(board, join(dir, "node_modules", "board"), { recursive: true });
      return registry.publish(extract(await pack(world, dir), scratch));
    };
    for (const version of ["2.0.0", "2.1.3", "3.0.0"]) await publishTally(version);
    await registry.publish(plant("loop-b", join(src, "loop-b"), fill));

    say("installing notes-extra's source folder with a plain npm install, then packing it");
    plant("base", join(src, "base"), fill);
    const notesExtra = plant("notes-extra", join(src, "notes-extra"), fill);
    const installedHere = await sh("npm", ["install", "--no-audit", "--no-fund", `--registry=${registry.url}`], { cwd: notesExtra, env });
    if (installedHere.status !== 0) throw new Error(`setup: npm install in notes-extra's folder failed: ${installedHere.out.slice(-2000)}`);
    const packs: Record<string, string> = { "notes-extra": await pack(world, notesExtra) };
    for (const name of ["base", "desk-notes", "desk-extra", "late-notes", "loop-a"]) packs[name] = await pack(world, plant(name, join(src, name), fill));

    // Each tree's hash as fetched, from what the pack holds, the registry serves and Git checks out.
    const fetched: Record<string, string> = { "notes-extra": await treeHash(extract(packs["notes-extra"], scratch)) };
    const tarball = join(scratch, "tally-2.1.3.tgz");
    writeFileSync(tarball, registry.published("tally", "2.1.3")!.tarball);
    fetched.tally = await treeHash(extract(tarball, scratch));
    const boardTree = mkdtempSync(join(scratch, "board-v1-"));
    execFileSync("sh", ["-c", `git -C ${JSON.stringify(work)} archive v1 | tar -x -C ${JSON.stringify(boardTree)}`]);
    fetched.board = await treeHash(boardTree);

    say("building Workstation's pages");
    // The pages `start` serves, built from this checkout.
    const built = await sh(join(PACKAGE, "node_modules", ".bin", "vite"), ["build", "--logLevel", "error"], { cwd: PACKAGE, env: { ...process.env, NODE_ENV: "production" } as Record<string, string> });
    if (built.status !== 0) throw new Error(`setup: vite build failed: ${built.out.slice(-1500)}`);
    say("trusting the two folders");
    const folderA = await trustedFolder(join(scratch, "a"), env);
    const folderB = await trustedFolder(join(scratch, "b"), env);
    const desk = await add({ ...world, env }, packs["desk-notes"], folderA, "yes");
    if (!desk.added.ok) throw new Error(`setup: add desk-notes: ${desk.added.error}`);
    Object.assign(world, { registry, gitUrl: git.url, packs, src, folderA, folderB, fetched, memo: {}, publishTally });
    return world;
  })
  .leg("d", "a refused card, and a tree changed after its card, write nothing: no plugin, no enable, no node_modules", async ({ check, evidence, ...world }) => {
    const { folderA, env, packs } = world;
    const home = env.HOME!;
    const before = { installed: installed(folderA), enables: Object.keys(enables(home, folderA)).sort() };
    const leftover = () => [...find(join(folderA, ".flow-state"), "node_modules"), ...find(join(folderA, ".flow-state"), MARKER)];
    const refused = await add(world as World, packs["notes-extra"]!, folderA, "no");
    check("card", refused.added.ok && refused.added.result?.added === false, `the refused add answered ${JSON.stringify(refused.added)}`);
    check("card", JSON.stringify({ installed: installed(folderA), enables: Object.keys(enables(home, folderA)).sort() }) === JSON.stringify(before), `a refused card wrote a plugin or an enable: ${JSON.stringify(installed(folderA))}`);
    check("scripts", leftover().length === 0, `a refused card left ${leftover().join(", ")}`);
    const edited = await add(world as World, packs["notes-extra"]!, folderA, "edit");
    check("card", !edited.added.ok && /changed since its card/.test(edited.added.error ?? ""), `a tree changed after its card was installed: ${JSON.stringify(edited.added)}`);
    check("card", JSON.stringify(installed(folderA)) === JSON.stringify(before.installed) && leftover().length === 0, `a tree changed after its card left ${JSON.stringify(installed(folderA))} ${leftover().join(", ")}`);
    evidence(`refused: nothing written; changed after the card: ${(edited.added.error ?? "").slice(0, 140)}`);
  })
  .leg("d", "with base absent, one allow installs notes-extra, tally (npm) and board (Git) at the hashes fetched; stamp installs from the lockfile, its script off", async ({ check, equal, over, evidence, ...rest }) => {
    const world = rest as unknown as World;
    const { folderA, env, packs, fetched } = world;
    const home = env.HOME!;
    const { card, added } = await add(world, packs["notes-extra"]!, folderA, "yes");
    if (!check("card", added.ok && card !== undefined, `add failed: ${added.error}`)) return;
    const shown = [{ name: card.name, hash: card.hash, source: "the pack" }, ...card.dependencies.map((d: any) => ({ name: d.name, hash: d.hash, source: d.source }))];
    equal("card", shown.map((tree) => tree.name).sort(), ["board", "notes-extra", "tally"], "the trees one allow covered");
    for (const name of over("card · trees fetched", Object.keys(fetched))) {
      const tree = shown.find((entry) => entry.name === name);
      check("card", tree?.hash === fetched[name], `${name}: the card showed ${tree?.hash}, its fetched tree hashes to ${fetched[name]}`);
    }
    check("card", card.files.includes("package-lock.json"), "the hash shown for notes-extra isn't of a tree with its lockfile");
    check("card", shown.find((tree) => tree.name === "tally")?.source === "npm:tally@2.1.3" && shown.find((tree) => tree.name === "board")?.source === `${world.gitUrl}/board.git#v1`, `the sources shown: ${JSON.stringify(shown)}`);
    const enabled = enables(home, folderA);
    const plugin = join(pluginsDir(folderA), "notes-extra");
    check("card", enabled.tally?.hash === fetched.tally && enabled.board?.hash === fetched.board, `tally and board are enabled at ${enabled.tally?.hash}, ${enabled.board?.hash}`);
    const installedHash = await treeHash(plugin);
    const shownPart = (await hashFiles(plugin, card.files)).hash;
    check("card", enabled["notes-extra"]?.hash === installedHash && existsSync(join(plugin, "node_modules", "stamp", "index.mjs")), `notes-extra's enable ${enabled["notes-extra"]?.hash} isn't its installed tree's hash ${installedHash}, node_modules included`);
    check("card", shownPart === card.hash, `the installed notes-extra's own files hash to ${shownPart}, not the ${card.hash} shown`);
    equal("folder", card.waiting, [{ name: "base", from: "file:../base", by: "notes-extra" }], "the folder dependency the card names as waiting");
    check("folder", !installed(folderA).includes("base"), "base was copied in, though it's a folder dependency");
    // The script switch was off and safe mode on: the library carries a postinstall that never ran.
    check("scripts", card.libraries.some((library: any) => library.name === "stamp" && library.installScript === true) && card.safeMode === true, `the card's libraries: ${JSON.stringify(card.libraries)}`);
    check("scripts", !existsSync(join(plugin, "node_modules", "stamp", MARKER)), "stamp's postinstall ran with safe mode on and the switch off");
    for (const library of over("lock · libraries in the lockfile", lockfileHeld(plugin, world.registry, world.scratch))) check("lock", library.problem === undefined, library.problem ?? "");
    world.memo.tallyEnable = enabled.tally?.hash;
    evidence(`one allow: notes-extra ${card.hash}, tally ${fetched.tally} (npm:tally@2.1.3), board ${fetched.board} (Git v1); notes-extra enabled at ${installedHash} with node_modules; base waiting; no postinstall marker; node_modules is the lockfile's`);
  })
  .leg("d", "with base absent, the start drops notes-extra naming ../base, and desk-notes still loads", async ({ check, evidence, host, ...rest }) => {
    const world = rest as unknown as World;
    const served = await serve({ host }, world.folderA, world.env);
    const notes = await ask(served, "notes-extra");
    const desk = await ask(served, "desk-notes");
    const row = (await listed(served)).find((plugin) => plugin.name === "notes-extra");
    served.host.stop();
    check("folder", notes === undefined, `notes-extra answered with base absent: ${JSON.stringify(notes)}`);
    check("folder", row?.state === "refused" && (row.problem ?? "").includes("../base"), `the report for notes-extra doesn't name ../base: ${JSON.stringify(row)}`);
    check("folder", desk?.answer === "desk notes are served", `desk-notes didn't load: ${JSON.stringify(desk)}`);
    evidence(`base absent: notes-extra not served, reported ${JSON.stringify(row?.problem?.slice(0, 160))}; desk-notes answers`);
  })
  .leg("d", "base added: after a restart the app installs board, then tally, then notes-extra, with one tally module, and stamp loads", async ({ check, evidence, host, ...rest }) => {
    const world = rest as unknown as World;
    const { folderA, env, packs } = world;
    const plugin = join(pluginsDir(folderA), "notes-extra");
    const before = await treeHash(plugin);
    const base = await add(world, packs.base!, folderA, "yes");
    check("folder", base.added.ok && base.card?.dependencies.length === 0, `adding base: ${JSON.stringify(base.added)}`);
    check("folder", (await treeHash(plugin)) === before && enables(env.HOME!, folderA).base?.pulledInBy === undefined, "adding base changed notes-extra's tree, or marked base as pulled in");
    const served = await serve({ host }, folderA, env);
    const notes = await ask(served, "notes-extra");
    const tally = await ask(served, "tally");
    served.host.stop();
    const order = ((notes?.order as string[] | undefined) ?? []).filter((name) => ["board", "tally", "notes-extra"].includes(name));
    check("folder", notes !== undefined, "notes-extra didn't load with base installed and on");
    check("order", JSON.stringify(order) === JSON.stringify(["board", "tally", "notes-extra"]), `the app installed kits in the order ${JSON.stringify(notes?.order)}`);
    check("one", typeof tally?.instance === "string" && notes?.tally === tally.instance, `notes-extra's tally is module ${JSON.stringify(notes?.tally)}, the tally kit's is ${JSON.stringify(tally?.instance)}`);
    check("scripts", notes?.stamp === "stamped", `stamp didn't load with its script off: ${JSON.stringify(notes?.stamp)}`);
    check("scripts", !existsSync(join(plugin, "node_modules", "stamp", MARKER)), "stamp's postinstall marker is there");
    evidence(`order ${JSON.stringify(notes?.order)}; one tally ${tally?.instance}; stamp ${JSON.stringify(notes?.stamp)}`);
  })
  .leg("d", "one file edited in notes-extra's node_modules drops it at the next start", async ({ check, evidence, host, ...rest }) => {
    const world = rest as unknown as World;
    const file = join(pluginsDir(world.folderA), "notes-extra", "node_modules", "stamp", "index.mjs");
    const text = readFileSync(file, "utf8");
    writeFileSync(file, `${text}// changed after the install\n`);
    const served = await serve({ host }, world.folderA, world.env);
    const notes = await ask(served, "notes-extra");
    const desk = await ask(served, "desk-notes");
    const row = (await listed(served)).find((plugin) => plugin.name === "notes-extra");
    served.host.stop();
    writeFileSync(file, text);
    check("lock", notes === undefined && row?.state === "refused", `notes-extra loaded with a changed node_modules: ${JSON.stringify({ notes, row })}`);
    check("lock", desk?.answer === "desk notes are served", "desk-notes stopped loading too");
    evidence(`a changed node_modules/stamp/index.mjs: notes-extra ${row?.state}, ${JSON.stringify(row?.problem?.slice(0, 120))}`);
  })
  .leg("d", "a second plugin whose tally range shares a version gets it as a shown replacement; one sharing none is refused naming both, and nothing changes", async ({ check, evidence, host, ...rest }) => {
    const world = rest as unknown as World & { publishTally(version: string): Promise<unknown> };
    const { folderA, env, packs } = world;
    const home = env.HOME!;
    await world.publishTally("2.4.0");
    const tarball = join(world.scratch, "tally-2.4.0.tgz");
    writeFileSync(tarball, world.registry.published("tally", "2.4.0")!.tarball);
    const fetched = await treeHash(extract(tarball, world.scratch));
    // The page's folder, added to after this, gets the highest version notes-extra's range accepts: this one.
    world.fetched["tally@2.4.0"] = fetched;
    const shares = await add(world, packs["desk-extra"]!, folderA, "yes");
    const replacement = shares.card?.dependencies.find((d: any) => d.name === "tally");
    check("range", shares.added.ok && replacement?.version === "2.4.0" && replacement.hash === fetched && replacement.replaces === world.memo.tallyEnable && world.memo.tallyEnable !== undefined, `desk-extra (tally ^2.3.0): ${JSON.stringify({ added: shares.added, replacement })}`);
    const tallyFile = join(pluginsDir(folderA), "tally", "package.json");
    const tallyManifest = (existsSync(tallyFile) ? JSON.parse(readFileSync(tallyFile, "utf8")) : { version: "none" }) as { version: string };
    check("range", tallyManifest.version === "2.4.0" && enables(home, folderA).tally?.hash === fetched, `tally installed at ${tallyManifest.version}, enabled at ${enables(home, folderA).tally?.hash}`);
    check("range", installed(folderA).filter((name) => name === "tally").length === 1 && find(pluginsDir(folderA), "tally").length === 1, "a second copy of tally was installed");
    const before = await snapshot(home, folderA);
    const none = await add(world, packs["late-notes"]!, folderA, "yes");
    const error = none.added.error ?? "";
    check("range", !none.added.ok && /no version of plugin "tally"/.test(error) && error.includes(`"late-notes" needs ^3.0.0`) && error.includes(`"notes-extra" needs ^2.1.0`), `late-notes (tally ^3.0.0): ${JSON.stringify(none.added)}`);
    check("range", none.card === undefined && (await snapshot(home, folderA)) === before, "the refused late-notes showed a card or changed a file");
    const served = await serve({ host }, folderA, env);
    const tally = await ask(served, "tally");
    const notes = await ask(served, "notes-extra");
    world.memo.pageServed = served;
    check("range", tally?.version === "2.4.0", `after the restart tally serves ${JSON.stringify(tally?.version)}`);
    check("one", typeof tally?.instance === "string" && notes?.tally === tally.instance, `after the replacement notes-extra's tally is ${JSON.stringify(notes?.tally)}, the kit's ${JSON.stringify(tally?.instance)}`);
    evidence(`desk-extra: tally 2.4.0 at ${fetched} replaces ${world.memo.tallyEnable}; late-notes refused: ${JSON.stringify(error.slice(0, 200))}; after the restart tally serves 2.4.0`);
  })
  .leg("d", "two plugins that need each other are refused by name, before any tarball is fetched", async ({ check, evidence, ...rest }) => {
    const world = rest as unknown as World;
    const home = world.env.HOME!;
    const before = await snapshot(home, world.folderA);
    const asked = world.registry.asked.length;
    const loop = await add(world, world.packs["loop-a"]!, world.folderA, "yes");
    check("loop", !loop.added.ok && /plugins "loop-a" → "loop-b" → "loop-a" need each other/.test(loop.added.error ?? ""), `loop-a: ${JSON.stringify(loop.added)}`);
    check("loop", loop.card === undefined && world.registry.asked.slice(asked).every((path) => !path.endsWith(".tgz")) && (await snapshot(home, world.folderA)) === before, "the refused loop fetched a tarball, showed a card or changed a file");
    evidence(`refused: ${(loop.added.error ?? "").slice(0, 140)}`);
  })
  .leg("d", "removing notes-extra offers tally only once nothing else needs it, and never base", async ({ check, evidence, ...rest }) => {
    const world = rest as unknown as World;
    const served = world.memo.pageServed!;
    const { folderA } = world;
    const offered = async () => (await listed(served)).find((plugin) => plugin.name === "notes-extra")?.removeOffers ?? [];
    const whileNeeded = await offered();
    check("remove", !whileNeeded.includes("tally") && !whileNeeded.includes("base"), `with desk-extra needing tally, removing notes-extra offers ${JSON.stringify(whileNeeded)}`);
    const dropped = await guarded(served, folderA, "removePlugin", { scope: "folder", name: "desk-extra", alsoRemove: [] });
    check("remove", dropped === undefined, `removing desk-extra failed: ${dropped}`);
    const offers = await offered();
    check("remove", offers.includes("tally") && !offers.includes("base"), `with nothing else needing tally, removing notes-extra offers ${JSON.stringify(offers)}`);
    const removed = await guarded(served, folderA, "removePlugin", { scope: "folder", name: "notes-extra", alsoRemove: offers });
    const left = installed(folderA);
    served.host.stop();
    check("remove", removed === undefined && !left.includes("notes-extra") && !left.includes("tally") && left.includes("base") && left.includes("desk-notes"), `after removing notes-extra with ${JSON.stringify(offers)}: ${removed ?? ""} plugins/ holds ${JSON.stringify(left)}`);
    evidence(`while desk-extra needs tally: offers ${JSON.stringify(whileNeeded)}; then ${JSON.stringify(offers)}; plugins/ left ${JSON.stringify(left)}`);
  })
  .leg("d", "the same three through the Plugins page: one approval shows and installs them, with base installed nothing is copied, and the switch runs stamp's script", async ({ check, equal, over, evidence, host, defer, until, ...rest }) => {
    const world = rest as unknown as World;
    const { folderB, env, packs } = world;
    const home = env.HOME!;
    // tally 2.4.0 is out by now: the highest version ^2.1.0 accepts.
    const fetched: Record<string, string | undefined> = { "notes-extra": world.fetched["notes-extra"], board: world.fetched.board, tally: world.fetched["tally@2.4.0"] };
    const base = await add(world, packs.base!, folderB, "yes");
    if (!check("folder", base.added.ok, `adding base to the page's folder: ${base.added.error}`)) return;
    const served = await serve({ host }, folderB, env);
    const browser = await launchChromium();
    defer(() => browser.close());
    const page: Page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    await page.goto(served.address);
    await page.goto(`${new URL(served.address).origin}/?screen=settings`);
    await page.locator("[data-plugin-install]").waitFor({ timeout: 60_000 });
    await page.locator('[data-plugin-install] input[type="file"]').setInputFiles(packs["notes-extra"]!);
    const approval = page.locator('[data-plugin-approval] [data-change-kind="install"]');
    const problem = page.locator("[data-plugin-problem], [data-approval-problem]");
    await approval.or(problem).first().waitFor({ timeout: 60_000 });
    if (!check("card", (await approval.count()) === 1, `the page refused the pack: ${await problem.first().innerText().catch(() => "")}`)) return;
    const hashes: Record<string, string | null> = { "notes-extra": await approval.locator(":scope > div > [data-hash]").first().getAttribute("data-hash") };
    for (const dependency of await approval.locator("[data-dependency]").all()) hashes[(await dependency.getAttribute("data-dependency"))!] = await dependency.locator(":scope > [data-hash]").getAttribute("data-hash");
    equal("card", Object.keys(hashes).sort(), ["board", "notes-extra", "tally"], "the trees the page's approval shows");
    for (const name of over("card · page trees fetched", Object.keys(fetched))) check("card", hashes[name] === fetched[name], `the page showed ${name} at ${hashes[name]}, its fetched tree hashes to ${fetched[name]}`);
    check("folder", (await page.locator("[data-waiting]").count()) === 0, "the page lists base as waiting though it is installed and on");
    await page.locator('[data-plugin-approval] [data-scripts-switch="notes-extra"] input[type="checkbox"]').check({ timeout: 15_000 });
    const starts = served.starts();
    await page.locator("[data-plugin-approval]").getByRole("button", { name: "Approve and restart" }).click({ timeout: 15_000 });
    const answers = () => fetch(`${served.origin}/api/flows`, { signal: AbortSignal.timeout(3_000) }).then((r) => r.ok, () => false);
    const up = await until(async () => served.starts() > starts && (await answers()), (ok) => ok, { ms: 300_000, every: 2_000 });
    await until(() => ask(served, "notes-extra"), (answer) => answer !== undefined, { ms: 20_000, every: 1_000 });
    const plugin = join(pluginsDir(folderB), "notes-extra");
    const enabled = enables(home, folderB);
    const notes = await ask(served, "notes-extra");
    const tally = await ask(served, "tally");
    world.memo.pageServed = served;
    check("card", up && enabled.tally?.hash === fetched.tally && enabled.board?.hash === fetched.board && enabled["notes-extra"]?.hash === (existsSync(plugin) ? await treeHash(plugin) : "none"), `after Approve and the restart the enables are ${JSON.stringify(enabled)}`);
    check("folder", installed(folderB).filter((name) => name === "base").length === 1 && enables(home, folderB).base?.source === "base-1.0.0.fsd-plugin", `base was copied or re-enabled by the page's install: ${JSON.stringify(enables(home, folderB).base)}`);
    const order = ((notes?.order as string[] | undefined) ?? []).filter((name) => ["board", "tally", "notes-extra"].includes(name));
    check("order", JSON.stringify(order) === JSON.stringify(["board", "tally", "notes-extra"]), `through the page the app installed kits in the order ${JSON.stringify(notes?.order)}`);
    check("one", typeof tally?.instance === "string" && notes?.tally === tally.instance, `through the page notes-extra's tally is ${JSON.stringify(notes?.tally)}, the kit's ${JSON.stringify(tally?.instance)}`);
    check("scripts", notes?.stamp === "stamped" && existsSync(join(plugin, "node_modules", "stamp", MARKER)), `with the switch on, stamp's postinstall didn't run or stamp didn't load: ${JSON.stringify(notes?.stamp)}`);
    evidence(`the page showed ${JSON.stringify(hashes)}; after its restart notes-extra loads in order ${JSON.stringify(notes?.order)}, one tally, stamp's script ran with the switch on`);
  })
  .leg("d", "notes-extra's source folder, linked in developer mode, loads with stamp and passes npm test against the peer plugins; its pack keeps the lockfile and leaves out tests and node_modules", async ({ check, evidence, host, ...rest }) => {
    const world = rest as unknown as World;
    const { folderB, env, src, packs } = world;
    const source = join(src, "notes-extra");
    const before = world.memo.pageServed!;
    const removed = await guarded(before, folderB, "removePlugin", { scope: "folder", name: "notes-extra", alsoRemove: [] });
    before.host.stop();
    if (!check("dev", removed === undefined, `removing the installed notes-extra first: ${removed}`)) return;
    const linked = await driver(env, world.scratch, "link", source, folderB);
    check("dev", linked.ok && linked.result?.linked === true, `link: ${JSON.stringify(linked)}`);
    const served = await serve({ host }, folderB, env);
    const notes = await ask(served, "notes-extra");
    const tally = await ask(served, "tally");
    const row = (await listed(served)).find((plugin) => plugin.name === "notes-extra");
    served.host.stop();
    check("dev", notes?.stamp === "stamped" && row?.developer === true && enables(env.HOME!, folderB)["notes-extra"]?.developer === realpathSync(source), `the linked folder: ${JSON.stringify({ notes, row })}`);
    check("one", typeof tally?.instance === "string" && notes?.tally === tally.instance, `in developer mode notes-extra's tally is ${JSON.stringify(notes?.tally)}, the kit's ${JSON.stringify(tally?.instance)}`);
    check("dev", existsSync(join(source, "node_modules", "stamp", MARKER)), "the author's plain npm install didn't run stamp's script");
    const tsx = pathToFileURL(createRequire(repoPath("package.json")).resolve("tsx")).href;
    // Node's own summary line: `# pass 1` in its TAP report, `ℹ pass 1` in the one newer versions print by default.
    const tested = await sh("npm", ["test"], { cwd: source, env: { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --import=${tsx}`.trim() } });
    check("dev", tested.status === 0 && /^(#|ℹ) pass 1$/m.test(tested.out), `npm test in the source folder: ${tested.out.slice(-1200)}`);
    const entries = execFileSync("tar", ["-tzf", packs["notes-extra"]!], { encoding: "utf8" }).split("\n").map((entry) => entry.replace(/^\.\//, "")).filter(Boolean);
    check("dev", entries.includes("package-lock.json") && !entries.some((entry) => entry.startsWith("test/") || entry.startsWith("node_modules/")), `the pack holds ${JSON.stringify(entries)}`);
    evidence(`linked from ${source}: stamp ${JSON.stringify(notes?.stamp)}, drawn developer; npm test passed; the pack holds ${JSON.stringify(entries)}`);
  })
  .run();
