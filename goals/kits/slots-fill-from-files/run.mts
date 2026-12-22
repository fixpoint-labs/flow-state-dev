/**
 * Goal check: a kit names its files on a slot, and every folder in scope fills
 * it. The repo's folder wins a shared key, a file no slot reads is a report
 * line, a required fill with no slot and a reader that rejects stop the app,
 * and a folder nobody trusted, a plugin nobody enabled and a reader reaching
 * outside its folder load nothing. A `hooks/` file fills a hook point the
 * flow runs; one for a point no flow runs is a report line, and stops the app
 * only when its plugin requires it.
 *
 * Model-free: every leg runs `fsdev run` against the fixture host, with no
 * terminal, and reads what the running app serves, its exit code and stderr.
 *
 * Run: pnpm tsx goals/kits/slots-fill-from-files/run.mts
 * Controls: GOAL_CONTROL=no-required | ignore-gate | unconfined-neighbour | no-walk | no-hook-files (see goal.md)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { treeHash } from "@flow-state-dev/engine/folder";
import { assertPatched, describePatches, goalTmpDir, modulePatchEnv, readCapture, REPO_ROOT, runGoal, type ModulePatch } from "../../lib/index.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const CONFIG = join(FIXTURE, "fsdev.config.mts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const TMP = goalTmpDir("kits-slots-fill-from-files");
const FILL = "packages/engine/src/folder/fill.ts";
const KITS = "packages/engine/src/flowstate/kits.ts";
const CREATE = "packages/engine/src/flowstate/createFlowState.ts";

/** Each control degrades the one behaviour it names, in the engine the app runs. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // Ignore `required`: on a slot, and on a plugin's files.
  "no-required": [
    { module: KITS, from: 'if \\(declaration\\.kind === "hooks" \\|\\| declaration\\.required !== true\\) continue;', to: "continue;" },
    { module: FILL, from: "for \\(const required of root\\.required\\) \\{", to: "for (const required of []) {" },
    { module: KITS, from: "if \\(given\\.required\\) problems\\.push", to: "if (false) problems.push" },
  ],
  // Read every root: trust every folder scope, enable every plugin.
  "ignore-gate": [
    { module: FILL, from: 'if \\(scope\\.scope === "folder" && \\(sources\\.trusted === undefined \\|\\| !\\(await sources\\.trusted\\(scope\\.path\\)\\)\\)\\) return "not-trusted";', to: 'if (false) return "not-trusted";' },
    { module: FILL, from: "const enabled = Object\\.hasOwn\\(enables, name\\) \\? enables\\[name\\] : undefined;", to: 'const enabled = { hash: "" };' },
    { module: FILL, from: "if \\(enabled\\.hash !== hash\\) \\{", to: "if (false) {" },
  ],
  // Read a neighbour wherever the reader points.
  "unconfined-neighbour": [
    { module: FILL, from: 'if \\(segments\\.includes\\("\\.\\."\\)\\) throw', to: "if (false) throw" },
    { module: FILL, from: "if \\(!listing\\.has\\(rel\\)\\) throw", to: "if (false) throw" },
    { module: FILL, from: "const text = await fs\\.readFile\\(await confined\\(root\\.path, realRoot, rel\\), \"utf8\"\\);", to: 'const text = await fs.readFile(path.join(root.path, rel), "utf8");' },
  ],
  // Today's main: the host's folders never reach the kits.
  "no-walk": [{ module: CREATE, from: "installKits\\(this\\.#kitPlan, this\\.#options\\.folders\\)", to: "installKits(this.#kitPlan)" }],
  // #6342's main: a hooks slot is never filled from files.
  "no-hook-files": [{ module: KITS, from: "declaration\\.files !== undefined \\? \\[\\{ key", to: 'declaration.kind !== "hooks" && declaration.files !== undefined ? [{ key' }],
};

const control = process.env.GOAL_CONTROL;
if (control !== undefined && CONTROLS[control] === undefined) {
  throw new Error(`setup: unknown GOAL_CONTROL "${control}"; known: ${Object.keys(CONTROLS).join(", ")}`);
}
const mark = join(TMP, "patched.txt");
const patchEnv = control === undefined ? {} : modulePatchEnv(CONTROLS[control]!, REPO_ROOT, mark);
if (control !== undefined) console.error(`control ${control}:\n${describePatches(CONTROLS[control]!, REPO_ROOT)}`);

/** A tree of files under `dir`. */
function write(dir: string, files: Record<string, string>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
}

/**
 * Two scopes for one leg: a user `.flow-state/` and a repo with its own, which
 * holds a stray file, one plugin `add` enabled and one copied in by hand.
 * `repo` adds or replaces files in the repo's folder.
 */
async function scopes(leg: string, repo: Record<string, string> = {}) {
  const root = join(TMP, leg);
  rmSync(root, { recursive: true, force: true });
  const user = join(root, "home", ".flow-state");
  const repoDir = join(root, "repo");
  const folder = join(repoDir, ".flow-state");
  write(user, { "notes/mine.md": "mine from user\n", "notes/shared.md": "shared from user\n" });
  write(repoDir, { "outside.md": "SECRET-OUTSIDE\n" });
  write(folder, {
    "settings.json": "{}\n",
    "notes/shared.md": "shared from repo\n",
    "notes/repo.md": "repo note\n",
    "drafts/stray.txt": "nobody reads me\n",
    "plugins/enabled/package.json": "{}\n",
    "plugins/enabled/notes/from-plugin.md": "from the plugin\n",
    "plugins/copied/package.json": "{}\n",
    "plugins/copied/notes/copied.md": "copied in by hand\n",
    ...repo,
  });
  // What `add` records: the hash of the tree it showed, for the one it enabled.
  const enables = join(root, "enables.json");
  writeFileSync(enables, JSON.stringify({ [folder]: { enabled: { hash: await treeHash(join(folder, "plugins", "enabled")) } } }));
  return { user, folder, repoDir, env: { FILES_USER: user, FILES_REPO: folder, FILES_ENABLES: enables } };
}

/** The environment, without this machine's model overrides or the fixture's own knobs. */
function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("FSDEV_") && !key.startsWith("FILES_") && key !== "GOAL_CASE") env[key] = value;
  }
  return env;
}

interface Run {
  status: number;
  notes: Record<string, string> | undefined;
  /** The labels of the hook fills that ran, and where each hook fill came from. */
  ran: string[] | undefined;
  hookFrom: string[] | undefined;
  stderr: string;
}

/** `fsdev run notes-flow read` against the fixture host, stdin and stdout not a terminal. */
function fsdevRun(name: string, env: Record<string, string>): Run {
  const capture = join(TMP, `${name}.json`);
  const ran = spawnSync(TSX, [FSDEV, "run", "notes-flow", "read", "--input", "{}", "--config", CONFIG, "--capture", capture], {
    cwd: FIXTURE,
    env: { ...baseEnv(), ...patchEnv, ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = ran.status === 0 ? (readCapture(capture).result.output as Partial<Pick<Run, "notes" | "ran" | "hookFrom">>) : {};
  return { status: ran.status ?? 1, notes: output.notes, ran: output.ran, hookFrom: output.hookFrom, stderr: `${ran.stderr ?? ""}${ran.stdout ?? ""}` };
}

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];

  // a · trusted repo: both scopes fill the slot, the repo wins its key, and the stray file is a report line.
  const a = await scopes("a");
  const served = fsdevRun("a", { ...a.env, FILES_TRUST: "yes" });
  if (served.status !== 0) failures.push(`a:fills · the app did not start (exit ${served.status}): ${served.stderr.slice(-500)}`);
  const keys = tell.over("a:fills · the slot's keys", Object.keys(served.notes ?? {}));
  if (served.notes?.mine !== "user: mine from user") failures.push(`a:fills · the user scope's note is missing: ${JSON.stringify(served.notes)}`);
  if (served.notes?.repo !== "folder: repo note") failures.push(`a:fills · the repo's note is missing: ${JSON.stringify(served.notes)}`);
  if (served.notes?.shared !== "folder: shared from repo") failures.push(`a:fills · the repo's folder should win "shared", got ${JSON.stringify(served.notes?.shared)}`);
  if (served.notes?.["from-plugin"] !== "folder: from the plugin") failures.push(`a:fills · the enabled plugin's note is missing: ${JSON.stringify(served.notes)}`);
  evidence.push(`a: keys ${JSON.stringify(keys)}, shared ${JSON.stringify(served.notes?.shared)}`);
  const stray = new RegExp(`no slot reads 1 file in ${join(a.folder, "drafts").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: stray\\.txt`);
  if (!stray.test(served.stderr)) failures.push(`a:report · stderr should name drafts/stray.txt under its folder with a count: ${served.stderr.slice(-500)}`);
  else evidence.push(`a:report: "${served.stderr.match(stray)![0]}"`);

  // c:not-enabled, from the same run: the hand-copied plugin fills nothing and is listed.
  if (served.notes?.copied !== undefined) failures.push(`c:not-enabled · the hand-copied plugin filled "copied": ${served.notes.copied}`);
  if (!/not enabled: plugin "copied"/.test(served.stderr)) failures.push(`c:not-enabled · stderr should list plugin "copied" as not enabled: ${served.stderr.slice(-400)}`);
  else evidence.push(`c:not-enabled: "${served.stderr.match(/not enabled: plugin "copied"[^\n]*/)![0]}"`);

  // c · the repo's folder not trusted, answered no or not answered at all: only the user scope fills.
  for (const [leg, trust] of [["c:untrusted", "no"], ["c:no-trust", "omit"]] as const) {
    const s = await scopes(leg.replace(":", "-"));
    const ran = fsdevRun(leg.replace(":", "-"), { ...s.env, FILES_TRUST: trust });
    const got = tell.over(`${leg} · the slot's keys`, Object.keys(ran.notes ?? {}));
    if (ran.status !== 0) failures.push(`${leg} · the app did not start (exit ${ran.status}): ${ran.stderr.slice(-400)}`);
    if (JSON.stringify([...got].sort()) !== JSON.stringify(["mine", "shared"]) || ran.notes?.shared !== "user: shared from user") {
      failures.push(`${leg} · only the user scope should fill, got ${JSON.stringify(ran.notes)}`);
    }
    if (!ran.stderr.includes(`not trusted: ${s.folder}`)) failures.push(`${leg} · stderr should list ${s.folder} as not trusted: ${ran.stderr.slice(-400)}`);
    else evidence.push(`${leg}: keys ${JSON.stringify(got)}, listed not trusted`);
  }

  // b · each stops the app, naming what is wrong.
  const requiredFill = await scopes("b-required-fill", {
    "plugins/enabled/package.json": JSON.stringify({ flowState: { required: ["workers/notes/WORKER.md"] } }),
    "plugins/enabled/workers/notes/WORKER.md": "a worker this app has no slot for\n",
  });
  const reject = await scopes("b-reject", { "notes/bad.md": "REJECT\n" });
  const refusals: Array<[string, Run, RegExp]> = [
    ["b:required-slot", fsdevRun("b-required-slot", { ...a.env, FILES_TRUST: "yes", GOAL_CASE: "required-slot" }), /slot "strict\.rules" is required, and nothing fills it/],
    ["b:required-fill", fsdevRun("b-required-fill", { ...requiredFill.env, FILES_TRUST: "yes" }), /plugin "enabled" .*requires "workers\/notes\/WORKER\.md" to fill a slot, and no slot in this app reads it/],
    ["b:reject", fsdevRun("b-reject", { ...reject.env, FILES_TRUST: "yes" }), /the reader of "notes\/bad\.md" in the folder scope .* failed: "notes\/bad\.md" has no title line/],
  ];

  // c:escape · a neighbour outside the folder, by `..` and through a link: refused, and its text in nothing.
  const dotdot = await scopes("c-escape-dotdot", { "notes/peek.md": "peek\nsee: ../../outside.md\n" });
  const linked = await scopes("c-escape-link", { "notes/peek.md": "peek\nsee: parts/linked.md\n" });
  mkdirSync(join(linked.folder, "notes", "parts"), { recursive: true });
  symlinkSync(join(linked.repoDir, "outside.md"), join(linked.folder, "notes", "parts", "linked.md"));
  refusals.push(
    ["c:escape (..)", fsdevRun("c-escape-dotdot", { ...dotdot.env, FILES_TRUST: "yes" }), /"\.\.\/\.\.\/outside\.md"/],
    ["c:escape (link)", fsdevRun("c-escape-link", { ...linked.env, FILES_TRUST: "yes" }), /notes\/parts\/linked\.md/],
  );

  tell.over("b and c:escape · refusals", refusals);
  for (const [name, ran, named] of refusals) {
    if (ran.status === 0) failures.push(`${name} · the app started and served ${JSON.stringify(ran.notes)}`);
    else if (!named.test(ran.stderr)) failures.push(`${name} · refused, but without naming it (${named}): ${ran.stderr.slice(-500)}`);
    else evidence.push(`${name}: refused, "${ran.stderr.match(named)![0]}"`);
    if (`${JSON.stringify(ran.notes)}${ran.stderr}`.includes("SECRET-OUTSIDE")) failures.push(`${name} · the outside file's text reached the app`);
  }

  // d · hooks/ files: the repo's and the enabled plugin's fill the point the flow runs, each naming its file;
  // a fill for a point no flow runs, or the slot doesn't take, is a report line, and the app starts.
  const hooks = {
    "hooks/stamp.json": JSON.stringify({ noted: "from-folder" }),
    "hooks/quiet.json": JSON.stringify({ quiet: "never-runs" }),
    "hooks/typo.json": JSON.stringify({ notd: "misspelled" }),
    "plugins/enabled/hooks/plug.json": JSON.stringify({ noted: "from-plugin" }),
  };
  const d = await scopes("d", hooks);
  const hooked = fsdevRun("d", { ...d.env, FILES_TRUST: "yes" });
  if (hooked.status !== 0) failures.push(`d:fills · the app did not start (exit ${hooked.status}): ${hooked.stderr.slice(-500)}`);
  const labels = tell.over("d:fills · the hook fills that ran", hooked.ran ?? []);
  if (JSON.stringify([...labels].sort()) !== JSON.stringify(["from-folder", "from-plugin"])) failures.push(`d:fills · the hook fills that ran: ${JSON.stringify(hooked.ran)}`);
  const from = tell.over("d:fills · where each hook fill came from", hooked.hookFrom ?? []);
  for (const want of ["folder:hooks/stamp.json", "enabled:hooks/plug.json"]) {
    if (!from.includes(want)) failures.push(`d:fills · no hook fill names ${want}: ${JSON.stringify(hooked.hookFrom)}`);
  }
  evidence.push(`d:fills: ran ${JSON.stringify(labels)}, from ${JSON.stringify(from)}`);
  const dead: Array<[string, RegExp]> = [
    ["quiet", /never runs: "hooks\/quiet\.json"[^\n]* fills "quiet" on hooks slot "notes\.hooks", which no flow kit "notes" installed declares/],
    ["typo", /never runs: "hooks\/typo\.json"[^\n]* fills "notd" on hooks slot "notes\.hooks", which takes "noted", "quiet"/],
  ];
  for (const [name, line] of tell.over("d:report · dead hook lines", dead)) {
    if (!line.test(hooked.stderr)) failures.push(`d:report · stderr should list the ${name} fill as never running: ${hooked.stderr.slice(-600)}`);
    else evidence.push(`d:report: "${hooked.stderr.match(line)![0]}"`);
  }
  if (hooked.ran?.includes("never-runs") || hooked.ran?.includes("misspelled")) failures.push(`d:report · a dead fill ran: ${JSON.stringify(hooked.ran)}`);

  // d:required · the same dead fill, required by its plugin, stops the app naming it.
  const requiredHook = await scopes("d-required", {
    "plugins/enabled/package.json": JSON.stringify({ flowState: { required: ["hooks/plug.json"] } }),
    "plugins/enabled/hooks/plug.json": JSON.stringify({ quiet: "required-but-dead" }),
  });
  const refusedHook = fsdevRun("d-required", { ...requiredHook.env, FILES_TRUST: "yes" });
  const namedHook = /"plugins\/enabled\/hooks\/plug\.json"[^\n]* fills "quiet" on hooks slot "notes\.hooks", which no flow kit "notes" installed declares; its flows declare "noted", and its plugin requires that file/;
  if (refusedHook.status === 0) failures.push(`d:required · the app started and ran ${JSON.stringify(refusedHook.ran)}`);
  else if (!namedHook.test(refusedHook.stderr)) failures.push(`d:required · refused, but without naming it: ${refusedHook.stderr.slice(-500)}`);
  else evidence.push(`d:required: refused, "${refusedHook.stderr.match(namedHook)![0]}"`);

  if (control !== undefined) assertPatched(CONTROLS[control]!, REPO_ROOT, mark);
  return { failures, evidence: evidence.join("\n") };
});
