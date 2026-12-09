/**
 * The team an app folder runs: every enabled kit's `workforce/` tree merged into one, under
 * `.teammates/team/`, and every kit's `kit.ts` turned into an FSD kit that fills the workforce
 * kit's slots.
 *
 * The merged tree is made fresh at each start, from copies, so the workforce kit reads one folder
 * as it always does. Its code is not copied in effect: the tree's `workforce.gen.ts` imports each
 * block from the kit's own file, so a block's relative imports keep working and an error names the
 * file you edit. Two kits that bring the same file (the same worker, skill, package or block) are
 * refused, naming both.
 */
import { copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { defineKit, type KitInstance } from "@flow-state-dev/core";
import { discoverWorkforceCode, renderWorkforceCode, WorkforceCodeError } from "@flow-state-dev/workforce/codegen";
import { workforce, type GeneratedWorkforce } from "@flow-state-dev/workforce/kit";
import type { TeammatesKit } from "../../sdk/index.ts";
import { allowKitCode, importKitModule } from "./code.ts";
import { KitError, versionProblem, type InstalledKit } from "./manifest.ts";

/** The merged tree's folder, inside the data folder. */
const TEAM_DIR = "team";
const GENERATED_FILE = "workforce.gen.ts";

/** What {@link assembleTeam} made: the tree the workforce kit reads, its code, and the kits' own FSD kits. */
export interface AssembledTeam {
  /** The merged `workforce/` tree. */
  readonly tree: string;
  /** The tree's code, loaded from `workforce.gen.ts`. */
  readonly generated: GeneratedWorkforce;
  /** One FSD kit per `kit.ts`, each requiring the workforce kit. */
  readonly kits: readonly KitInstance[];
  /** Rewrite paths in the merged tree, in an error's text, to the kit files they came from. */
  readonly explain: (text: string) => string;
}

/**
 * Merge `kits` into `<dataDir>/team`, load their code, and make their FSD kits.
 *
 * @throws KitError naming every conflict, every kit that doesn't run on this Teammates, and a
 *   `kit.ts` that doesn't default-export `defineTeammatesKit(...)`; the code walk's own errors,
 *   with paths rewritten to the kits' files.
 */
export async function assembleTeam(dataDir: string, kits: readonly InstalledKit[]): Promise<AssembledTeam> {
  const problems = kits.flatMap((kit) => versionProblem(kit.manifest) ?? []);
  if (!kits.some((kit) => kit.workforceDir !== undefined)) {
    problems.push("No kit brings a team: the starter team is off and no kit in kits/ has a workforce/ folder. Take starter out of disabledKits in teammates.json, or add a kit with a team.");
  }
  const tree = join(dataDir, TEAM_DIR);
  rmSync(tree, { recursive: true, force: true });
  mkdirSync(tree, { recursive: true });
  // Each file in the merged tree, by its path there, and where it came from.
  const origin = new Map<string, { kit: string; file: string }>();
  for (const kit of kits) {
    if (kit.workforceDir === undefined) continue;
    for (const rel of filesUnder(kit.workforceDir, problems, kit.manifest.name)) {
      const from = join(kit.workforceDir, rel);
      const held = origin.get(rel);
      if (held !== undefined) {
        problems.push(`kits "${held.kit}" and "${kit.manifest.name}" both have workforce/${rel}. Rename one, or remove one of the kits.`);
        continue;
      }
      origin.set(rel, { kit: kit.manifest.name, file: from });
      mkdirSync(dirname(join(tree, rel)), { recursive: true });
      copyFileSync(from, join(tree, rel));
    }
  }
  if (problems.length > 0) throw new KitError(problems);
  // Every kit's folder, before any of its code loads: a block imports the kit's other files.
  await allowKitCode(tree);
  for (const kit of kits) if (!kit.builtIn) await allowKitCode(kit.dir);

  const explain = (text: string) => {
    let out = text;
    for (const [rel, { file }] of [...origin].sort(([a], [b]) => b.length - a.length)) out = out.split(join(tree, rel)).join(file);
    return out.split(tree + sep).join(`${TEAM_DIR}${sep}`);
  };
  const generated = await loadTreeCode(tree, origin, explain);
  const fsdKits: KitInstance[] = [];
  for (const kit of kits) {
    if (kit.codeFile === undefined) continue;
    const module = await importKitModule(kit.codeFile);
    if (!isTeammatesKit(module.default)) throw new KitError([`${kit.codeFile} must default-export defineTeammatesKit({ ... }) from @flow-state-dev/teammates.`]);
    fsdKits.push(fsdKitOf(kit.manifest.name, module.default));
  }
  return { tree, generated, kits: fsdKits, explain };
}

/**
 * The relative path of every file under `root`, skipping hidden entries. A link is refused: a kit
 * that reaches outside its own folder could read anything on the machine into the team.
 */
function filesUnder(root: string, problems: string[], kit: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith(".") || name === "node_modules" || name === GENERATED_FILE) continue;
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) problems.push(`kit "${kit}": ${path} is a link. A kit's files are its own; copy the file in.`);
      else if (stat.isDirectory()) walk(path);
      else out.push(relative(root, path));
    }
  };
  walk(root);
  return out;
}

/** The merged tree's code: discovered there, imported from each kit's own file. */
async function loadTreeCode(tree: string, origin: ReadonlyMap<string, { file: string }>, explain: (text: string) => string): Promise<GeneratedWorkforce> {
  let found;
  try {
    found = await discoverWorkforceCode(tree);
  } catch (error) {
    if (error instanceof WorkforceCodeError) throw new KitError(error.problems.map(explain));
    throw error;
  }
  const entries = [...found.files, ...found.resourceModules, ...found.workerBlocks, ...found.packageBlocks];
  if (entries.length === 0) return {};
  for (const entry of entries) entry.importPath = pathToFileURL(origin.get(entry.path.split("/").join(sep))!.file).href;
  const file = join(tree, GENERATED_FILE);
  writeFileSync(file, renderWorkforceCode(found.files, found.resourceModules, found.workerBlocks, found.packageBlocks));
  try {
    const module = await importKitModule(file);
    return Object.fromEntries(["workerFlows", "blocks", "resourceModules", "workerBlocks", "packageBlocks"].filter((key) => module[key] !== undefined).map((key) => [key, module[key]]));
  } catch (error) {
    if (error instanceof Error) error.message = explain(error.message);
    throw error;
  }
}

/** Whether a kit's `kit.ts` default export is what `defineTeammatesKit` returns. */
const isTeammatesKit = (value: unknown): value is TeammatesKit =>
  typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "teammates-kit";

/** A kit's `kit.ts` as an FSD kit: its hooks and capabilities in the workforce kit's slots, its flows served. */
function fsdKitOf(name: string, kit: TeammatesKit): KitInstance {
  const hooks = workforce.slots.hooks;
  return defineKit({
    name: `kit-${name}`,
    requires: [workforce],
    contributes: () => ({
      ...(kit.hooks?.requestStarted === undefined ? {} : { [hooks.requestStarted]: [...kit.hooks.requestStarted] }),
      ...(kit.hooks?.requestFinished === undefined ? {} : { [hooks.requestFinished]: [...kit.hooks.requestFinished] }),
      ...(kit.hooks?.taskSettled === undefined ? {} : { [hooks.taskSettled]: [...kit.hooks.taskSettled] }),
      ...(kit.uses === undefined ? {} : { [workforce.slots.uses]: [...kit.uses] }),
    }),
    install: () => ({ flows: [...(kit.flows ?? [])] }),
  })();
}
