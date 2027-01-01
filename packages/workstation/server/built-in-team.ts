/**
 * Workstation's built-in team, filled into Workforce's slots in code (not a scope: two folder scopes
 * would share a root key), and the claims a user or folder scope may not make on it: a built-in
 * worker or team key, the reviewers' tool, or the `plugins` mixin or flow. Plugin
 * Manager and Plugin Builder are left off the team when the `pluginManager` setting is off. With
 * coding off, the team has no worker on the coding flow. Node-only.
 */
import { join } from "node:path";
import { listSlots } from "@flow-state-dev/app/host";
import type { KitInstance } from "@flow-state-dev/core";
import { fileLabel, type FolderSources } from "@flow-state-dev/engine/folder";
import { CODER_FLOW } from "@flow-state-dev/harness-manager/kit";
import { BUILT_IN_CODERS, OLD_CODER } from "./coders.ts";
import type { CodingState } from "./coding-state.ts";
import { ALL_DELEGATES } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { assembleRoster, readWorkforceFills, teamKey, type WorkforceFills, type WorkforceRoster } from "@flow-state-dev/workforce/loader";
import { PLUGINS_FLOW, PLUGINS_MIXIN, PLUGIN_BUILDER_WORKER, pluginsFlow, pluginsMixin, type PluginSlot, type PluginsFolder } from "./plugin-manager.ts";
import { PLUGIN_MANAGER_WORKER } from "../src/lib/plugin-draft.ts";

export { LOOK } from "./plugin-manager.ts";

/** The root key the built-in team's entries carry: never a scope's (`user:…`, `folder:…`). */
const BUILT_IN_ROOT = "teammates:built-in";

/**
 * The built-in team: its roster; its fills for `createFlowState`'s `fill`, keyed by the workforce
 * kit's slots, Plugin Manager's worker flow among them when it is on; who each worker hands work
 * to, the user's and the folder's workers included; and who picks a privileged mixin. Only the
 * built-in team may declare such a mixin, so it is read off the built-in team alone.
 */
export interface BuiltInTeam {
  readonly roster: WorkforceRoster;
  readonly fill: Readonly<Record<string, unknown>>;
  /**
   * Who each worker hands work to, by worker id.
   *
   * @remarks Keys are worker ids across scopes: the built-in team's (`teammates.*`), and the user's,
   * the folder's and an enabled plugin's workers that declare `delegates:`.
   */
  readonly delegates: Readonly<Record<string, DelegatesList>>;
  /** The plugin each worker's file came with, by worker id: only an enabled plugin's workers are in it. */
  readonly plugins: Readonly<Record<string, string>>;
  /** The built-in workers whose own file picks `mixin`. */
  holders(mixin: string): string[];
  /** Read the slots `kits` declare once `fill` is merged, `plugins` among them, for Plugin Manager's slot tools: the host calls it once its kits are known. */
  listSlots(kits: readonly KitInstance[], fill: Readonly<Record<string, unknown>>, plugins: readonly KitInstance[]): void;
}

/** Plugin Manager, as the host opens the built-in team with it. */
export interface PluginManagerHost {
  /** On the team: the `pluginManager` setting. Default on. */
  readonly on?: boolean;
  /** The folder it writes its drafts in, and whether it is trusted. Unset: its tools refuse, naming why. */
  readonly folder?: PluginsFolder;
}

/** What the built-in team is opened with: the team's model and Plugin Manager. */
interface BuiltInTeamOptions extends PluginManagerHost {
  readonly model: string;
}

/** Plugin Manager and Plugin Builder: left off the team together when the setting is off. */
const PLUGIN_WORKERS = [PLUGIN_MANAGER_WORKER, PLUGIN_BUILDER_WORKER];
/** Their own folders on the built-in team, where their files and skills sit. */
const PLUGIN_WORKER_LEVELS = PLUGIN_WORKERS.map((id) => `teams/${id.replace(".", "/workers/")}`);

/** A worker's `delegates:`: the whole roster, or the ids it lists. */
type DelegatesList = typeof ALL_DELEGATES | string[];

/** Who each of `workers` hands work to, for those whose file declares `delegates:`. */
function delegatesByWorkerId(workers: Iterable<{ readonly id: string; readonly declared: { readonly delegates?: unknown } }>): Record<string, DelegatesList> {
  const out: Record<string, DelegatesList> = {};
  for (const { id, declared } of workers) {
    if (declared.delegates === ALL_DELEGATES || Array.isArray(declared.delegates)) out[id] = declared.delegates;
  }
  return out;
}

/** Whether a worker's file puts it on the coding flow (`flow: coder`). */
const onCodingFlow = (worker: { readonly declared: { readonly flow?: unknown } }) => worker.declared.flow === CODER_FLOW;

/**
 * Read the built-in team from the folder `tree` sits in (`<folder>/workforce/`), trusted in this code; with no coding worker unless `coding`.
 * `names` holds every built-in worker's id, the ones left off included, so they stay reserved.
 */
async function readBuiltInTeam(tree: string, options: BuiltInTeamOptions, coding: boolean): Promise<BuiltInTeam & { readonly names: ReadonlySet<string> }> {
  const folder = join(tree, "..");
  const { fills: read } = await readWorkforceFills({ scopes: [{ path: folder, scope: "folder" }], trusted: (root) => root === folder });
  const rooted = <T extends { readonly root: string }>(entry: T): T => ({ ...entry, root: BUILT_IN_ROOT });
  const each = <T extends { readonly root: string }>(record: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(record).map(([key, entry]) => [key, rooted(entry)]));
  // The setting off: no Plugin Manager or Plugin Builder on the roster, nor their skills, nor their flow.
  const off = options.on === false;
  const fills: WorkforceFills = {
    workers: each(
      Object.fromEntries(Object.entries(read.workers).filter(([id, worker]) => !(off && PLUGIN_WORKERS.includes(id)) && (coding || !onCodingFlow(worker)))),
    ),
    // A team's instructions reach only workers of its own root, so its key moves with them.
    teams: Object.fromEntries(Object.values(read.teams).map((team) => [teamKey(BUILT_IN_ROOT, team.id), rooted(team)])),
    skills: (off ? read.skills.filter((skill) => !PLUGIN_WORKER_LEVELS.includes(skill.level)) : read.skills).map(rooted),
    packages: read.packages.map(rooted),
    resources: each(read.resources),
    references: each(read.references),
  };
  const roster = assembleRoster(fills);
  const holders = (mixin: string) => roster.workers.filter((worker) => Object.hasOwn(worker.declared.mixins ?? {}, mixin)).map((worker) => worker.id);
  const delegates = delegatesByWorkerId(roster.workers);
  let slots: readonly PluginSlot[] | undefined;
  // Its tools, held only by the built-in workers whose file picks them; on their own flow, with no memory.
  const builder = pluginsMixin({ folder: options.folder, holders: holders(PLUGINS_MIXIN), slots: () => slots ?? [] });
  return {
    names: new Set(Object.values(read.workers).map((worker) => worker.id)),
    roster,
    delegates,
    plugins: {},
    holders,
    listSlots: (kits, fill, plugins) => {
      const names = new Set(plugins.map((kit) => kit.kitName));
      slots = listSlots(kits, fill).map((each) => ({ ...each, plugin: names.has(each.kit) }));
    },
    fill: {
      [workforce.slots.workerFlows]: off ? {} : { [PLUGINS_FLOW]: pluginsFlow({ model: options.model, mixin: builder }) },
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
export async function openBuiltInTeam(tree: string, folders: FolderSources, options: BuiltInTeamOptions, coding?: CodingState): Promise<BuiltInTeam> {
  const { names, ...team } = await readBuiltInTeam(tree, options, coding?.on !== false);
  const { claims, coders, delegates, plugins } = await reservedClaims(team.roster, names, folders);
  if (claims.length > 0) throw new Error(`workstation: a worker names what it can't:\n${claims.map((line) => `  - ${line}`).join("\n")}`);
  if (coding?.on === false && coders.length > 0) {
    throw new Error(
      `workstation: coding is off (${coding.reason}), and a worker runs on the coding flow:\n${coders.map((at) => `  - ${at}: names \`flow: ${CODER_FLOW}\`. Remove it, or turn coding on (the \`coding\` setting, workstation.coding): ${coding.remedy}`).join("\n")}`,
    );
  }
  // No key is in both: a scope worker with a built-in's id was refused above.
  return { ...team, delegates: { ...delegates, ...team.delegates }, plugins };
}

/**
 * Each claim in `sources` (no built-in entry, so every key is a claimant's) on a built-in worker's name in `names`, `builtIn`'s team keys
 * or the privileges, naming its file; each of its workers on the coding flow, by file; who each of its workers hands work to; and the plugin each came with, if any.
 */
async function reservedClaims(builtIn: WorkforceRoster, names: ReadonlySet<string>, sources: FolderSources): Promise<{ claims: string[]; coders: string[]; delegates: Record<string, DelegatesList>; plugins: Record<string, string> }> {
  if (sources.scopes.length === 0) return { claims: [], coders: [], delegates: {}, plugins: {} };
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
    if (Array.isArray(worker.declared.delegates) && worker.declared.delegates.includes(OLD_CODER) && !Object.hasOwn(read.workers, OLD_CODER))
      problems.push(`${at}: its \`delegates:\` names "${OLD_CODER}", which is gone. Each coding agent is its own coder: name ${BUILT_IN_CODERS.join(", ")}, or the ones it may use.`);
    if (Object.hasOwn(worker.declared.mixins ?? {}, "githubReviewers")) problems.push(`${at}: declares \`mixins.githubReviewers\`, which only the built-in team may hold. Remove it.`);
    // Plugin Manager's tools write code that runs with the operator's rights once applied: the built-in team's alone, by its mixin or its flow.
    if (Object.hasOwn(worker.declared.mixins ?? {}, PLUGINS_MIXIN)) problems.push(`${at}: declares \`mixins.${PLUGINS_MIXIN}\`, which only the built-in team may hold. Remove it.`);
    if (worker.declared.flow === PLUGINS_FLOW) problems.push(`${at}: runs on \`flow: ${PLUGINS_FLOW}\`, which only the built-in team may. Remove it.`);
  }
  for (const { id: key } of Object.values(read.teams)) {
    if (teams.has(key)) problems.push(`workforce/teams/${key}/TEAM.md in ${sources.scopes.map((scope) => scope.path).join(" or ")}: "${key}" is the built-in team, and built-in names are reserved. Add workers under teams/${key}/workers/ without a TEAM.md.`);
  }
  const workers = Object.values(read.workers);
  const plugins = Object.fromEntries(workers.flatMap(({ id, file }) => (file.plugin === undefined ? [] : [[id, file.plugin]])));
  return { claims: problems, coders, delegates: delegatesByWorkerId(workers), plugins };
}
