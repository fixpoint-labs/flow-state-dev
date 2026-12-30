/**
 * The adopter goal's First hour leg: what someone who has never seen FSD gets
 * from the quick start, and from copying an example out of the repository,
 * with every `@flow-state-dev/*` package taken from the tarballs under test.
 *
 * **`first-hour.quickstart`** reads the quick start page as a reader does. In
 * an empty folder, in page order: every titled code block is written as the
 * file its title names; every shell block runs, as one `bash -e` script per
 * block; every install line's `@flow-state-dev/*` names map to their
 * tarballs; `pnpm dev` is skipped, because it serves forever and the page's
 * `fsdev run` is the answer this checks. The selection rule is the leg's,
 * never the page's: no marker in the page steers it. The leg adds two things,
 * neither in a file the page writes: model access (a placeholder
 * `OPENAI_API_KEY` and `OPENAI_BASE_URL` pointing at a local stub,
 * `fixtures/stub-model.mjs`), and the override map below, in a
 * `.pnpmfile.cjs` ({@link pnpmfile}), so the folder has no `package.json` until the page
 * makes one and a page that opens with `pnpm init` runs. The cell passes when
 * every block succeeds and the page's `fsdev run` prints the stub's answer.
 * Each block is its own shell, so an `export` in one does not reach the next;
 * the leg's own placeholder key covers the page's `export … sk-...` lines.
 *
 * **`first-hour.example.<name>.<step>`** copies an example (every folder
 * under `examples/` with a `package.json`, {@link exampleCells}) to an empty
 * folder and follows the copy-out recipe in `examples/README.md` verbatim
 * ({@link copyOutRecipe}): its shell lines run in the copy, in order, except
 * the copy and `cd` lines, which are the leg's own copy. Before the recipe's
 * install line runs, every `@flow-state-dev/*` dependency the recipe left on
 * a registry range maps to its tarball ({@link rewriteExampleManifest}), the
 * leg's stand-in for a registry serving the versions under test; a
 * `workspace:` range is left for npm to refuse. Then each step's npm script
 * ({@link EXAMPLE_STEPS}), and for an example that runs with no key, its
 * README's `fsdev run` blocks ({@link readmeRuns}). Each step is its own cell;
 * a step after a failed install fails as not reached.
 *
 * Both run in a temporary folder outside the repository, whose ancestors hold
 * no `@flow-state-dev` install, with the repository's own `node_modules/.bin`
 * taken off `PATH`. After install, every installed `@flow-state-dev/*` must
 * resolve inside the folder at its tarball's version; otherwise the run
 * throws, which the judge reports as `error`, never as an expected fail.
 * Transitive `@flow-state-dev/*` dependencies map to the tarballs through the
 * package manager's overrides (pnpm's through `.pnpmfile.cjs`, npm's in the
 * copied example's `package.json`): the leg's stand-in for a registry that
 * serves the versions under test.
 *
 * A run that could not happen throws too, so it is `error` and never passes
 * the control as an expected fail: a step that would not start, timed out or
 * was killed, and an install the registry or network broke ({@link
 * infrastructureFailure}). An install that fails on what the tarballs ask for
 * (a version no registry has, a peer conflict) is the leg's finding, a `fail`.
 */

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { STUB_ANSWER } from "./fixtures/stub-model.mjs";

const STUB_SCRIPT = fileURLToPath(new URL("./fixtures/stub-model.mjs", import.meta.url));

/**
 * The Start page the first-hour quickstart cell reads, relative to the tree
 * under test. After the five-section docs cutover (FIX-2705) this is
 * `start/run-a-starter.md`; `/docs/getting-started/quick-start` redirects there.
 * The control's older tree names its own page, `control.quickstart` in the manifest.
 */
export const QUICKSTART_PAGE = "apps/docs/docs/start/run-a-starter.md";

/** The README holding the copy-out recipe, relative to the repository. */
export const EXAMPLES_README = "examples/README.md";

/** The heading of the recipe's section in {@link EXAMPLES_README}. */
const RECIPE_HEADING = /^##\s+Copy an example out\s*$/;

/** A recipe line that copies the example or moves into the copy: the leg does both itself. */
const COPY_LINE = /^\s*(cp|cd)\s/;

/** A shell line that runs a flow through the CLI. */
const FSDEV_RUN = /\bfsdev\s+run\b/;

/** A shell line the leg skips: the dev server, which never exits. */
const DEV_SERVER = /^\s*(pnpm|npm|yarn)\s+(run\s+)?dev\s*$/;

/** An install line, whose `@flow-state-dev/*` names map to tarballs. */
const INSTALL_LINE = /^\s*(pnpm\s+(add|install|i)|npm\s+(install|i|add)|yarn\s+add)\b/;

/**
 * A block holding an install line. Only such a block's failure is read for a
 * registry or network cause: any other block's failure is the page's.
 */
const INSTALL_LINE_ANYWHERE = new RegExp(INSTALL_LINE.source, "m");

/** A `@flow-state-dev/*` package name, with an optional version or range. */
const FSD_NAME = /(?<![\w/.-])(@flow-state-dev\/[a-z0-9][a-z0-9-]*)(@[^\s'"]+)?/g;

const SHELL_LANGS = new Set(["bash", "sh", "shell", "zsh"]);

/** The body of every shell block in `markdown`, in page order. */
function shellBlocks(markdown) {
  const blocks = [];
  for (const m of markdown.matchAll(/^(`{3,}|~{3,})(\w*)[^\n]*\n([\s\S]*?)^\1\s*$/gm))
    if (SHELL_LANGS.has(m[2])) blocks.push(m[3].replace(/\n$/, ""));
  return blocks;
}

/**
 * The copy-out recipe in `examples/README.md`: the shell lines of the section
 * under "Copy an example out", in order, without the lines that copy the
 * folder or `cd` into it. Null when the README has no such section.
 */
export function copyOutRecipe(readme) {
  const lines = readme.split("\n");
  const start = lines.findIndex((l) => RECIPE_HEADING.test(l));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##?\s/.test(l));
  const kept = shellBlocks((end === -1 ? rest : rest.slice(0, end)).join("\n"))
    .flatMap((b) => b.split("\n"))
    .filter((l) => !COPY_LINE.test(l));
  return kept.some((l) => l.trim() !== "" && !l.trim().startsWith("#")) ? kept.join("\n") : null;
}

/** An example README's runs: each shell block that runs a flow with `fsdev run`. */
export function readmeRuns(readme) {
  return shellBlocks(readme).filter((b) => FSDEV_RUN.test(b));
}

/**
 * The example cells under `examplesDir`: every folder holding a
 * `package.json` (searched below folders that hold none, so `guides/*`
 * counts), named by its folder. A folder under `plugins/` is no app to copy out:
 * a plugin is installed into Workstation, whose own tests read it. Each has `typecheck`, `test` and `fsdev`;
 * `build` when its manifest has a build script; `run` when its name is in
 * `keyless`, the examples whose README runs need no model key.
 *
 * @returns {{ name: string, dir: string, step: string }[]}
 */
export function exampleCells(examplesDir, keyless) {
  const cells = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name === "node_modules") continue;
      const at = join(dir, entry.name);
      if (at === join(examplesDir, "plugins")) continue;
      if (!existsSync(join(at, "package.json"))) {
        visit(at);
        continue;
      }
      const pkg = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
      const steps = ["typecheck", "test", "fsdev"];
      if (pkg.scripts?.build) steps.push("build");
      if (keyless.has(entry.name)) steps.push("run");
      for (const step of steps) cells.push({ name: entry.name, dir: at, step });
    }
  };
  visit(examplesDir);
  return cells;
}

/**
 * The quick start as steps, in page order: `{ kind: "file", path, content }`
 * for a block with `title="…"`, `{ kind: "shell", script }` for a shell block
 * (dev-server lines removed; a block left with nothing to run is dropped).
 * Untitled non-shell blocks are prose, not steps.
 */
export function quickstartPlan(markdown) {
  const steps = [];
  const lines = markdown.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (!open) continue;
    const [, indent, fence, info] = open;
    const body = [];
    let j = i + 1;
    for (; j < lines.length && !lines[j].startsWith(`${indent}${fence}`); j += 1) body.push(lines[j].slice(indent.length));
    i = j;
    const lang = info.trim().split(/\s+/)[0] ?? "";
    const title = /\btitle=(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(info);
    if (title) {
      steps.push({ kind: "file", path: title[1] ?? title[2] ?? title[3], content: `${body.join("\n")}\n` });
    } else if (SHELL_LANGS.has(lang)) {
      const kept = body.filter((l) => !DEV_SERVER.test(l));
      if (kept.some((l) => l.trim() !== "" && !l.trim().startsWith("#"))) steps.push({ kind: "shell", script: kept.join("\n") });
    }
  }
  return steps;
}

/**
 * Map every `@flow-state-dev/*` name on an install line to its tarball. Lines
 * that are not install lines come back unchanged.
 *
 * @param {Tarballs} tarballs
 * @returns {{ script: string, unknown: string[] }} `unknown`: names with no tarball.
 */
export function mapInstallLines(script, tarballs) {
  const unknown = [];
  const mapped = script
    .split("\n")
    .map((line) => {
      if (!INSTALL_LINE.test(line)) return line;
      const code = line.replace(/\s#.*$/, "");
      return code.replace(FSD_NAME, (_m, name) => {
        const packed = tarballs.get(name);
        if (!packed) {
          unknown.push(name);
          return name;
        }
        return shellQuote(packed.tarball);
      });
    })
    .join("\n");
  return { script: mapped, unknown };
}

/**
 * Stand in for the registry after the recipe's rewrite: each
 * `@flow-state-dev/*` dependency on a registry range becomes its tarball, and
 * every tarball is an npm override, so a transitive `@flow-state-dev/*`
 * dependency gets the version under test too. A `workspace:`, `file:` or
 * `link:` range is left as it is: npm refuses `workspace:`, the error a
 * reader who skips the rewrite gets.
 *
 * @param {Tarballs} tarballs
 * @returns {{ manifest: object, unknown: string[] }} `unknown`: registry-range names with no tarball.
 */
export function rewriteExampleManifest(manifest, tarballs) {
  const out = structuredClone(manifest);
  const unknown = [];
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, range] of Object.entries(out[field] ?? {})) {
      if (!name.startsWith("@flow-state-dev/") || typeof range !== "string" || /^(workspace|file|link):/.test(range)) continue;
      const packed = tarballs.get(name);
      if (packed) out[field][name] = `file:${packed.tarball}`;
      else unknown.push(name);
    }
  }
  out.overrides = { ...(out.overrides ?? {}), ...overrides(tarballs) };
  return { manifest: out, unknown };
}

/**
 * The tarballs under test, by package name.
 *
 * @typedef {Map<string, { tarball: string, version: string }>} Tarballs
 */

/** Every tarball as a `file:` override. */
function overrides(tarballs) {
  return Object.fromEntries([...tarballs].map(([name, { tarball }]) => [name, `file:${tarball}`]));
}

/**
 * The override map as a `.pnpmfile.cjs`, whose `readPackage` hook points each
 * `@flow-state-dev/*` dependency of every package pnpm reads at its tarball.
 * pnpm loads it from the folder with no `package.json` beside it, on every
 * pnpm 10 (the repository pins 10.4.1). `pnpm-workspace.yaml` is not used:
 * before pnpm 10.5 it needs a `packages` field and does not carry
 * `overrides`, and a workspace root refuses a bare `pnpm add`.
 */
export function pnpmfile(tarballs) {
  return [
    "// Written by the adopter goal's First hour leg: @flow-state-dev/* from the tarballs under test.",
    `const tarballs = ${JSON.stringify(overrides(tarballs), null, 2)};`,
    "module.exports = {",
    "  hooks: {",
    "    readPackage(pkg) {",
    '      for (const field of ["dependencies", "optionalDependencies"])',
    "        for (const name of Object.keys(pkg[field] ?? {})) if (tarballs[name]) pkg[field][name] = tarballs[name];",
    "      return pkg;",
    "    },",
    "  },",
    "};",
    "",
  ].join("\n");
}

/**
 * What in a failed install's output says the registry or the network broke
 * it, rather than what the tarballs asked for: a socket or DNS error, a 5xx,
 * pnpm's fetch failures, npm's `network` lines. A 4xx, a missing version or a
 * peer conflict is not here: those come from the tarballs' own dependencies.
 */
const INFRASTRUCTURE = [
  /\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ESOCKETTIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH)\b/,
  /\bERR_PNPM_(META_FETCH_FAIL|FETCH_5\d\d)\b/,
  /\bERR_SOCKET_TIMEOUT\b/,
  /^npm (ERR!|error) network\b/m,
  /^npm (ERR!|error) code E5\d\d\b/m,
  /\b5\d\d (Internal Server Error|Bad Gateway|Service Unavailable|Gateway Time-?out)\b/i,
];

/**
 * The registry or network failure in an install's output, or null.
 *
 * @returns {string | null} the matched text
 */
export function infrastructureFailure(output) {
  for (const re of INFRASTRUCTURE) {
    const m = re.exec(output);
    if (m) return m[0];
  }
  return null;
}

/**
 * Throw when a step did not run to an exit code of its own: it would not
 * start, timed out, or was killed. `spawnSync` reports a timeout as an
 * `ETIMEDOUT` error with the kill signal.
 */
function assertRan(res, what) {
  if (res.error?.code === "ETIMEDOUT") throw new Error(`${what}: timed out, killed with ${res.signal}`);
  if (res.error) throw new Error(`${what}: could not run (${res.error.code ?? res.error.message})`);
  if (res.status == null) throw new Error(`${what}: killed by ${res.signal}`);
}

/** Throw when a failed install's output names a registry or network failure. */
function assertNotInfrastructure(res, what) {
  const hit = res.status !== 0 ? infrastructureFailure(`${res.stderr ?? ""}\n${res.stdout ?? ""}`) : null;
  if (hit) throw new Error(`${what}: the registry or network failed the install (${hit}):\n${tail(res)}`);
}

/**
 * The copy-out recipe's steps after install, one cell each: the example's own
 * npm script, as its README names it. `fsdev` is `--help`, which needs no
 * model and proves the CLI the example depends on runs from the copy. `run`
 * is not here: it runs the README's own blocks.
 */
export const EXAMPLE_STEPS = {
  typecheck: ["npm", ["run", "typecheck"]],
  test: ["npm", ["test"]],
  fsdev: ["npm", ["run", "fsdev", "--", "--help"]],
  build: ["npm", ["run", "build"]],
};

const STEP_TIMEOUT = 600_000;

/**
 * The environment a reader's shell has: the runner's, with every model key,
 * provider endpoint and `FSDEV_*` model override removed, the repository's `node_modules/.bin` off `PATH`, and the leg's
 * placeholder key and stub endpoint when `stub` is given.
 */
export function readerEnv(base, repoRoot, stub) {
  const env = { ...base };
  for (const k of Object.keys(env))
    if (/^(OPENAI|ANTHROPIC|GOOGLE_GENERATIVE_AI|AI_GATEWAY|OPENROUTER|FSDEV)_/.test(k)) delete env[k];
  for (const k of ["INIT_CWD", "npm_config_local_prefix", "PNPM_SCRIPT_SRC_DIR"]) delete env[k];
  for (const k of Object.keys(env)) if (k.startsWith("npm_package_") || k.startsWith("npm_lifecycle_")) delete env[k];
  const root = resolve(repoRoot);
  env.PATH = (env.PATH ?? "")
    .split(delimiter)
    .filter((p) => p !== "" && resolve(p) !== root && !resolve(p).startsWith(`${root}${sep}`))
    .join(delimiter);
  if (stub) {
    env.OPENAI_API_KEY = "sk-placeholder-not-a-key";
    env.OPENAI_BASE_URL = stub;
  }
  return env;
}

/**
 * Refuse to run in a folder a `@flow-state-dev` install above it could leak
 * into: Node walks every ancestor's `node_modules`.
 */
export function assertIsolated(dir) {
  for (let d = dirname(resolve(dir)); ; d = dirname(d)) {
    if (existsSync(join(d, "node_modules", "@flow-state-dev")))
      throw new Error(`${d}/node_modules/@flow-state-dev exists above ${dir}; an install there would shadow the tarballs`);
    if (dirname(d) === d) break;
  }
}

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

/** The `@flow-state-dev/*` names a `package.json` depends on, in any field. */
function fsdDependencies(pkg) {
  return DEP_FIELDS.flatMap((f) => Object.keys(pkg[f] ?? {})).filter((n) => n.startsWith("@flow-state-dev/"));
}

/**
 * Where Node loads package `name` from when code in `fromDir` imports it: the
 * first of Node's own lookup paths (`require.resolve.paths`) that holds it,
 * real path. Null when none does.
 */
function resolvePackageDir(fromDir, name) {
  for (const base of createRequire(join(fromDir, "noop.js")).resolve.paths(name) ?? []) {
    const at = join(base, name);
    if (existsSync(join(at, "package.json"))) return realpathSync(at);
  }
  return null;
}

/**
 * The resolution guard for a folder after install: every `@flow-state-dev/*`
 * its code can load resolves inside the folder, at its tarball's version.
 * The walk starts from what the folder's `package.json` names and what its
 * top-level scope holds, and follows each resolved package's own
 * `@flow-state-dev/*` dependencies from where that package sits, so a copy
 * nested under another package is checked like a top-level one.
 *
 * @param {Tarballs} tarballs
 * @returns {string[]} violations
 */
export function installedOutsideTarballs(dir, tarballs) {
  const violations = [];
  const inside = `${realpathSync(dir)}${sep}`;
  const scope = join(dir, "node_modules", "@flow-state-dev");
  const manifest = join(dir, "package.json");
  const roots = new Set([
    ...(existsSync(manifest) ? fsdDependencies(JSON.parse(readFileSync(manifest, "utf8"))) : []),
    ...(existsSync(scope) ? readdirSync(scope).map((e) => `@flow-state-dev/${e}`) : []),
  ]);
  const queue = [...roots].map((name) => ({ name, from: dir, via: "the folder" }));
  const seen = new Set();
  while (queue.length > 0) {
    const { name, from, via } = queue.shift();
    const real = resolvePackageDir(from, name);
    if (real == null || seen.has(real)) continue;
    seen.add(real);
    if (!real.startsWith(inside)) {
      violations.push(`${name} (from ${via}) resolves to ${real}, outside the folder`);
      continue;
    }
    const pkg = JSON.parse(readFileSync(join(real, "package.json"), "utf8"));
    const want = tarballs.get(name)?.version;
    if (want == null) violations.push(`${name}@${pkg.version} (from ${via}) is installed and is not one of the tarballs`);
    else if (pkg.version !== want) violations.push(`${name} (from ${via}) installed ${pkg.version}, the tarball is ${want}`);
    for (const dep of fsdDependencies(pkg)) queue.push({ name: dep, from: real, via: name });
  }
  return violations;
}

/**
 * A bare `fsdev` on the reader's `PATH` must be the folder's own install: a
 * globally linked workspace CLI would run the repository's code and call it
 * the tarball. Not on `PATH` at all is the reader's problem, and the block
 * fails as it would for them. Checked before every shell block, not only
 * those that look like they call `fsdev`: a command can sit anywhere in a
 * shell line (`A=b fsdev`, `x && fsdev`, `$(fsdev …)`), and no pattern
 * over the block finds them all.
 */
export function assertFsdevFromFolder(dir, env) {
  const res = spawnSync("bash", ["-c", "command -v fsdev"], { cwd: dir, env, encoding: "utf8" });
  const found = (res.stdout ?? "").trim();
  if (res.status !== 0 || found === "") return;
  const real = realpathSync(found);
  if (!real.startsWith(`${realpathSync(dir)}${sep}`))
    throw new Error(`resolution guard: fsdev on PATH is ${found} (${real}), outside the folder`);
}

function shellQuote(s) {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

function tail(res) {
  return `${res.stderr ?? ""}\n${res.stdout ?? ""}`.trim().slice(-800);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Start the stub model; returns its base URL and a stop function. */
function startStub(work) {
  const portFile = join(work, "stub-model.url");
  rmSync(portFile, { force: true });
  const child = spawn(process.execPath, [STUB_SCRIPT, portFile], { stdio: "ignore" });
  for (let i = 0; i < 100 && !existsSync(portFile); i += 1) sleepSync(50);
  if (!existsSync(portFile)) {
    child.kill();
    throw new Error("the stub model did not start within 5s");
  }
  const url = readFileSync(portFile, "utf8").trim();
  const served = () => (existsSync(`${portFile}.log`) ? readFileSync(`${portFile}.log`, "utf8").trim().split("\n").filter(Boolean) : []);
  return { url, served, stop: () => child.kill() };
}

/**
 * Run the quick start in `dir`, an empty folder. Returns the cell's failures;
 * throws when the run itself is broken (the stub would not start, the folder
 * is not isolated, a package resolved outside the folder, a block would not
 * run to an exit code, the registry or network failed an install block).
 *
 * @param {{ markdown: string, dir: string, repoRoot: string, tarballs: Tarballs, timeout?: number, log?: (s: string) => void }} opts
 */
export function runQuickstart({ markdown, dir, repoRoot, tarballs, timeout = STEP_TIMEOUT, log = () => {} }) {
  assertIsolated(dir);
  const steps = quickstartPlan(markdown);
  if (!steps.some((s) => s.kind === "shell" && /\bfsdev\s+run\b/.test(s.script)))
    return ["the quick start has no `fsdev run` block, so it never shows an answer"];
  // The pnpmfile maps transitive @flow-state-dev/* dependencies to the
  // tarballs, and leaves the folder without a package.json.
  writeFileSync(join(dir, ".pnpmfile.cjs"), pnpmfile(tarballs));
  const stub = startStub(dirname(dir));
  try {
    const env = readerEnv(process.env, repoRoot, stub.url);
    // The guard runs before any verdict, pass or fail: a run that installed a
    // package from outside the folder is broken, not an expected fail.
    const guard = () => {
      const violations = installedOutsideTarballs(dir, tarballs);
      if (violations.length > 0) throw new Error(`resolution guard: ${violations.join("; ")}`);
    };
    let answered = null;
    for (const [n, step] of steps.entries()) {
      if (step.kind === "file") {
        mkdirSync(dirname(join(dir, step.path)), { recursive: true });
        writeFileSync(join(dir, step.path), step.content);
        log(`    wrote ${step.path}`);
        continue;
      }
      const { script, unknown } = mapInstallLines(step.script, tarballs);
      const first = step.script.split("\n").find((l) => l.trim() && !l.trim().startsWith("#"))?.trim();
      if (unknown.length > 0) {
        guard();
        return [`quickstart: FAIL at block ${n + 1} (${first}): installs ${unknown.join(", ")}, which has no tarball`];
      }
      assertFsdevFromFolder(dir, env);
      const res = spawnSync("bash", ["-e", "-c", script], { cwd: dir, env, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
      log(`    ran ${first} · exit ${res.status ?? res.signal}`);
      const what = `quickstart block ${n + 1} (${first})`;
      assertRan(res, what);
      if (INSTALL_LINE_ANYWHERE.test(step.script)) assertNotInfrastructure(res, what);
      if (res.status !== 0) {
        guard();
        return [`quickstart: FAIL at block ${n + 1} (${first}): exit ${res.status ?? res.signal}`, ...tail(res).split("\n").slice(-12)];
      }
      if (/\bfsdev\s+run\b/.test(step.script)) answered = (res.stdout ?? "").includes(STUB_ANSWER);
    }
    guard();
    if (!answered)
      return [`quickstart: FAIL at fsdev run: exited 0 without the stub's answer (${stub.served().length} model request(s) served)`];
    return [];
  } finally {
    stub.stop();
  }
}

/**
 * One example's copy-out run, step by step on demand: `step(name)` runs the
 * recipe up to and including that step once and returns its failures.
 * Install (the recipe) runs first and once; a later step after a failed
 * install fails as not reached, and with no recipe every step fails. A step
 * that would not run to an exit code, or an install the registry or network
 * broke, throws, and so does every later step after a broken install: none of
 * them ran.
 *
 * @param {{ src: string, dir: string, recipe: string | null, repoRoot: string, tarballs: Tarballs, timeout?: number, log?: (s: string) => void }} opts
 */
export function exampleRun({ src, dir, recipe, repoRoot, tarballs, timeout = STEP_TIMEOUT, log = () => {} }) {
  const results = new Map();
  const env = readerEnv(process.env, repoRoot, null);
  const spawnOpts = { cwd: dir, env, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 };
  const failed = (step, res) => [`${step}: exit ${res.status}`, ...tail(res).split("\n").slice(-12)];
  const shell = (step, script) => {
    const res = spawnSync("bash", ["-e", "-c", script], spawnOpts);
    const first = script.split("\n").find((l) => l.trim() && !l.trim().startsWith("#"))?.trim();
    log(`    ${step}: ${first} · exit ${res.status ?? res.signal}`);
    assertRan(res, `${step} (${first})`);
    return res;
  };
  const run = (step) => {
    const [cmd, args] = EXAMPLE_STEPS[step];
    const res = spawnSync(cmd, args, spawnOpts);
    log(`    ${step}: ${[cmd, ...args].join(" ")} · exit ${res.status ?? res.signal}`);
    assertRan(res, step);
    return res.status === 0 ? [] : failed(step, res);
  };
  // The README's runs, each a shell block: every block exits 0, with one
  // `flow_complete` result per `fsdev run` line in it.
  const runReadme = () => {
    const readme = join(dir, "README.md");
    const blocks = existsSync(readme) ? readmeRuns(readFileSync(readme, "utf8")) : [];
    if (blocks.length === 0) return ["run: the README has no `fsdev run` block"];
    for (const block of blocks) {
      const res = shell("run", block);
      if (res.status !== 0) return failed("run", res);
      const wanted = block.split("\n").filter((l) => FSDEV_RUN.test(l)).length;
      const results = (res.stdout ?? "").split("\n").filter((l) => l.includes('"type":"flow_complete"')).length;
      if (results < wanted) return [`run: ${results} of ${wanted} fsdev run(s) returned a result`, ...tail(res).split("\n").slice(-12)];
    }
    return [];
  };
  let broken = null;
  const install = () => {
    if (broken) throw broken;
    if (results.has("install")) return results.get("install");
    try {
      results.set("install", copyAndInstall());
    } catch (err) {
      broken = err;
      throw err;
    }
    return results.get("install");
  };
  const copyAndInstall = () => {
    assertIsolated(dir);
    if (!existsSync(join(src, "package.json"))) throw new Error(`${src} has no package.json`);
    if (recipe == null) return [`install: ${EXAMPLES_README} has no copy-out recipe to follow`];
    cpSync(src, dir, { recursive: true, filter: (p) => !/(^|[\\/])(node_modules|\.next|\.turbo|dist)$/.test(p) });
    const lines = recipe.split("\n");
    const at = lines.findIndex((l) => INSTALL_LINE.test(l));
    if (at === -1) return ["install: the copy-out recipe has no install line"];
    const before = lines.slice(0, at).join("\n");
    if (before.split("\n").some((l) => l.trim() !== "" && !l.trim().startsWith("#"))) {
      const res = shell("install", before);
      if (res.status !== 0) return failed("install", res);
    }
    const { manifest, unknown } = rewriteExampleManifest(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), tarballs);
    writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    if (unknown.length > 0) return [`install: ${unknown.join(", ")} has no tarball`];
    const res = shell("install", lines.slice(at).join("\n"));
    assertNotInfrastructure(res, "install");
    if (res.status !== 0) return failed("install", res);
    const violations = installedOutsideTarballs(dir, tarballs);
    if (violations.length > 0) throw new Error(`resolution guard: ${violations.join("; ")}`);
    return [];
  };
  return {
    step(name) {
      if (name !== "install" && name !== "run" && !(name in EXAMPLE_STEPS)) throw new Error(`no copy-out step named ${name}`);
      const installed = install();
      if (name === "install") return installed;
      if (installed.length > 0) return [`${name}: not reached, install failed`];
      if (!results.has(name)) results.set(name, name === "run" ? runReadme() : run(name));
      return results.get(name);
    },
  };
}
