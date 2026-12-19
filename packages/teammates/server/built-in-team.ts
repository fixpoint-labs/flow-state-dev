/**
 * Teammates' built-in team, filled into Workforce's slots in code (not a scope: two folder scopes
 * would share a root key), and the claims a user or folder scope may not make on it: a built-in
 * worker or team key, `delegates`, the reviewers' tool, or Plugin Builder's mixin or flow. Plugin
 * Builder and its writer are left off the team when the `pluginBuilder` setting is off. Node-only.
 */
import { join } from "node:path";
import { fileLabel, type FolderSources } from "@flow-state-dev/engine/folder";
import { workforce } from "@flow-state-dev/workforce/kit";
import { assembleRoster, readWorkforceFills, teamKey, type WorkforceFills, type WorkforceRoster } from "@flow-state-dev/workforce/loader";
import { PLUGIN_BUILDER_FLOW, PLUGIN_BUILDER_MIXIN, PLUGIN_WRITER_WORKER, pluginBuilderFlow, pluginBuilderMixin, type PluginBuilderFolder } from "./plugin-builder.ts";
import { PLUGIN_BUILDER_WORKER } from "../src/lib/plugin-draft.ts";

/** The root key the built-in team's entries carry: never a scope's (`user:…`, `folder:…`). */
const BUILT_IN_ROOT = "teammates:built-in";

/**
 * The built-in team: its roster; its fills for `createFlowState`'s `fill`, keyed by the workforce
 * kit's slots, Plugin Builder's worker flow among them when it is on; who each worker hands work
 * to; and who picks a privileged mixin. Only the built-in team may declare `delegates` or such a
 * mixin, so both are read off it alone.
 */
export interface BuiltInTeam {
  readonly roster: WorkforceRoster;
  readonly fill: Readonly<Record<string, unknown>>;
  readonly delegates: Readonly<Record<string, "all" | string[]>>;
  /** The built-in workers whose own file picks `mixin`. */
  holders(mixin: string): string[];
}

/** Plugin Builder, as the host opens the built-in team with it. */
export interface PluginBuilderHost {
  /** On the team: the `pluginBuilder` setting. Default on. */
  readonly on?: boolean;
  /** The folder it writes its drafts in, and whether it is trusted. Unset: its tools refuse, naming why. */
  readonly folder?: PluginBuilderFolder;
}

/** What the built-in team is opened with: the team's model and Plugin Builder. */
interface BuiltInTeamOptions extends PluginBuilderHost {
  readonly model: string;
}

/** Plugin Builder and its writer: left off the team together when the setting is off. */
const PLUGIN_BUILDER_WORKERS = [PLUGIN_BUILDER_WORKER, PLUGIN_WRITER_WORKER];
/** Their own folders on the built-in team, where their files and skills sit. */
const PLUGIN_BUILDER_LEVELS = PLUGIN_BUILDER_WORKERS.map((id) => `teams/${id.replace(".", "/workers/")}`);

/** Read the built-in team from the folder `tree` sits in (`<folder>/workforce/`), trusted in this code. */
async function readBuiltInTeam(tree: string, options: BuiltInTeamOptions): Promise<BuiltInTeam> {
  const folder = join(tree, "..");
  const { fills: read } = await readWorkforceFills({ scopes: [{ path: folder, scope: "folder" }], trusted: (root) => root === folder });
  const rooted = <T extends { readonly root: string }>(entry: T): T => ({ ...entry, root: BUILT_IN_ROOT });
  const each = <T extends { readonly root: string }>(record: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, rooted(entry)]));
  // The setting off: no Plugin Builder or Plugin Writer on the roster, nor their skills, nor their flow.
  const off = options.on === false;
  const fills: WorkforceFills = {
    workers: each(off ? Object.fromEntries(Object.entries(read.workers).filter(([id]) => !PLUGIN_BUILDER_WORKERS.includes(id))) : read.workers),
    // A team's instructions reach only workers of its own root, so its key moves with them.
    teams: Object.fromEntries(Object.values(read.teams).map((team) => [teamKey(BUILT_IN_ROOT, team.id), rooted(team)])),
    skills: (off ? read.skills.filter((skill) => !PLUGIN_BUILDER_LEVELS.includes(skill.level)) : read.skills).map(rooted),
    packages: read.packages.map(rooted),
    resources: each(read.resources),
    references: each(read.references),
  };
  const roster = assembleRoster(fills);
  const holders = (mixin: string) => roster.workers.filter((worker) => Object.hasOwn(worker.declared.mixins ?? {}, mixin)).map((worker) => worker.id);
  const delegates = Object.fromEntries(roster.workers.flatMap((worker) => (worker.declared.delegates === "all" || Array.isArray(worker.declared.delegates) ? [[worker.id, worker.declared.delegates]] : []))) as Record<string, "all" | string[]>;
  // Its tools, held only by the built-in workers whose file picks them; on their own flow, with no memory.
  const builder = pluginBuilderMixin({ folder: options.folder, holders: holders(PLUGIN_BUILDER_MIXIN) });
  return {
    roster,
    delegates,
    holders,
    fill: {
      [workforce.slots.workerFlows]: off ? {} : { [PLUGIN_BUILDER_FLOW]: pluginBuilderFlow({ model: options.model, mixin: builder }) },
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
export async function openBuiltInTeam(tree: string, folders: FolderSources, options: BuiltInTeamOptions): Promise<BuiltInTeam> {
  const team = await readBuiltInTeam(tree, options);
  const claims = await reservedClaims(team.roster, folders);
  if (claims.length > 0) throw new Error(`teammates: a worker claims what only the built-in team has:\n${claims.map((line) => `  - ${line}`).join("\n")}`);
  return team;
}

/** Each claim in `sources` (no built-in entry, so every key is a claimant's) on `builtIn`'s keys or the privileges, naming its file. */
async function reservedClaims(builtIn: WorkforceRoster, sources: FolderSources): Promise<string[]> {
  if (sources.scopes.length === 0) return [];
  // This read installs only Workforce's slots, so a plugin's required files are checked by the app's own install, not here.
  const plugin = sources.plugin;
  const { fills: read } = await readWorkforceFills(plugin === undefined ? sources : { ...sources, plugin: async (root) => ({ ...(await plugin(root)), required: [] }) });
  const workers = new Set(builtIn.workers.map((worker) => worker.id));
  const teams = new Set(builtIn.teams.map((team) => team.id));
  const problems: string[] = [];
  for (const worker of Object.values(read.workers)) {
    const at = fileLabel(worker.file, sources.scopes);
    if (workers.has(worker.id)) problems.push(`${at}: "${worker.id}" is a built-in worker's name, and built-in names are reserved. Give this worker a name of its own.`);
    if (worker.declared.delegates !== undefined) problems.push(`${at}: declares \`delegates\`, which only the built-in team may hold. Remove it.`);
    if (Object.hasOwn(worker.declared.mixins ?? {}, "githubReviewers")) problems.push(`${at}: declares \`mixins.githubReviewers\`, which only the built-in team may hold. Remove it.`);
    // Plugin Builder's tools write code that runs with the operator's rights once applied: the built-in team's alone, by its mixin or its flow.
    if (Object.hasOwn(worker.declared.mixins ?? {}, PLUGIN_BUILDER_MIXIN)) problems.push(`${at}: declares \`mixins.${PLUGIN_BUILDER_MIXIN}\`, which only the built-in team may hold. Remove it.`);
    if (worker.declared.flow === PLUGIN_BUILDER_FLOW) problems.push(`${at}: runs on \`flow: ${PLUGIN_BUILDER_FLOW}\`, which only the built-in team may. Remove it.`);
  }
  for (const { id: key } of Object.values(read.teams)) {
    if (teams.has(key)) problems.push(`workforce/teams/${key}/TEAM.md in ${sources.scopes.map((scope) => scope.path).join(" or ")}: "${key}" is the built-in team, and built-in names are reserved. Add workers under teams/${key}/workers/ without a TEAM.md.`);
  }
  return problems;
}
