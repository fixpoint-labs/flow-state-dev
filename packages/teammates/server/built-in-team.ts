/**
 * Teammates' built-in team, filled into Workforce's slots in code (not a scope: two folder scopes
 * would share a root key), and the claims a user or folder scope may not make on it: a built-in
 * worker or team key, `delegates`, or the reviewers' tool. Node-only.
 */
import { join } from "node:path";
import { defineKit } from "@flow-state-dev/core";
import { PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { workforce } from "@flow-state-dev/workforce/kit";
import { assembleRoster, workforceFileSlots, type WorkforceFills, type WorkforceRoster } from "@flow-state-dev/workforce/loader";

/** The root key the built-in team's entries carry: never a scope's (`user:…`, `folder:…`). */
const BUILT_IN_ROOT = "teammates:built-in";

/** `sources`' workforce files as the kit's slots hold them, read once with nothing installed. @throws The walk's refusal, every problem named. */
async function readWorkforceFills(sources: FolderSources): Promise<WorkforceFills> {
  let fills: WorkforceFills | undefined;
  const reader = defineKit({ name: "teammates-workforce-read", slots: workforceFileSlots, install: ({ slots }) => ((fills = slots), { flows: [] }) });
  const state = createFlowState({ kits: [reader()], folders: sources, stores: { read: { primary: inMemoryStores() } } });
  try {
    await state.getRuntime();
    return fills!;
  } finally {
    await state.dispose();
  }
}

/** The built-in team: its roster, and its fills for `createFlowState`'s `fill`, keyed by the workforce kit's slots. */
export interface BuiltInTeam {
  readonly roster: WorkforceRoster;
  readonly fill: Readonly<Record<string, unknown>>;
}

/** Read the built-in team from the folder `tree` sits in (`<folder>/workforce/`), trusted in this code. */
async function readBuiltInTeam(tree: string): Promise<BuiltInTeam> {
  const folder = join(tree, "..");
  const read = await readWorkforceFills({ scopes: [{ path: folder, scope: "folder" }], trusted: (root) => root === folder });
  const rooted = <T extends { readonly root: string }>(entry: T): T => ({ ...entry, root: BUILT_IN_ROOT });
  const each = <T extends { readonly root: string }>(record: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, rooted(entry)]));
  const fills: WorkforceFills = {
    workers: each(read.workers),
    teams: read.teams,
    skills: read.skills.map(rooted),
    packages: read.packages.map(rooted),
    resources: each(read.resources),
    references: each(read.references),
  };
  return {
    roster: assembleRoster(fills),
    fill: {
      [workforce.slots.workers]: fills.workers,
      [workforce.slots.teams]: fills.teams,
      [workforce.slots.skills]: fills.skills,
      [workforce.slots.packages]: fills.packages,
      [workforce.slots.resources]: fills.resources,
      [workforce.slots.references]: fills.references,
    },
  };
}

/**
 * The built-in team from `tree`, once `folders` claim nothing only it has.
 *
 * @throws Naming every claim's file and what it claims.
 */
export async function openBuiltInTeam(tree: string, folders: FolderSources): Promise<BuiltInTeam> {
  const team = await readBuiltInTeam(tree);
  const claims = await reservedClaims(team.roster, folders);
  if (claims.length > 0) throw new Error(`teammates: a worker claims what only the built-in team has:\n${claims.map((line) => `  - ${line}`).join("\n")}`);
  return team;
}

/** Each claim in `sources` (no built-in entry, so every key is a claimant's) on `builtIn`'s keys or the two privileges, naming its file. */
async function reservedClaims(builtIn: WorkforceRoster, sources: FolderSources): Promise<string[]> {
  if (sources.scopes.length === 0) return [];
  // This read installs only Workforce's slots, so a plugin's required files are checked by the app's own install, not here.
  const plugin = sources.plugin;
  const read = await readWorkforceFills(plugin === undefined ? sources : { ...sources, plugin: async (root) => ({ ...(await plugin(root)), required: [] }) });
  const workers = new Set(builtIn.workers.map((worker) => worker.id));
  const teams = new Set(builtIn.teams.map((team) => team.id));
  const problems: string[] = [];
  for (const worker of Object.values(read.workers)) {
    // The file as the walk names it: its path under its root, and the scope that root is in.
    const at = worker.file === undefined ? worker.id : `"${worker.file.plugin === undefined ? "" : `${PLUGINS_DIR}/${worker.file.plugin}/`}${worker.file.path}" in the ${worker.file.scope} scope (${sources.scopes.find((scope) => scope.scope === worker.file!.scope)?.path})`;
    if (workers.has(worker.id)) problems.push(`${at}: "${worker.id}" is a built-in worker's name, and built-in names are reserved. Give this worker a name of its own.`);
    if (worker.declared.delegates !== undefined) problems.push(`${at}: declares \`delegates\`, which only the built-in team may hold. Remove it.`);
    if (Object.hasOwn(worker.declared.capabilities ?? {}, "githubReviewers")) problems.push(`${at}: declares \`capabilities.githubReviewers\`, which only the built-in team may hold. Remove it.`);
  }
  for (const key of Object.keys(read.teams)) {
    if (teams.has(key)) problems.push(`workforce/teams/${key}/TEAM.md in ${sources.scopes.map((scope) => scope.path).join(" or ")}: "${key}" is the built-in team, and built-in names are reserved. Add workers under teams/${key}/workers/ without a TEAM.md.`);
  }
  return problems;
}
