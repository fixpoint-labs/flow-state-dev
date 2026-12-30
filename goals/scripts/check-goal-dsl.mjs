#!/usr/bin/env node
/**
 * Guard: every goal runner is written on the goal DSL.
 *
 * A goal's `run.mts` builds its legs, controls and verdict with `goal(...)`
 * from `goals/lib/goal.mts`. Goals written before the DSL are listed in
 * `legacy-runners.txt`, and that list only shrinks:
 *
 *   - a runner that does not import `goal` from `lib/goal.mts` and is not
 *     listed is refused, so a new goal starts on the DSL;
 *   - a listed runner that now uses the DSL, or no longer exists, is refused
 *     until its line comes out, so the list stays true;
 *   - with `--base <ref>`, a line the list did not have at `<ref>` is refused,
 *     so a goal cannot be moved off the DSL by listing it.
 *
 * "Uses the DSL" is read from the import: `import { goal } from "…/lib/goal.mts"`,
 * on one line or several. A type-only import does not count.
 *
 * Plain Node with no dependencies, so the CI process-guards job runs it
 * without an install.
 *
 * Run: node goals/scripts/check-goal-dsl.mjs [--base <ref>] [--control]
 *   --base     refuse list entries that `<ref>`'s list did not have
 *   --control  plant runners that must be refused, and one that must not be,
 *              into the tree (in memory); exits 1 if any is misread
 * Exits 1 on any refusal.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const GOALS_ROOT = fileURLToPath(new URL("..", import.meta.url));
const LIST = fileURLToPath(new URL("legacy-runners.txt", import.meta.url));

/** `import { …goal… } from "<dots>/lib/goal.mts"`, across lines. */
const DSL_IMPORT = /import\s*\{([^}]*)\}\s*from\s*["'](?:\.\.?\/)+lib\/goal\.mts["']/g;

/** Whether `text` imports `goal` from the DSL module. */
export function usesDsl(text) {
  for (const match of text.matchAll(DSL_IMPORT)) {
    if (match[1].split(",").some((name) => name.trim().split(/\s+as\s+/)[0] === "goal")) return true;
  }
  return false;
}

/** The paths in a list file's text: one per line, `#` comments and blank lines skipped. */
export function parseList(text) {
  return text
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter((line) => line !== "");
}

/** Every `run.mts` under `root`, relative to it, skipping installed packages. */
export function readRunners(root) {
  const runners = new Map();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "run.mts") runners.set(relative(root, full), readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return runners;
}

/**
 * The refusals for a tree of runners against the legacy list.
 * @param {Map<string, string>} runners path → text
 * @param {string[]} listed the legacy list
 * @param {string[] | undefined} baseListed the list at `--base`, when given
 */
export function check(runners, listed, baseListed) {
  const refusals = [];
  const legacy = new Set(listed);
  for (const [path, text] of runners) {
    if (!usesDsl(text) && !legacy.has(path)) {
      refusals.push(`${path}: not on the goal DSL. Write it with goal(...) from goals/lib/goal.mts (see goals/_template/run.mts).`);
    }
  }
  for (const path of legacy) {
    const text = runners.get(path);
    if (text === undefined) refusals.push(`${path}: listed in legacy-runners.txt but no such runner. Remove the line.`);
    else if (usesDsl(text)) refusals.push(`${path}: on the goal DSL now. Remove its line from legacy-runners.txt.`);
  }
  if (baseListed !== undefined) {
    const before = new Set(baseListed);
    for (const path of legacy) {
      if (!before.has(path)) refusals.push(`${path}: added to legacy-runners.txt. The list only shrinks; write the goal on the DSL.`);
    }
  }
  return refusals;
}

const DSL_TEXT = 'import { goal } from "../../lib/goal.mts";\nawait goal("x", { model: "m" }).it("y", () => {}).run();\n';
const OLD_TEXT = 'import { verdict } from "../../lib/index.mts";\nverdict([]);\n';

/**
 * Cases planted into a tree. Each says what it changes and whether the check
 * must refuse it.
 */
export const PLANTS = [
  { what: "a new runner off the DSL", refuse: true, add: { "zz-planted/old/run.mts": OLD_TEXT } },
  { what: "a new runner on the DSL", refuse: false, add: { "zz-planted/new/run.mts": DSL_TEXT } },
  {
    what: "a new runner one folder deep on the DSL",
    refuse: false,
    add: { "zz-shallow/run.mts": DSL_TEXT.replace("../../lib/", "../lib/") },
  },
  {
    what: "a new runner importing goal over several lines",
    refuse: false,
    add: { "zz-planted/multi/run.mts": 'import {\n  goal,\n  type LegContext,\n} from "../../lib/goal.mts";\n' },
  },
  {
    what: "a runner importing only a type from the DSL",
    refuse: true,
    add: { "zz-planted/type-only/run.mts": 'import { type LegContext } from "../../lib/goal.mts";\n' },
  },
  { what: "a listed runner now on the DSL", refuse: true, add: { "zz-planted/moved/run.mts": DSL_TEXT }, list: ["zz-planted/moved/run.mts"] },
  { what: "a listed runner that is gone", refuse: true, list: ["zz-planted/gone/run.mts"] },
  {
    what: "a line the base list did not have",
    refuse: true,
    add: { "zz-planted/listed/run.mts": OLD_TEXT },
    list: ["zz-planted/listed/run.mts"],
    base: true,
  },
];

/**
 * Plant each of {@link PLANTS} into the tree on its own and report whether the
 * check read it as it must. The tree as given must pass first, or a refusal
 * could come from it rather than the plant.
 */
export function control(runners, listed) {
  const clean = check(runners, listed, listed).length === 0;
  const results = PLANTS.map((plant) => {
    const tree = new Map(runners);
    for (const [path, text] of Object.entries(plant.add ?? {})) tree.set(path, text);
    const list = [...listed, ...(plant.list ?? [])];
    const base = plant.base ? listed : list;
    const refused = check(tree, list, base).length > 0;
    return { what: `${plant.what} (${plant.refuse ? "must refuse" : "must leave alone"})`, right: refused === plant.refuse };
  });
  return { results, ok: clean && results.every((r) => r.right), clean };
}

/**
 * The legacy list as it was at `ref`, or `undefined` when `ref` is a commit
 * without one: the change that adds the list is the one that seeds it.
 *
 * `git cat-file` takes a single object name, so nothing in the working tree
 * can be read as a path in its place. A `git show <ref>:<path>` that failed on
 * an ambiguous argument was once taken for "no list" and skipped the check.
 * Any git failure throws; only a real commit lacking the file reads as `undefined`.
 */
function listAt(ref) {
  // From the repository root, so a path means the same from any working directory.
  const git = (...args) =>
    execFileSync("git", args, { cwd: join(GOALS_ROOT, ".."), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const commit = git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
  const path = relative(join(GOALS_ROOT, ".."), LIST);
  // ls-tree prints nothing for a path the commit lacks, and throws on any real failure.
  if (git("ls-tree", "--name-only", commit, "--", path).trim() === "") return undefined;
  // A listed runner whose folder was renamed since is the same runner, not a new one: read it at its new path.
  const goals = relative(join(GOALS_ROOT, ".."), GOALS_ROOT);
  const moved = new Map(
    git("-c", "diff.renameLimit=0", "diff", "-M", "--diff-filter=R", "--name-status", commit, "--", goals)
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t").slice(1).map((file) => relative(goals, file)))
  );
  return parseList(git("cat-file", "blob", `${commit}:${path}`)).map((listed) => moved.get(listed) ?? listed);
}

function main() {
  const runners = readRunners(GOALS_ROOT);
  const listed = parseList(readFileSync(LIST, "utf8"));

  if (process.argv.includes("--control")) {
    const { results, ok, clean } = control(runners, listed);
    if (!clean) console.log("the tree itself fails the check; fix that before reading the plants");
    for (const r of results) console.log(`${r.right ? "ok  " : "BAD "} ${r.what}`);
    process.exit(ok ? 0 : 1);
  }

  const at = process.argv.indexOf("--base");
  let baseListed;
  if (at !== -1) {
    const ref = process.argv[at + 1];
    if (ref === undefined || ref.startsWith("--")) {
      console.log("usage: node goals/scripts/check-goal-dsl.mjs [--base <ref>] [--control]");
      process.exit(2);
    }
    baseListed = listAt(ref);
  }

  const refusals = check(runners, listed, baseListed);
  for (const line of refusals) console.log(line);
  console.log(`${runners.size} goal runners, ${listed.length} still off the DSL, ${refusals.length} refused`);
  process.exit(refusals.length === 0 ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
