/**
 * Teammates' built-in team, and what a folder may not claim of it.
 *
 * The built-in team (the package's `workforce/`, or a goal's `tree`) is filled into the workforce
 * kit's convention slots in code, not handed over as a scope: two folder scopes would share
 * one root key, so each would reach the other's skills, and the walk refuses that. Its entries are
 * re-rooted under {@link BUILT_IN_ROOT} so its skills and packages reach only its own workers.
 *
 * The user's and the folder's `.flow-state/` scopes are read once before the start, and a worker
 * or `TEAM.md` there that takes a built-in key, or a worker that declares `delegates` or
 * `capabilities.githubReviewers`, stops it, naming the file. Those are the privileges the host gives
 * by worker; they stay where the package put them.
 *
 * Node-only, by way of the engine's walk.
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

/** The privileges the host reads by worker: who may hand work on, and who holds the reviewers' tool. */
const RESERVED_PRIVILEGES = ["delegates", "capabilities.githubReviewers"] as const;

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

/**
 * Every claim in `sources` on what only the built-in team has, each naming its file; empty when
 * there is none. One read of `sources`, which hold no built-in entry, so every key in it is a
 * claimant's.
 *
 * @param builtIn The built-in team's roster: its worker ids and team keys are reserved.
 * @param sources The user's and the folder's scopes, with the host's answers about them.
 */
async function reservedClaims(builtIn: WorkforceRoster, sources: FolderSources): Promise<string[]> {
  if (sources.scopes.length === 0) return [];
  // This read installs only Workforce's slots, so a plugin's required files are checked by the app's own install, not here.
  const plugin = sources.plugin;
  const read = await readWorkforceFills(plugin === undefined ? sources : { ...sources, plugin: async (root) => ({ ...(await plugin(root)), required: [] }) });
  const workers = new Set(builtIn.workers.map((worker) => worker.id));
  const teams = new Set(builtIn.teams.map((team) => team.id));
  // A root key is `<scope>:<plugin>`; the scope's folder is the one `sources` names for it.
  const scopeFolder = (root: string) => {
    const [scope, plugin] = root.split(":") as [string, string];
    const path = sources.scopes.find((entry) => entry.scope === scope)?.path ?? scope;
    return plugin === "" ? path : join(path, PLUGINS_DIR, plugin);
  };
  const problems: string[] = [];
  for (const worker of Object.values(read.workers)) {
    const [team, name] = worker.id.includes(".") ? (worker.id.split(".") as [string, string]) : [undefined, worker.id];
    const file = join(scopeFolder(worker.root), "workforce", ...(team === undefined ? ["org"] : ["teams", team]), "workers", name, "WORKER.md");
    if (workers.has(worker.id)) problems.push(`${file}: "${worker.id}" is a built-in worker's name, and built-in names are reserved. Give this worker a name of its own.`);
    for (const privilege of RESERVED_PRIVILEGES) {
      const [head, key] = privilege.split(".") as [string, string | undefined];
      const declared = (worker.declared as Record<string, unknown>)[head];
      const claims = key === undefined ? declared !== undefined : typeof declared === "object" && declared !== null && Object.hasOwn(declared, key);
      if (claims) problems.push(`${file}: declares \`${privilege}\`, which only the built-in team may hold. Remove it.`);
    }
  }
  for (const key of Object.keys(read.teams)) {
    if (teams.has(key)) problems.push(`workforce/teams/${key}/TEAM.md in ${sources.scopes.map((scope) => scope.path).join(" or ")}: "${key}" is the built-in team, and built-in names are reserved. Add workers under teams/${key}/workers/ without a TEAM.md.`);
  }
  return problems;
}
