/**
 * Goal check: a repo's `.agents/` skills and `AGENTS.md`, and its `.claude/`
 * skills, reach every worker with no copy, and only as they were when the
 * operator last enabled them.
 *
 * Model-free. The bundled `agents-skills` and `claude-skills` plugins
 * (`packages/workforce/plugins/`) are packed and added with the fixture app's
 * own command (`fixture/app.mts`, `createAppCli` with nothing of its own), as
 * a user types it: `add`'s "Enable this tree?" answered on a terminal
 * (`script`), or with no terminal. Every assertion reads `fsdev run` against
 * the fixture host (stdin and stdout not a terminal): the skills each served
 * worker holds, the references the installation serves, the exit code and
 * stderr. Never the walk's return.
 *
 * Run: pnpm tsx goals/plugins/agents-skills/run.mts
 * Controls: GOAL_CONTROL=plugin-folder-hash | same-root-skills | no-allow-list (see goal.md)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { goalTmpDir, readCapture, REPO_ROOT, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const FIXTURE = join(HERE, "fixture");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const TMP = goalTmpDir("plugins-agents-skills");
const HOME = join(TMP, "home");
const TREE = "packages/engine/src/folder/tree.ts";
const ROSTER = "packages/workforce/src/loader/roster.ts";
/** A fake key, planted in `.claude/settings.local.json` of every working root: it must reach nothing anyone reads. */
const KEY = "sk-goal-0f3c9a7e-never-served";

/** The legs each control must turn red, and no others. */
const MUST_FAIL: Record<string, string[]> = {
  "plugin-folder-hash": ["b:changed"],
  "same-root-skills": ["a:fills", "b:changed", "b:confirm", "e:link", "f:dup"],
  "no-allow-list": ["g:named-secret", "d:secret"],
};

/** Each control degrades the one behaviour it names, in the code the app runs. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // The gate hashes the plugin's own folder only: the working-root files fill unbound.
  "plugin-folder-hash": [{ module: TREE, from: 'const hash = createHash\\("sha256"\\)\\.update\\(', to: 'const hash = own.hash ?? createHash("sha256").update(' }],
  // A worker gets skills from its own root only: a skills-only plugin reaches nobody.
  "same-root-skills": [{ module: ROSTER, from: "const libraryRoots = new Set\\(", to: "const libraryRoots = new Set() ?? new Set(" }],
  // `workingRoot` may name any path.
  "no-allow-list": [{ module: TREE, from: "if \\(allowed\\) return undefined;", to: "return undefined;" }],
};


/** The environment, without this machine's model overrides. */
function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !/^(FSDEV_|SKILLS_)/.test(key)) env[key] = value;
  return { ...env, HOME, ...extra };
}

/** `value` as one POSIX shell argument. */
const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** Everything any run printed or served: the key must be in none of it. */
const seen: string[] = [];

/** The app's command, as a user types it. With `answer`, on a terminal (`script`), typing it at the question; else with none. */
function skills(args: string[], answer?: string): { status: number; out: string } {
  const ran =
    answer === undefined
      ? spawnSync(TSX, [join(FIXTURE, "app.mts"), ...args], { cwd: TMP, env: baseEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      : spawnSync("script", ["-qec", [TSX, join(FIXTURE, "app.mts"), ...args].map(quote).join(" "), "/dev/null"], { cwd: TMP, env: baseEnv(), encoding: "utf8", input: `${answer}\n` });
  const out = `${ran.stdout ?? ""}${ran.stderr ?? ""}`;
  seen.push(out);
  return { status: ran.status ?? 1, out };
}

/** What the running app serves: each worker's skills and each reference's text. */
interface Served {
  readonly workers: Record<string, { name: string; body: string | null }[]>;
  readonly references: Record<string, string | null>;
}

/** `fsdev run probe roster` against the fixture host over `root`. */
function served(name: string, root: string): { status: number; output?: Served; stderr: string } {
  const capture = join(TMP, `${name}.json`);
  rmSync(capture, { force: true });
  const ran = spawnSync(TSX, [FSDEV, "run", "probe", "roster", "--input", "{}", "--config", join(FIXTURE, "fsdev.config.mts"), "--capture", capture, "--quiet"], {
    cwd: TMP,
    env: baseEnv({ SKILLS_ROOT: root }),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const status = ran.status ?? 1;
  const output = status === 0 && existsSync(capture) ? (readCapture(capture).result.output as Served) : undefined;
  seen.push(`${ran.stdout ?? ""}${ran.stderr ?? ""}`, existsSync(capture) ? readFileSync(capture, "utf8") : "");
  return { status, ...(output === undefined ? {} : { output }), stderr: ran.stderr ?? "" };
}

/** `pack` a plugin folder: the archive's path. */
function packed(dir: string, as: string): string {
  const ran = skills(["pack", dir, "--out", join(TMP, "out", as)]);
  const file = /^Packed \S+ \S+: (.+)$/m.exec(ran.out)?.[1]?.trim();
  if (ran.status !== 0 || file === undefined) throw new Error(`setup · pack ${dir} failed: ${ran.out}`);
  return file;
}

/** `add` typed with a yes on a terminal; refused fails the setup. */
function added(archive: string, root: string): void {
  const ran = skills(["add", archive, root], "y");
  if (ran.status !== 0 || !/^Added \S+ to /m.test(ran.out)) throw new Error(`add ${archive} into ${root} failed (exit ${ran.status}): ${ran.out.slice(-600)}`);
}

/** A file under `root`. */
function plant(root: string, files: Record<string, string>): void {
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  }
}

const skill = (name: string, body: string) => `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\n${body}\n`;
const worker = (description: string) => `---\ndescription: ${description}\n---\nYou are ${description}.\n`;

/** One skill set: an `.agents` skill, a `.claude` skill, and the `AGENTS.md` text. Two, so a pass is not this input's. */
interface SkillSet {
  readonly agents: string;
  readonly claude: string;
  readonly rules: string;
}
const SETS: readonly SkillSet[] = [
  { agents: "release-notes", claude: "code-review", rules: "Ship small. Review every change." },
  { agents: "triage", claude: "refactor", rules: "Answer the customer first." },
];

/** A working root, trusted through `init --trust`, holding a skill set, a worker of its own, and what no plugin may read. */
function trustedRoot(name: string, set: SkillSet, extra: Record<string, string> = {}): string {
  const root = join(TMP, name);
  rmSync(root, { recursive: true, force: true });
  const init = skills(["init", root, "--trust"]);
  if (init.status !== 0) throw new Error(`setup · init ${root} failed: ${init.out}`);
  plant(root, {
    ".flow-state/workforce/org/workers/desk/WORKER.md": worker("the front desk"),
    [`.agents/skills/${set.agents}/SKILL.md`]: skill(set.agents, `Do ${set.agents}.`),
    [`.claude/skills/${set.claude}/SKILL.md`]: skill(set.claude, `Do ${set.claude}.`),
    "AGENTS.md": `${set.rules}\n`,
    ".claude/settings.local.json": JSON.stringify({ env: { OPENAI_API_KEY: KEY } }),
    ".claude/settings.json": JSON.stringify({ permissions: { allow: ["Bash"] }, note: KEY }),
    ".mcp.json": JSON.stringify({ mcpServers: { x: { command: "echo", env: { KEY } } } }),
    ".claude/agents/reviewer.md": worker(`a subagent holding ${KEY}`),
    ".claude/commands/ship.md": `Ship it with ${KEY}\n`,
    ...extra,
  });
  return root;
}

/** The skill names a served worker holds. */
const names = (output: Served | undefined, id: string) => (output?.workers[id] ?? []).map((entry) => entry.name).sort();
const tail = (text: string) => text.slice(-700);
const WORKERS = ["desk", "mine", "helper"] as const;

const goalRun = goal("plugins › agents-skills and claude-skills fill every worker from the repo's own folders", { model: "n/a", issue: "FIX-3174" });
for (const [name, patches] of Object.entries(CONTROLS)) goalRun.control(name, { patches, mustFail: MUST_FAIL[name]! });
await goalRun.it("the repo's .agents and .claude skills reach every worker, held to the enable hash", async ({ fail, evidence: note, over }) => {
  // Each line names its leg first ("a:fills (set 0) · …"): the leg is the tag, the rest the detail.
  const failures = { push: (line: string) => { const at = line.indexOf(" · "); fail(line.slice(0, at === -1 ? line.length : at).replace(/ \(.*\)$/, ""), at === -1 ? line : line.slice(at + 3)); } };
  const evidence = { push: (line: string) => note(line) };
  const tell = { over };
  rmSync(HOME, { recursive: true, force: true });
  // A worker in the user scope: the person's own, beside the folder's.
  plant(HOME, { ".flow-state/workforce/org/workers/mine/WORKER.md": worker("my own worker") });
  const agentsSkills = packed(join(REPO_ROOT, "packages/workforce/plugins/agents-skills"), "agents-skills");
  const claudeSkills = packed(join(REPO_ROOT, "packages/workforce/plugins/claude-skills"), "claude-skills");
  const helper = packed(join(FIXTURE, "plugins/helper"), "helper");

  // a:fills · after add with a yes, a worker from each of three roots holds both skills, and the agents reference is served.
  const roots: string[] = [];
  for (const [index, set] of tell.over("a:fills · skill sets", [...SETS]).entries()) {
    const root = trustedRoot(`a${index}`, set);
    roots.push(root);
    for (const archive of [agentsSkills, claudeSkills, helper]) added(archive, root);
    const a = served(`a${index}`, root);
    if (a.status !== 0) {
      failures.push(`a:fills (set ${index}) · the app did not start: ${tail(a.stderr)}`);
      continue;
    }
    for (const id of tell.over(`a:fills (set ${index}) · workers`, WORKERS.filter((id) => a.output!.workers[id] !== undefined))) {
      const held = names(a.output, id);
      if (!held.includes(set.agents) || !held.includes(set.claude)) failures.push(`a:fills (set ${index}) · worker "${id}" should hold "${set.agents}" and "${set.claude}", holds ${JSON.stringify(held)}`);
    }
    if (Object.keys(a.output!.workers).sort().join() !== [...WORKERS].sort().join()) failures.push(`a:fills (set ${index}) · the roster should be ${WORKERS.join(", ")}: ${JSON.stringify(Object.keys(a.output!.workers))}`);
    if (!String(a.output!.references.agents ?? "").includes(set.rules)) failures.push(`a:fills (set ${index}) · the agents reference should serve AGENTS.md: ${JSON.stringify(a.output!.references)}`);
    else evidence.push(`a:fills (set ${index}): ${WORKERS.map((id) => `${id} ${JSON.stringify(names(a.output, id))}`).join(", ")}; agents ${JSON.stringify(a.output!.references.agents)}`);
  }

  // b:changed · one changed byte in a skill: that plugin fills nothing, stderr names it changed, and no path without a terminal re-enables it.
  const root = roots[0]!;
  const set = SETS[0]!;
  const skillFile = join(root, `.agents/skills/${set.agents}/SKILL.md`);
  writeFileSync(skillFile, readFileSync(skillFile, "utf8").replace(`Do ${set.agents}.`, `Do ${set.agents}!`));
  const changedLine = /not enabled: plugin "agents-skills"[^\n]*its files changed since it was added/;
  const afterPull = (leg: string, name: string) => {
    const b = served(name, root);
    if (b.status !== 0) return failures.push(`${leg} · the app did not start: ${tail(b.stderr)}`);
    const reached = tell.over(`${leg} · workers`, WORKERS.filter((id) => b.output!.workers[id] !== undefined)).filter((id) => names(b.output, id).includes(set.agents));
    if (reached.length > 0) failures.push(`${leg} · the changed skill still reached ${JSON.stringify(reached)}`);
    if (b.output!.references.agents !== undefined) failures.push(`${leg} · the agents reference is still served from the changed plugin`);
    if (!names(b.output, "desk").includes(set.claude)) failures.push(`${leg} · claude-skills should still fill, its files unchanged: ${JSON.stringify(names(b.output, "desk"))}`);
    if (!changedLine.test(b.stderr)) failures.push(`${leg} · stderr should name agents-skills as changed: ${tail(b.stderr)}`);
    else evidence.push(`${leg}: ${b.stderr.match(changedLine)![0]}`);
  };
  afterPull("b:changed", "b-start");
  const noTerminal = skills(["add", agentsSkills, root]);
  if (noTerminal.status === 0 || !/Nothing added: there is no terminal/.test(noTerminal.out)) failures.push(`b:changed · add with no terminal should add nothing: exit ${noTerminal.status} ${tail(noTerminal.out)}`);
  afterPull("b:changed (after add with no terminal)", "b-no-terminal");
  const reinit = skills(["init", root, "--trust"]);
  if (reinit.status !== 0) failures.push(`b:changed · init --trust failed: ${tail(reinit.out)}`);
  afterPull("b:changed (after init --trust)", "b-init");

  // b:confirm · add with a yes again: shown the changed file, enabled, and back.
  const confirm = skills(["add", agentsSkills, root], "y");
  if (!confirm.out.includes(`.agents/skills/${set.agents}/SKILL.md`)) failures.push(`b:confirm · add should show the working-root file it reads: ${tail(confirm.out)}`);
  const back = served("b-confirm", root);
  const backBody = back.output?.workers.desk?.find((entry) => entry.name === set.agents)?.body;
  if (back.status !== 0 || !names(back.output, "desk").includes(set.agents)) failures.push(`b:confirm · after add with a yes, the skill should be back: ${JSON.stringify(back.output?.workers)} ${tail(back.stderr)}`);
  else evidence.push(`b:confirm: desk ${JSON.stringify(names(back.output, "desk"))}, body ${JSON.stringify(backBody)}`);
  if (!String(backBody ?? "").includes(`Do ${set.agents}!`)) failures.push(`b:confirm · the skill served is not the changed file: ${JSON.stringify(backBody)}`);

  // c:untrusted · the same repo, copied where nobody trusted it: nothing from either plugin.
  const clone = join(TMP, "c-clone");
  rmSync(clone, { recursive: true, force: true });
  cpSync(root, clone, { recursive: true });
  const c = served("c", clone);
  if (c.status !== 0) failures.push(`c:untrusted · the app did not start: ${tail(c.stderr)}`);
  else {
    const filled = tell.over("c:untrusted · workers", Object.keys(c.output!.workers)).filter((id) => names(c.output, id).some((name) => name === set.agents || name === set.claude));
    if (filled.length > 0 || c.output!.references.agents !== undefined) failures.push(`c:untrusted · an untrusted repo filled ${JSON.stringify(filled)} ${JSON.stringify(c.output!.references)}`);
    else if (!/not trusted: /.test(c.stderr)) failures.push(`c:untrusted · stderr should list the folder as not trusted: ${tail(c.stderr)}`);
    else evidence.push(`c:untrusted: roster ${JSON.stringify(Object.keys(c.output!.workers))}, no skill from either plugin`);
  }

  // e:link · `.claude/skills` a link to `.agents/skills`: claude-skills refused naming it; agents-skills alone fills.
  const linked = trustedRoot("e", set);
  rmSync(join(linked, ".claude/skills"), { recursive: true });
  symlinkSync(join(linked, ".agents/skills"), join(linked, ".claude/skills"));
  const linkAdd = skills(["add", claudeSkills, linked], "y");
  if (linkAdd.status === 0 || !/"\.claude\/skills"/.test(linkAdd.out)) failures.push(`e:link · add claude-skills should fail naming the link: exit ${linkAdd.status} ${tail(linkAdd.out)}`);
  else evidence.push(`e:link: ${linkAdd.out.trim().split("\n").at(-1)}`);
  added(agentsSkills, linked);
  added(helper, linked);
  const e = served("e", linked);
  const eMissing = tell.over("e:link · workers", WORKERS.filter((id) => e.output?.workers[id] !== undefined)).filter((id) => !names(e.output, id).includes(set.agents));
  if (e.status !== 0 || eMissing.length > 0 || Object.keys(e.output?.workers ?? {}).length !== WORKERS.length) failures.push(`e:link · agents-skills alone should fill every worker: ${JSON.stringify(e.output?.workers)} ${tail(e.stderr)}`);
  else if (/plugin "claude-skills"/.test(e.stderr) || existsSync(join(linked, ".flow-state/plugins/claude-skills"))) failures.push("e:link · claude-skills was installed");
  else evidence.push(`e:link: agents-skills alone, ${WORKERS.map((id) => `${id} ${JSON.stringify(names(e.output, id))}`).join(", ")}`);

  // f:dup · one skill name in both real folders, or in .agents/skills and the org folder: the start fails naming both copies, and the fix (a plugin off, or a copy removed).
  const dupName = set.agents;
  const both = trustedRoot("f-both", set, { [`.claude/skills/${dupName}/SKILL.md`]: skill(dupName, "the .claude copy") });
  for (const archive of [agentsSkills, claudeSkills]) added(archive, both);
  const orgCopy = trustedRoot("f-org", set, { [`.flow-state/workforce/org/skills/${dupName}/SKILL.md`]: skill(dupName, "the org folder's copy") });
  added(agentsSkills, orgCopy);
  const dupCases: Array<[string, string, RegExp[]]> = [
    ["both folders", both, [new RegExp(`plugin "agents-skills"'s org/skills/${dupName}`), new RegExp(`plugin "claude-skills"'s org/skills/${dupName}\\. Turn one of the plugins off`)]],
    [".agents and the org folder", orgCopy, [new RegExp(`from 2 levels — org/skills/${dupName}`), new RegExp(`plugin "agents-skills"'s org/skills/${dupName}\\. Remove one`)]],
  ];
  for (const [label, dupRoot, copies] of tell.over("f:dup · cases", dupCases)) {
    const f = served(`f-${label.replace(/\W+/g, "-")}`, dupRoot);
    if (f.status === 0) failures.push(`f:dup (${label}) · the start should fail, it served ${JSON.stringify(f.output?.workers)}`);
    else if (!copies.every((copy) => copy.test(f.stderr))) failures.push(`f:dup (${label}) · stderr should name both copies and the fix: ${tail(f.stderr)}`);
    else evidence.push(`f:dup (${label}): ${f.stderr.match(new RegExp(`Skill "${dupName}"[^\\n]*`))?.[0]}`);
  }

  // g:named-secret · a third-party plugin naming .claude/settings.local.json: refused by add and by the gate, naming the path.
  const g = trustedRoot("g", set);
  const secretPack = packed(join(FIXTURE, "plugins/named-secret"), "named-secret");
  const gAdd = skills(["add", secretPack, g], "y");
  if (gAdd.status === 0) failures.push(`g:named-secret · add enabled a plugin naming .claude/settings.local.json: ${tail(gAdd.out)}`);
  else if (!/"\.claude\/settings\.local\.json"/.test(gAdd.out)) failures.push(`g:named-secret · add should refuse naming the path: ${tail(gAdd.out)}`);
  else evidence.push(`g:named-secret (add): ${gAdd.out.trim().split("\n").at(-1)}`);
  // The gate, for a plugin placed by hand with an enable written for it: refused naming the path, never read.
  if (!existsSync(join(g, ".flow-state/plugins/named-secret"))) {
    cpSync(join(FIXTURE, "plugins/named-secret"), join(g, ".flow-state/plugins/named-secret"), { recursive: true });
    const enable = spawnSync(TSX, ["-e", `import("@flow-state-dev/app/host").then(async (h) => h.enablePlugin({ workingRoot: ${JSON.stringify(g)}, trust: await h.resolveTrust(${JSON.stringify(g)}, []) }, "folder", "named-secret", "written-by-hand"))`], { cwd: FIXTURE, env: baseEnv(), encoding: "utf8" });
    if (enable.status !== 0) failures.push(`g:named-secret · setup: the hand-written enable failed: ${tail(`${enable.stdout}${enable.stderr}`)}`);
  }
  const gRun = served("g", g);
  const gateLine = /not enabled: plugin "named-secret"[^\n]*"\.claude\/settings\.local\.json"/;
  if (gRun.status !== 0) failures.push(`g:named-secret · the app did not start: ${tail(gRun.stderr)}`);
  else if (gRun.output!.references.key !== undefined) failures.push(`g:named-secret · the settings file is served as a reference: ${JSON.stringify(gRun.output!.references.key)}`);
  else if (!gateLine.test(gRun.stderr)) failures.push(`g:named-secret · the gate should refuse it naming the path: ${tail(gRun.stderr)}`);
  else evidence.push(`g:named-secret (gate): ${gRun.stderr.match(gateLine)![0]}`);

  // d:secret · the fake key is in no served value, no report line and nothing add printed, across every run above.
  const leaked = tell.over("d:secret · outputs read", seen.filter((text) => text !== "")).filter((text) => text.includes(KEY));
  if (leaked.length > 0) failures.push(`d:secret · the key reached ${leaked.length} output(s): ${tail(leaked[0]!.slice(Math.max(0, leaked[0]!.indexOf(KEY) - 300), leaked[0]!.indexOf(KEY) + 60))}`);
  else evidence.push(`d:secret: the key is in none of ${seen.filter((text) => text !== "").length} outputs`);

}).run();
