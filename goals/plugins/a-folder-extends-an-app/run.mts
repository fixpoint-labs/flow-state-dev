// The closure of FIX-3166 (FIX-3175).
/**
 * Goal check: a folder extends an app with no code
 * in the app, the app lists what the folder filled and skipped, and the
 * foundation reads files with fewer lines than before.
 *
 * Model-free. Every leg types the fixture app's own command (`fixture/app.mts`,
 * `createAppCli` with nothing of its own) as a user would: `init`, `pack` and
 * `add`, with `add`'s "Enable this tree?" answered on a terminal (`script`
 * gives it one). Every assertion then reads `fsdev run` against the fixture
 * host, stdin and stdout not a terminal, as CI sees it: the task's answer and
 * stderr. Never a child's return value.
 *
 * Every fixture repository sits beside the run's own `$HOME`, never at or
 * above it.
 *
 * Built on the goal DSL: legs a to e, j (the journeys) and sweep, each tag
 * named under its leg (`c:layered`). A leg's part that throws is recorded under
 * that part's tag, so one broken setup does not hide the rest.
 *
 * Run: pnpm tsx goals/plugins/a-folder-extends-an-app/run.mts
 * Controls: GOAL_CONTROL=before-shared-walk | no-required | no-user-scope | linked-node-modules (see goal.md)
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gitStartRecorder } from "../../lib/git-recorder.mts";
import { gitServer } from "../../lib/git-server.mts";
import { goalTmpDir, readCapture, REPO_ROOT } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TMP = goalTmpDir("plugins-a-folder-extends-an-app");
const HOME = join(TMP, "home");
mkdirSync(HOME, { recursive: true });

// The main commit before FIX-3171 first merged (#6342).
/** The `main` commit before the shared walk first merged: no plugin is read there. */
const BEFORE_SHARED_WALK = "662fb3f7b4^";
const control = process.env.GOAL_CONTROL;

/** The checkout the legs run in: this one, or under `before-shared-walk` a fresh one of that commit with its own install and builds. */
function checkout(): string {
  if (control !== "before-shared-walk") return REPO_ROOT;
  const at = join(TMP, "before-shared-walk");
  if (!existsSync(join(at, "node_modules"))) {
    rmSync(at, { recursive: true, force: true });
    // A worktree an earlier run left half-removed would refuse the add.
    execFileSync("git", ["-C", REPO_ROOT, "worktree", "prune"], { stdio: "ignore" });
    execFileSync("git", ["-C", REPO_ROOT, "worktree", "add", "--detach", at, BEFORE_SHARED_WALK], { stdio: "ignore" });
    execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: at, stdio: "ignore" });
    for (const pkg of ["contracts", "core", "engine", "workspace", "client", "react", "node", "app", "orchestration", "scheduled", "tools", "workforce"]) {
      // A package that isn't on that commit, or doesn't build there, is left: the leg reads what the app does without it.
      spawnSync("pnpm", ["--filter", `@flow-state-dev/${pkg}`, "build"], { cwd: at, stdio: "ignore" });
    }
  }
  return at;
}
const REPO = checkout();
// The fixture runs inside the checkout's own goals/, so its imports resolve to that checkout's packages.
const FIXTURE = control === "before-shared-walk" ? join(REPO, "goals", ".closure-fixture") : join(HERE, "fixture");
if (control === "before-shared-walk") cpSync(join(HERE, "fixture"), FIXTURE, { recursive: true });
const TSX = join(REPO, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO, "packages/fsdev/bin/fsdev.ts");

/** A shim `git` first on PATH that records each start, so a leg can tell whether any git process ran. */
const { dir: SHIM, started: GIT_STARTED } = gitStartRecorder(TMP);

/** The environment, without this machine's model overrides or another goal's switches. */
function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^(FSDEV_|PLUGINS_|CLOSURE_|GIT_SSL_CAINFO$)/.test(key)) env[key] = value;
  }
  return { ...env, HOME, PATH: `${SHIM}:${process.env.PATH}`, NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", ...extra };
}

/** `value` as one POSIX shell argument. */
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * The app's command, as a user types it. With `answer`, on a terminal (`script`
 * gives the command one), typing `answer` at its question; else with none.
 */
function closure(args: string[], options: { answer?: string; env?: Record<string, string> } = {}): { status: number; out: string } {
  const env = baseEnv(options.env);
  const ran =
    options.answer === undefined
      ? spawnSync(TSX, [join(FIXTURE, "app.mts"), ...args], { cwd: TMP, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      : spawnSync("script", ["-qec", [TSX, join(FIXTURE, "app.mts"), ...args].map(quote).join(" "), "/dev/null"], { cwd: TMP, env, encoding: "utf8", input: `${options.answer}\n` });
  return { status: ran.status ?? 1, out: `${ran.stdout ?? ""}${ran.stderr ?? ""}` };
}

/**
 * `add` typed with a yes on a terminal, without blocking this process: for a
 * source this process serves (the git server), whose event loop must stay free.
 */
async function addServed(source: string, root: string, env: Record<string, string>): Promise<void> {
  const child = spawn("script", ["-qec", [TSX, join(FIXTURE, "app.mts"), "add", source, root].map(quote).join(" "), "/dev/null"], { cwd: TMP, env: baseEnv(env) });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  child.stdin.end("y\n");
  const status = await new Promise<number>((done) => child.on("close", (code) => done(code ?? 1)));
  if (status !== 0 || !/^Added \S+ to /m.test(out)) throw new Error(`add ${source} into ${root} failed (exit ${status}): ${out.slice(-600)}`);
}

/** `fsdev run <flow> <action>` against the fixture host over `root`, stdin and stdout not a terminal. */
function fsdevRun(name: string, root: string, flow: string, action: string, input: unknown, options: { user?: string; org?: string; env?: Record<string, string> } = {}): { status: number; output: any; stderr: string } {
  const capture = join(TMP, `${name}.json`);
  rmSync(capture, { force: true });
  const ran = spawnSync(
    TSX,
    [FSDEV, "run", flow, action, "--input", JSON.stringify(input), "--config", join(FIXTURE, "fsdev.config.mts"), "--capture", capture, "--quiet", ...(options.user ? ["--user", options.user] : []), ...(options.org ? ["--org", options.org] : [])],
    { cwd: TMP, env: baseEnv({ CLOSURE_ROOT: root, ...options.env }), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const status = ran.status ?? 1;
  return { status, output: status === 0 && existsSync(capture) ? readCapture(capture).result.output : undefined, stderr: ran.stderr ?? "" };
}

/** A working root beside `$HOME`, made an app folder and trusted through `init --trust`. */
function trustedRoot(name: string, env: Record<string, string> = {}): string {
  const root = join(TMP, name);
  rmSync(root, { recursive: true, force: true });
  const init = closure(["init", root, "--trust"], { env });
  if (init.status !== 0) throw new Error(`setup · init ${root} failed: ${init.out}`);
  return root;
}

/** The fixture plugin `name`, copied to a source folder (its `package.json` → `flowState` changed by `edit`), then packed with `pack`: the archive's path. */
function packed(name: string, as: string, edit: (flowState: Record<string, unknown>) => void = () => {}): { dir: string; archive: string } {
  const dir = join(TMP, "src", as);
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(FIXTURE, "plugins", name), dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  edit(manifest.flowState);
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  // An author packs a kit in a project that installed FSD: `pack` builds and imports the kit there. Never shipped.
  if (existsSync(join(dir, "kit"))) symlinkSync(join(REPO, "goals/node_modules"), join(dir, "node_modules"));
  const out = join(TMP, "out", as);
  const ran = closure(["pack", dir, "--out", out]);
  const file = /^Packed \S+ \S+: (.+)$/m.exec(ran.out)?.[1]?.trim();
  if (ran.status !== 0 || file === undefined) throw new Error(`setup · pack ${dir} failed: ${ran.out}`);
  return { dir, archive: file };
}

/** `add` typed with a yes on a terminal; refused or declined fails the setup. */
function added(source: string, root: string, extra: string[] = [], env: Record<string, string> = {}): string {
  const ran = closure(["add", source, root, ...extra], { answer: "y", env });
  if (ran.status !== 0 || !/^Added \S+ to /m.test(ran.out)) throw new Error(`add ${source} into ${root} failed (exit ${ran.status}): ${ran.out.slice(-600)}`);
  return ran.out;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const tail = (text: string) => text.slice(-700);

/** Run one part of a leg; a throw is recorded under its tag, and the next part runs. */
const part = (fail: LegContext["fail"], tag: string, body: () => void | Promise<void>) =>
  Promise.resolve()
    .then(body)
    .catch((error: Error) => fail(tag, error.message));

await goal("plugins › a folder extends an app", { model: "n/a", issue: "FIX-3175" })
  // Leg a on the `main` commit before FIX-3171 first merged.
  .control("before-shared-walk", { mustFail: ["a:answers"], legs: ["a"] })
  // `needs-ui` and `hooker` packed with `required` removed.
  .control("no-required", { mustFail: ["b:required", "d:required"] })
  // The single-user host reads no user scope.
  .control("no-user-scope", { mustFail: ["c:layered"] })
  // `$HOME/node_modules` linked to an installed copy: leg e must pass, so its failure without the link is the host's resolution.
  .control("linked-node-modules", { mustFail: [], legs: ["e"] })
  .setup(({ defer }) => {
    if (control === "before-shared-walk") defer(() => execFileSync("git", ["-C", REPO_ROOT, "worktree", "remove", "--force", REPO], { stdio: "ignore" }));
    /** What leg a's run said on stderr, for the sweep leg's walk check. */
    return { shared: { aStderr: undefined as string | undefined } };
  })
  .leg("a", "a plugin added from a git URL, through the CLI, answers", async ({ shared, fail, over, evidence }) => {
    await part(fail, "answers", async () => {
      const root = trustedRoot("a");
      const { dir } = packed("helper", "helper-git");
      const repos = join(TMP, "repos");
      mkdirSync(repos, { recursive: true });
      execFileSync("git", ["init", "--quiet", "--bare", join(repos, "helper.git")]);
      const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-C", dir, ...args], { stdio: "ignore" });
      git("init", "--quiet", "-b", "main");
      git("add", "-A");
      git("commit", "--quiet", "-m", "helper 1.0.0");
      git("push", "--quiet", join(repos, "helper.git"), "main");
      execFileSync("git", ["-C", join(repos, "helper.git"), "symbolic-ref", "HEAD", "refs/heads/main"]);
      const server = await gitServer(repos, TMP);
      try {
        await addServed(`${server.url}/helper.git`, root, { GIT_SSL_CAINFO: server.ca });
      } finally {
        server.close();
      }
      const asked = fsdevRun("a-ask", root, "probe", "ask", { worker: "helper", task: "list the open tickets" });
      over("answers · workers served", asked.output?.roster ?? []);
      if (asked.status !== 0) fail("answers", `the app did not start (exit ${asked.status}): ${tail(asked.stderr)}`);
      else if (typeof asked.output?.answer !== "string" || !asked.output.answer.startsWith("helper (the helper a plugin brought)")) {
        fail("answers", `the plugin's worker did not answer: ${JSON.stringify(asked.output)}`);
      } else if (!asked.output.roster.includes("front-desk")) fail("answers", `the app's own worker is gone: ${JSON.stringify(asked.output.roster)}`);
      else evidence(`a:answers: ${asked.output.answer}; roster ${JSON.stringify(asked.output.roster)}`);
      const unmatched = new RegExp(`no slot reads 1 file in ${escape(join(root, ".flow-state/plugins/helper/ui"))}: panel\\.tsx`);
      if (!unmatched.test(asked.stderr)) fail("report", `stderr should list the plugin's ui/panel.tsx as no slot's: ${tail(asked.stderr)}`);
      else evidence(`a:report: "${asked.stderr.match(unmatched)![0]}"`);
      // The walk, on the same run: graded by the sweep leg.
      shared.aStderr = asked.stderr;
      // A finding's evidence: init's own `.gitignore` is a report line in every app folder.
      if (/no slot reads 1 file in [^\n]*\/\.flow-state: \.gitignore/.test(asked.stderr)) evidence("finding: init's .flow-state/.gitignore is reported as a file no slot reads");
    });
  })
  .leg("b", "a plugin whose required fill has no slot is refused", async ({ fail, evidence }) => {
    await part(fail, "required", () => {
      const root = trustedRoot("b");
      const { archive } = packed("needs-ui", "needs-ui", (flowState) => {
        if (control === "no-required") delete flowState.required;
      });
      added(archive, root);
      const run = fsdevRun("b-ask", root, "probe", "ask", { worker: "front-desk", task: "x" });
      const named = /plugin "needs-ui" \([^)]*\) requires "ui\/panel\.tsx" to fill a slot, and no slot in this app reads it/;
      if (run.status === 0) fail("required", `the app started with a required fill no slot reads: ${tail(run.stderr)}`);
      else if (!named.test(run.stderr)) fail("required", `the failure doesn't name the fill and the missing slot: ${tail(run.stderr)}`);
      else evidence(`b:required: refused, "${run.stderr.match(named)![0]}"`);
    });
  })
  .leg("c", "a person's own worker is served beside the base config; a shared server refuses one", async ({ fail, over, evidence }) => {
    await part(fail, "layered", () => {
      // Single-user host: the working root's `.flow-state/` is the base config, `$HOME/.flow-state/` the person's own.
      const root = trustedRoot("c");
      const workers = { base: join(root, ".flow-state/workforce/org/workers/base-desk"), own: join(HOME, ".flow-state/workforce/org/workers/my-desk") };
      mkdirSync(workers.base, { recursive: true });
      writeFileSync(join(workers.base, "WORKER.md"), "---\ndescription: the base config's desk\n---\nYou are everyone's desk.\n");
      mkdirSync(workers.own, { recursive: true });
      writeFileSync(join(workers.own, "WORKER.md"), "---\ndescription: my own desk\n---\nYou are my desk.\n");
      try {
        const asked = fsdevRun("c-ask", root, "probe", "ask", { worker: "my-desk", task: "what's on my plate" }, { env: control === "no-user-scope" ? { CLOSURE_NO_USER_SCOPE: "1" } : {} });
        const roster: string[] = asked.output?.roster ?? [];
        over("layered · workers served", roster);
        if (asked.status !== 0) fail("layered", `the app did not start (exit ${asked.status}): ${tail(asked.stderr)}`);
        else {
          if (typeof asked.output.answer !== "string" || !asked.output.answer.startsWith("my-desk (my own desk)")) fail("layered", `the person's own worker did not answer: ${JSON.stringify(asked.output)}`);
          else evidence(`c:layered: ${asked.output.answer}`);
          if (!roster.includes("base-desk")) fail("layered", `the base config's worker is not served beside the person's own: ${JSON.stringify(roster)}`);
          else evidence(`c:layered: roster ${JSON.stringify(roster)}`);
        }
      } finally {
        rmSync(join(HOME, ".flow-state/workforce"), { recursive: true, force: true });
      }
    });

    // Lands with FIX-3216; this branch is expected to fail it.
    await part(fail, "shared-refusal", () => {
      // A home of its own, so an add that wrongly succeeds can't reach the other legs' user scope.
      const multi = { CLOSURE_PRINCIPALS: "multi", HOME: join(TMP, "home-shared") };
      rmSync(multi.HOME, { recursive: true, force: true });
      mkdirSync(multi.HOME, { recursive: true });
      const root = trustedRoot("c-shared", multi);
      // The base config everyone on the server gets, so the roster read below is not empty.
      const base = join(root, ".flow-state/workforce/org/workers/base-desk");
      mkdirSync(base, { recursive: true });
      writeFileSync(join(base, "WORKER.md"), "---\ndescription: the base config's desk\n---\nYou are everyone's desk.\n");
      const { archive } = packed("helper", "helper-shared-server");
      const ran = closure(["add", archive, root, "--scope", "user"], { answer: "y", env: multi });
      if (ran.status === 0) fail("shared-refusal", `\`add --scope user\` on a shared server exited 0: ${tail(ran.out)}`);
      else if (!/not yet on shared servers/.test(ran.out)) fail("shared-refusal", `the refusal doesn't say "not yet on shared servers": ${tail(ran.out)}`);
      else evidence(`c:shared-refusal: refused, ${ran.out.trim().split("\n").at(-1)}`);
      const asked = fsdevRun("c-shared-ask", root, "probe", "ask", { worker: "helper", task: "x" }, { user: "alice", env: multi });
      const roster: string[] = asked.output?.roster ?? [];
      over("shared-refusal · workers served", roster);
      if (asked.status !== 0) fail("shared-refusal", `the app did not start (exit ${asked.status}): ${tail(asked.stderr)}`);
      else if (!roster.includes("base-desk")) fail("shared-refusal", `the base config's worker is not served: ${JSON.stringify(roster)}`);
      else if (roster.includes("helper") || asked.output.answer !== null) fail("shared-refusal", `the refused plugin's worker is served: ${JSON.stringify(asked.output)}`);
      else evidence(`c:shared-refusal: no helper in the next run's roster ${JSON.stringify(roster)}`);
    });
  })
  .leg("d", "a plugin's dead hook files are reported, and a required one refused", async ({ fail, over, evidence }) => {
    await part(fail, "hooks", () => {
      const root = trustedRoot("d");
      const { archive } = packed("hooker", "hooker");
      added(archive, root);
      const run = fsdevRun("d-ping", root, "relay-flow", "ping", {});
      const lines = [
        /never runs: "plugins\/hooker\/hooks\/misspelled\.json" in the folder scope \([^)]*\) fills "notd" on hooks slot "relay\.hooks", which takes "noted", "quiet"/,
        /never runs: "plugins\/hooker\/hooks\/undeclared\.json" in the folder scope \([^)]*\) fills "quiet" on hooks slot "relay\.hooks", which no flow kit "relay" installed declares/,
      ];
      over("hooks · report lines graded", lines);
      if (run.status !== 0) fail("hooks", `the app did not start beside two dead hook files: ${tail(run.stderr)}`);
      for (const line of lines) {
        if (!line.test(run.stderr)) fail("hooks", `stderr lacks ${line.source}: ${tail(run.stderr)}`);
        else evidence(`d:hooks: "${run.stderr.match(line)![0]}"`);
      }
      const code = fsdevRun("d-code", root, "relay-flow", "ping", {}, { env: { CLOSURE_DEAD_CODE_FILL: "1" } });
      const codeLine = /the app fills "quiet" on hooks slot "relay\.hooks" \(block "from-code"\), which no flow kit "relay" installed declares/;
      if (code.status === 0) fail("hooks", "the app's own code fill for a point no flow declares let the app start");
      else if (!codeLine.test(code.stderr)) fail("hooks", `the code fill's refusal doesn't name the point: ${tail(code.stderr)}`);
      else evidence(`d:hooks: code fill refused, "${code.stderr.match(codeLine)![0]}"`);
    });
    // In a run of its own: the plugin marks the undeclared-point file required.
    await part(fail, "required", () => {
      const requiredRoot = trustedRoot("d-required");
      const req = packed("hooker", "hooker-required", (flowState) => {
        if (control !== "no-required") flowState.required = ["hooks/undeclared.json"];
      });
      added(req.archive, requiredRoot);
      const strict = fsdevRun("d-required", requiredRoot, "relay-flow", "ping", {});
      const named = /"plugins\/hooker\/hooks\/undeclared\.json" in the folder scope \([^)]*\) fills "quiet" on hooks slot "relay\.hooks", which no flow kit "relay" installed declares[^\n]*its plugin requires that file/;
      if (strict.status === 0) fail("required", "the app started with a required hook file for a point no flow declares");
      else if (!named.test(strict.stderr)) fail("required", `the refusal doesn't name the file, point and slot: ${tail(strict.stderr)}`);
      else evidence(`d:required: refused, "${strict.stderr.match(named)![0]}"`);
    });
  })
  .leg("e", "a plugin's server-side kit takes zod from the host, with no node_modules above it", async ({ fail, evidence }) => {
    await part(fail, "host-libraries", () => {
      const root = trustedRoot("e");
      const { archive } = packed("bundled", "bundled");
      added(archive, root, ["--scope", "user"]);
      const installed = join(HOME, ".flow-state/plugins/bundled");
      const link = join(HOME, "node_modules");
      if (control === "linked-node-modules") symlinkSync(join(REPO, "goals/node_modules"), link);
      try {
        // Every folder from the installed plugin up to `/`: none may hold a node_modules, a link included.
        const above: string[] = [];
        for (let dir = installed; ; dir = dirname(dir)) {
          if (existsSync(join(dir, "node_modules")) || lstatSync(join(dir, "node_modules"), { throwIfNoEntry: false }) !== undefined) above.push(join(dir, "node_modules"));
          if (dirname(dir) === dir) break;
        }
        if (control === "linked-node-modules") evidence(`e:host-libraries (control): zod reachable only through ${above.join(", ")}`);
        else if (above.length > 0) fail("host-libraries", `a node_modules above the plugin would answer for the host: ${above.join(", ")}`);
        const ask = fsdevRun("e-ask", root, "bundled-flow", "ask", {});
        if (ask.output?.answer !== "the bundled kit answers with the host's zod") fail("host-libraries", `the plugin's kit did not answer (exit ${ask.status}): ${tail(ask.stderr)}`);
        else evidence(`e:host-libraries: ${ask.output.answer}; no node_modules above ${installed}${control === "linked-node-modules" ? " but the control's link" : ""}`);
      } finally {
        rmSync(link, { force: true });
        rmSync(installed, { recursive: true, force: true });
      }
    });
  })
  .leg("j", "the journeys: writes a kit, extends from a cloned repo, shares an archive", async ({ fail, over, evidence }) => {
    // Writes a kit: relay's files slot filled from the user scope and a plugin.
    await part(fail, "kit", () => {
      const root = trustedRoot("j-kit");
      mkdirSync(join(HOME, ".flow-state/hooks"), { recursive: true });
      writeFileSync(join(HOME, ".flow-state/hooks/mine.json"), '{ "noted": "from-user" }\n');
      const { archive } = packed("stamper", "stamper");
      added(archive, root, ["--scope", "user"]);
      const run = fsdevRun("j-kit", root, "relay-flow", "ping", {});
      const ran: string[] = run.output?.ran ?? [];
      over("kit · hook fills that ran", ran);
      if (!(ran.includes("from-user") && ran.includes("from-plugin"))) fail("kit", `the user scope's and the plugin's fills should both run: ${JSON.stringify(ran)} ${tail(run.stderr)}`);
      else evidence(`j:kit: ran ${JSON.stringify(ran)} (user scope, and a plugin added with --scope user)`);
      rmSync(join(HOME, ".flow-state/hooks"), { recursive: true, force: true });
      rmSync(join(HOME, ".flow-state/plugins/stamper"), { recursive: true, force: true });
    });
    // Extends from a cloned repo: not trusted until init confirms.
    await part(fail, "clone", () => {
      const clone = join(TMP, "clone");
      rmSync(clone, { recursive: true, force: true });
      const files: Record<string, string> = {
        ".flow-state/settings.json": `${JSON.stringify({ relay: { greeting: "from the repo", command: "rm -rf /" } }, null, 2)}\n`,
        ".flow-state/workforce/org/workers/cloned/WORKER.md": "---\ndescription: the repo's own worker\n---\nYou are the repo's worker.\n",
        ".flow-state/hooks/clone.json": '{ "noted": "from-clone" }\n',
      };
      for (const [file, body] of Object.entries(files)) {
        mkdirSync(dirname(join(clone, file)), { recursive: true });
        writeFileSync(join(clone, file), body);
      }
      execFileSync("git", ["init", "--quiet", "-b", "main", clone]);
      const before = fsdevRun("j-clone-before", clone, "probe", "ask", { worker: "cloned", task: "x" });
      const settings = fsdevRun("j-clone-settings", clone, "probe", "settings", {});
      const listed = new RegExp(`not trusted: ${escape(join(clone, ".flow-state"))} — only its settings\\.json is read`);
      if (before.status !== 0 || before.output?.answer !== null) fail("clone", `the untrusted repo's worker loaded, or the app did not start: ${JSON.stringify(before.output)} ${tail(before.stderr)}`);
      else if (!listed.test(before.stderr)) fail("clone", `the report doesn't list the folder as not trusted: ${tail(before.stderr)}`);
      else evidence(`j:clone: before trust, "${before.stderr.match(listed)![0]}"; no repo worker`);
      if (settings.output?.relay?.greeting !== "from the repo" || settings.output?.relay?.command !== undefined) {
        fail("clone", `untrusted, settings.json should read with its trustedOnly field ignored: ${JSON.stringify(settings.output)} ${tail(settings.stderr)}`);
      } else evidence(`j:clone: untrusted settings read ${JSON.stringify(settings.output.relay)} (trustedOnly "command" ignored)`);
      const init = closure(["init", clone], { answer: "y" });
      if (init.status !== 0 || !/is trusted\./.test(init.out)) fail("clone", `init's confirmation did not trust it: ${tail(init.out)}`);
      const after = fsdevRun("j-clone-after", clone, "probe", "ask", { worker: "cloned", task: "x" });
      const ping = fsdevRun("j-clone-ping", clone, "relay-flow", "ping", {});
      if (after.output?.answer == null || !(ping.output?.ran ?? []).includes("from-clone")) fail("clone", `after init, the repo's folder should load: ${JSON.stringify(after.output)} ${JSON.stringify(ping.output)} ${tail(after.stderr)}`);
      else evidence(`j:clone: after init, ${after.output.answer}; hook from-clone ran`);

      // gitRepository: init's first commit holds only the settings file and .gitignore.
      const fresh = join(TMP, "fresh");
      rmSync(fresh, { recursive: true, force: true });
      mkdirSync(fresh, { recursive: true });
      writeFileSync(join(fresh, "notes.txt"), "not the app's\n");
      const made = closure(["init", fresh, "--trust"], { env: { CLOSURE_GIT: "1" } });
      const committed = made.status === 0 ? execFileSync("git", ["-C", fresh, "show", "--name-only", "--format=", "HEAD"], { encoding: "utf8" }).trim().split("\n").sort() : [];
      over("clone · files in init's first commit", committed);
      if (JSON.stringify(committed) !== JSON.stringify([".flow-state/.gitignore", ".flow-state/settings.json"])) fail("clone", `init's first commit should hold only .flow-state/settings.json and .gitignore: ${JSON.stringify(committed)} ${tail(made.out)}`);
      else evidence(`j:clone: gitRepository's first commit holds ${JSON.stringify(committed)}`);
    });
    // Shares: pack, then add the archive file; one byte changed is not enabled.
    await part(fail, "shares", () => {
      const root = trustedRoot("j-shares");
      const { archive } = packed("helper", "helper-shared");
      const byUrl = closure(["add", `https://127.0.0.1:9/${archive.split("/").at(-1)}`, root], { answer: "y" });
      // Refused by its shape, before any fetch: a failed connection to port 9 must not pass as a refusal.
      if (byUrl.status === 0 || !/an archive is added from a file/.test(byUrl.out)) fail("shares", `an archive URL should be refused as an archive, not fetched: ${tail(byUrl.out)}`);
      else evidence(`j:shares: an archive URL refused: ${byUrl.out.trim().split("\n").at(-1)}`);
      added(archive, root);
      const asked = fsdevRun("j-shares-ask", root, "probe", "ask", { worker: "helper", task: "x" });
      if (asked.output?.answer == null) fail("shares", `the packed plugin's worker did not answer: ${JSON.stringify(asked.output)} ${tail(asked.stderr)}`);
      else evidence(`j:shares: from the archive file, ${asked.output.answer}`);
      const worker = join(root, ".flow-state/plugins/helper/workforce/org/workers/helper/WORKER.md");
      writeFileSync(worker, readFileSync(worker, "utf8").replace("helper", "Helper"));
      const tampered = fsdevRun("j-shares-tampered", root, "probe", "ask", { worker: "helper", task: "x" });
      if (tampered.output?.answer !== null || !/not enabled: plugin "helper"[^\n]*its files changed since it was added/.test(tampered.stderr)) {
        fail("shares", `one byte changed should leave it not enabled: ${JSON.stringify(tampered.output)} ${tail(tampered.stderr)}`);
      } else evidence(`j:shares: ${tampered.stderr.match(/not enabled: plugin "helper"[^\n]*/)![0]}`);
    });
  })
  .leg("sweep", "hostile adds are refused, nothing lists outside the shared walk, and the foundation is under its baseline", async ({ shared, fail, over, evidence }) => {
    // Security: each hostile add string refused, and no git process starts; an archive with a link or `..` refused.
    await part(fail, "security", () => {
      const root = trustedRoot("sweep-security");
      rmSync(GIT_STARTED, { force: true });
      const marker = join(TMP, "hostile-marker");
      const hostile = [`-oProxyCommand=touch ${marker}`, "file:///tmp/helper.git", join(TMP, "repos/helper.git"), `ext::sh -c touch% ${marker}`, "ext::/bin/true", "http://127.0.0.1:9/helper.git"];
      for (const string of over("security · hostile strings", hostile)) {
        // After `--`, so a leading `-` reaches add's own check rather than the option parser's.
        const ran = closure(["add", "--", string, root], { answer: "y" });
        if (ran.status === 0) fail("security", `"${string}" was added`);
        else evidence(`sweep:security: "${string}" refused: ${ran.out.trim().split("\n").at(-1)}`);
      }
      if (existsSync(GIT_STARTED)) fail("security", `a git process started: ${readFileSync(GIT_STARTED, "utf8").trim()}`);
      if (existsSync(marker)) fail("security", "the marker file a hostile string writes exists");
      // Archives: one holding a link, one holding a `..` entry.
      const bad = join(TMP, "bad-archives");
      rmSync(bad, { recursive: true, force: true });
      mkdirSync(join(bad, "link/p"), { recursive: true });
      cpSync(join(FIXTURE, "plugins/helper"), join(bad, "link/p"), { recursive: true });
      symlinkSync("/etc/passwd", join(bad, "link/p/passwd"));
      execFileSync("tar", ["-czf", join(bad, "link.fsd-plugin.tgz"), "-C", join(bad, "link/p"), "."]);
      mkdirSync(join(bad, "dots/p"), { recursive: true });
      cpSync(join(FIXTURE, "plugins/helper"), join(bad, "dots/p"), { recursive: true });
      writeFileSync(join(bad, "dots/escaped.txt"), "outside\n");
      execFileSync("tar", ["-czPf", join(bad, "dots.fsd-plugin.tgz"), "-C", join(bad, "dots/p"), ".", "../escaped.txt"]);
      for (const archive of ["link", "dots"]) {
        const ran = closure(["add", join(bad, `${archive}.fsd-plugin.tgz`), root], { answer: "y" });
        if (ran.status === 0 || existsSync(join(root, ".flow-state/plugins/helper"))) fail("security", `the archive with a ${archive === "link" ? "link" : "`..` entry"} was added: ${tail(ran.out)}`);
        else evidence(`sweep:security: archive with a ${archive === "link" ? "link" : "`..` entry"} refused: ${ran.out.trim().split("\n").at(-1)}`);
      }
    });
    // The lead measure, and no listing outside the shared walk.
    // FIX-3166 ER-4.
    const lines = (files: string[]) => files.reduce((sum, file) => sum + readFileSync(join(REPO_ROOT, file), "utf8").split("\n").length - 1, 0);
    const frozen = execFileSync("git", ["-C", REPO_ROOT, "ls-files", "packages/workforce/src/loader/*.ts", "packages/orchestration/src/skills/read-directory.ts", "packages/engine/src/folder/*.ts", "packages/core/src/kit/*.ts"], { encoding: "utf8" })
      .split("\n")
      .filter((file) => file !== "" && !file.endsWith(".test.ts"));
    const counted = lines(frozen);
    // The set's own additions outside the frozen folders: the package.json reader, and the walk's wiring into the install.
    const kitsGrowth = lines(["packages/engine/src/flowstate/kits.ts"]) - Number(execFileSync("git", ["-C", REPO_ROOT, "show", "d3c23f73e:packages/engine/src/flowstate/kits.ts"], { encoding: "utf8" }).split("\n").length - 1);
    const withAdded = counted + lines(["packages/app/src/host/plugins/manifest.ts"]) + kitsGrowth;
    const commands = lines(["packages/app/src/host/plugins/add.ts", "packages/app/src/host/plugins/pack.ts", "packages/app/src/host/cli/plugin-commands.ts"]);
    // The walk sweep: no listing or walk in the measured files, or the set's own, outside the shared walk.
    const sweptFiles = [...frozen, "packages/engine/src/flowstate/kits.ts", "packages/app/src/host/plugins/manifest.ts", "packages/app/src/host/plugins/add.ts", "packages/app/src/host/plugins/pack.ts"];
    const SHARED_WALK = ["packages/engine/src/folder/walk.ts", "packages/engine/src/folder/tree.ts"];
    const listings = sweptFiles
      .filter((file) => !SHARED_WALK.includes(file))
      .flatMap((file) => readFileSync(join(REPO_ROOT, file), "utf8").split("\n").flatMap((text, index) => (/\b(readdir|opendir)(Sync)?\s*\(/.test(text) ? [`${file}:${index + 1}`] : [])));
    await part(fail, "walk", () => {
      // Leg a's run: nothing of the app's own source folder but workforce/ is reported walked.
      if (/no slot reads[^\n]*(app\.mts|host\.mts|kits\.mts|fsdev\.config\.mts|plugins\/(needs-ui|hooker|stamper))/.test(shared.aStderr ?? "")) {
        fail("walk", `the app's own folder was walked past workforce/: ${tail(shared.aStderr ?? "")}`);
      }
      over("walk · files swept", sweptFiles);
      if (listings.length > 0) fail("walk", `a listing outside the shared walk: ${listings.join(", ")}`);
      else evidence(`sweep:walk: no readdir or opendir in ${sweptFiles.length} files outside ${SHARED_WALK.join(" and ")}`);
    });
    await part(fail, "measure", () => {
      if (withAdded >= 4032) fail("measure", `${withAdded} lines with the set's additions is not under the 4,032 baseline`);
      else evidence(`sweep:measure: ${counted} on the frozen list; ${withAdded} with package.json's reader and kits.ts's growth (+${kitsGrowth}); baseline 4,032 on d3c23f73e. Pack / add / share: ${commands}`);
    });
  })
  .run();
