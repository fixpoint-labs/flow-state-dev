/**
 * Teammates' built-in team, filled into Workforce's slots in code (not a scope: two folder scopes
 * would share a root key), and the claims a user or folder scope may not make on it: a built-in
 * worker or team key, `delegates`, or the reviewers' tool. With coding off, the team has no worker
 * on the coding flow. Node-only.
 */
import { join } from "node:path";
import { fileLabel, type FolderSources } from "@flow-state-dev/engine/folder";
import { CODER_FLOW } from "@flow-state-dev/harness-manager/kit";
import type { CodingState } from "./coding-state.ts";
import { workforce } from "@flow-state-dev/workforce/kit";
import { assembleRoster, readWorkforceFills, teamKey, type WorkforceFills, type WorkforceRoster } from "@flow-state-dev/workforce/loader";

/** The root key the built-in team's entries carry: never a scope's (`user:…`, `folder:…`). */
const BUILT_IN_ROOT = "teammates:built-in";

/** The built-in team: its roster, and its fills for `createFlowState`'s `fill`, keyed by the workforce kit's slots. */
export interface BuiltInTeam {
  readonly roster: WorkforceRoster;
  readonly fill: Readonly<Record<string, unknown>>;
}

/** Whether a worker's file puts it on the coding flow (`flow: coder`). */
const onCodingFlow = (worker: { readonly declared: { readonly flow?: unknown } }) => worker.declared.flow === CODER_FLOW;

/**
 * Read the built-in team from the folder `tree` sits in (`<folder>/workforce/`), trusted in this code; with no coding worker unless `coding`.
 * `names` holds every built-in worker's id, the coding ones included, so they stay reserved with coding off.
 */
async function readBuiltInTeam(tree: string, coding: boolean): Promise<BuiltInTeam & { readonly names: ReadonlySet<string> }> {
  const folder = join(tree, "..");
  const { fills: read } = await readWorkforceFills({ scopes: [{ path: folder, scope: "folder" }], trusted: (root) => root === folder });
  const rooted = <T extends { readonly root: string }>(entry: T): T => ({ ...entry, root: BUILT_IN_ROOT });
  const each = <T extends { readonly root: string }>(record: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, rooted(entry)]));
  const fills: WorkforceFills = {
    workers: each(coding ? read.workers : Object.fromEntries(Object.entries(read.workers).filter(([, worker]) => !onCodingFlow(worker)))),
    // A team's instructions reach only workers of its own root, so its key moves with them.
    teams: Object.fromEntries(Object.values(read.teams).map((team) => [teamKey(BUILT_IN_ROOT, team.id), rooted(team)])),
    skills: read.skills.map(rooted),
    packages: read.packages.map(rooted),
    resources: each(read.resources),
    references: each(read.references),
  };
  return {
    names: new Set(Object.values(read.workers).map((worker) => worker.id)),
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
 * The built-in team from `tree`, once `folders` claim nothing only it has. With coding off, the
 * team has no worker on the coding flow, and a folder's worker on it is refused.
 *
 * @param coding Whether coding is on, as `codingState` resolved it. Unset: on.
 * @throws Naming every claim's file and what it claims; with coding off, every worker on the coding
 *   flow's file, the reason and the `coding` setting.
 */
export async function openBuiltInTeam(tree: string, folders: FolderSources, coding?: CodingState): Promise<BuiltInTeam> {
  const { names, ...team } = await readBuiltInTeam(tree, coding?.on !== false);
  const { claims, coders } = await folderClaims(team.roster, names, folders);
  if (claims.length > 0) throw new Error(`teammates: a worker claims what only the built-in team has:\n${claims.map((line) => `  - ${line}`).join("\n")}`);
  if (coding?.on === false && coders.length > 0) {
    throw new Error(
      `teammates: coding is off (${coding.reason}), and a worker runs on the coding flow:\n${coders.map((at) => `  - ${at}: names \`flow: ${CODER_FLOW}\`. Remove it, or turn coding on (the \`coding\` setting, teammates.coding): ${coding.remedy}`).join("\n")}`,
    );
  }
  return team;
}

/**
 * Each claim in `sources` (no built-in entry, so every key is a claimant's) on a built-in worker's name in `names`, `builtIn`'s team keys
 * or the two privileges, naming its file; and each of its workers on the coding flow, by file.
 */
async function folderClaims(builtIn: WorkforceRoster, names: ReadonlySet<string>, sources: FolderSources): Promise<{ claims: string[]; coders: string[] }> {
  if (sources.scopes.length === 0) return { claims: [], coders: [] };
  // This read installs only Workforce's slots, so a plugin's required files are checked by the app's own install, not here.
  const plugin = sources.plugin;
  const { fills: read } = await readWorkforceFills(plugin === undefined ? sources : { ...sources, plugin: async (root) => ({ ...(await plugin(root)), required: [] }) });
  const teams = new Set(builtIn.teams.map((team) => team.id));
  const problems: string[] = [];
  const coders: string[] = [];
  for (const worker of Object.values(read.workers)) {
    const at = fileLabel(worker.file, sources.scopes);
    if (onCodingFlow(worker)) coders.push(at);
    if (names.has(worker.id)) problems.push(`${at}: "${worker.id}" is a built-in worker's name, and built-in names are reserved. Give this worker a name of its own.`);
    if (worker.declared.delegates !== undefined) problems.push(`${at}: declares \`delegates\`, which only the built-in team may hold. Remove it.`);
    if (Object.hasOwn(worker.declared.mixins ?? {}, "githubReviewers")) problems.push(`${at}: declares \`mixins.githubReviewers\`, which only the built-in team may hold. Remove it.`);
  }
  for (const { id: key } of Object.values(read.teams)) {
    if (teams.has(key)) problems.push(`workforce/teams/${key}/TEAM.md in ${sources.scopes.map((scope) => scope.path).join(" or ")}: "${key}" is the built-in team, and built-in names are reserved. Add workers under teams/${key}/workers/ without a TEAM.md.`);
  }
  return { claims: problems, coders };
}
