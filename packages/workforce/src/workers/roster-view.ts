// FIX-2623.
/**
 * The roster as a view: a user's workers, their own and the standard ones,
 * answered at user scope with no session, keyed by worker id.
 *
 * It joins the two worker collections on the server, the way the client did
 * over a roster session before: a standard worker the user edited is listed
 * once, as their copy, still standard and on its file's team. Each row shows
 * what a browser may read of it (the own collection's client projection, the
 * standard projection as it is). The view records what it read, so a hire, an
 * edit, a fork or a fire reaches its watchers with no topic named by the app.
 *
 * The client's handle is `rosterView` (`roster-view-ref.ts`), which holds no block.
 */
import { defineView, handler, type ViewDefinition } from "@flow-state-dev/core";
import type { BlockDefinition, ProjectedResourceCollectionRef, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { WorkerInstallation } from "./installation";
import { isCopyOf, withFileLocked } from "./copy-settings";
import { managesRoutines } from "../routines/manages-routines";
import { userSessionOf, userSessionSchema } from "./user-session";
import { STANDARD_WORKERS_RESOURCE, WORKERS_RESOURCE } from "./keys";

/** One worker on a user's roster, as the roster view answers it. */
const rosterEntrySchema = z.object({
  /** The worker's id: what `ensureWorkerSession({ worker })` takes. */
  id: z.string(),
  /** The flow it runs on, and the flow its sessions are created on. */
  flow: z.string(),
  /** Whether it is a standard worker (from the installation's files) rather than the user's own. */
  standard: z.boolean(),
  /** What it is for, or `null`. */
  description: z.string().nullable(),
  /**
   * Its display name, or `null` when it has none (a view shows its id): the
   * user's own row's `name`, else a standard worker's file's `name:`. Display
   * only; the id stays its address.
   */
  name: z.string().nullable(),
  /** Its team's display name, or `null` when the team has none or the worker has no team. */
  teamName: z.string().nullable(),
  /** For one of the user's own workers forked from a standard one: that worker's id. `null` otherwise. */
  forkedFrom: z.string().nullable(),
  /**
   * A standard worker the user has edited: the row read is their own copy of
   * it, under its id, until `WorkforceClient.reset`. `false` otherwise.
   */
  edited: z.boolean(),
  /**
   * The settings its flow shows (`showSettings` where the app registers the
   * flow), with the worker's values: a coding worker's `harness`, say. And
   * any worker's `delegates` and `delegatesExcept`, who it can hand work to.
   * Only the keys the worker sets.
   */
  settings: z.record(z.unknown()),
  /**
   * The names of the settings its flow shows (`showSettings`), set on this
   * worker or not: what an edit form can offer. Its flow may refuse any other.
   * `delegates` and `delegatesExcept` are every worker's, so they aren't named.
   */
  shownSettings: z.array(z.string()),
  /**
   * How to offer it to its user by default: `ongoing` (one long-lived
   * session), `as-needed` (a session for each piece of work) or `none` (leave
   * it out of a list of who to talk to). A default for the screen: any of them
   * still opens a session and answers a message. A worker that says nothing is
   * `as-needed`; one whose flow answers only inside a task is always `none`.
   */
  userSession: userSessionSchema,
  /**
   * Whether its worker flow gives it the tool that saves a routine and it runs
   * the turn that holds it (a coordinator on a fixed routing doesn't), so a screen
   * can offer routines only where asking for one works. It says nothing of
   * routines others keep for it: the user's, or the app's own.
   */
  managesRoutines: z.boolean()
});

/** One worker on a user's roster. */
export type RosterEntry = z.infer<typeof rosterEntrySchema>;

const rosterSchema = z.array(rosterEntrySchema);

/** The roster view, as {@link defineRosterView} builds it. Import as a type in client code. */
export type RosterView = ViewDefinition<BlockDefinition<z.ZodObject<Record<string, never>>, typeof rosterSchema>, "user">;

type StoredEntry = { path: string; state: Record<string, unknown> };
/** The worker collections {@link readRosterEntries} reads. */
export type RosterResources = {
  [WORKERS_RESOURCE]: Pick<ResourceCollectionRef, "list">;
  [STANDARD_WORKERS_RESOURCE]: Pick<ProjectedResourceCollectionRef, "list">;
};

const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * The roster view over `installation`'s worker collections. Install it in the
 * roster flow's `views`.
 */
export function defineRosterView(installation: WorkerInstallation): RosterView {
  return defineView({
    scope: "user",
    key: (entry) => entry.id,
    block: handler({
      name: "workforce-roster",
      inputSchema: z.object({}),
      outputSchema: rosterSchema,
      resources: rosterResources(installation),
      execute: async (_input, ctx) => readRosterEntries(ctx, installation)
    })
  });
}

// FIX-2725.
/** The worker collections a block that reads the roster declares. */
export function rosterResources(installation: WorkerInstallation) {
  return {
    [WORKERS_RESOURCE]: installation.resources[WORKERS_RESOURCE],
    [STANDARD_WORKERS_RESOURCE]: installation.resources[STANDARD_WORKERS_RESOURCE]
  };
}

/**
 * The running user's roster, as the roster view answers it, read through
 * `ctx`'s worker collections (a block that declares {@link rosterResources}).
 */
export async function readRosterEntries(
  { resources }: { resources: RosterResources },
  installation: WorkerInstallation
): Promise<z.infer<typeof rosterSchema>> {
  const project = installation.resources[WORKERS_RESOURCE].client.data;
  // The standard projection answers in pages: read every one.
  const everyStandard = async (): Promise<StoredEntry[]> => {
    const all: StoredEntry[] = [];
    for (let cursor: string | undefined, first = true; first || cursor !== undefined; first = false) {
      const page = await resources[STANDARD_WORKERS_RESOURCE].list(cursor !== undefined ? { cursor } : undefined);
      all.push(...page.items);
      cursor = page.nextCursor;
    }
    return all;
  };
  const byPath = (a: StoredEntry, b: StoredEntry) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const [ownEntriesStored, standardStored] = (await Promise.all([resources[WORKERS_RESOURCE].list(), everyStandard()])).map((entries) => [...entries].sort(byPath));
  const flows = installation.workerFlows();
  const entryOf = (stored: StoredEntry, data: Record<string, unknown>, isStandard: boolean): RosterEntry => {
    const id = stored.path.slice(stored.path.lastIndexOf("/") + 1);
    const flow = String(data.flow);
    const forkedFrom = isStandard ? null : textOrNull(data.forkedFrom);
    // The user's own value; else the file's, for a standard worker and for the user's copy of one.
    const own = isStandard ? {} : recordOf(stored.state.settings);
    const file = isStandard || isCopyOf(id, { forkedFrom }) ? installation.standardWorker(id)?.declared : undefined;
    return {
      id,
      flow,
      standard: isStandard,
      description: textOrNull(data.description),
      name: textOrNull(data.name),
      teamName: isStandard ? textOrNull(data.teamName) : null,
      forkedFrom,
      edited: false,
      settings: recordOf(data.settings),
      shownSettings: [...(flows[flow]?.showSettings ?? [])],
      userSession: userSessionOf(flows[flow]?.flow, own.userSession ?? file?.userSession),
      // Its flow's, and a coordinator's routing as its file locks it (FIX-3540).
      managesRoutines: managesRoutines(flows[flow]?.flow, file === undefined ? own : withFileLocked(own, file))
    };
  };
  const ownEntries = ownEntriesStored.map((stored) => entryOf(stored, recordOf(project(stored.state)), false));
  const copies = new Map(ownEntries.map((entry) => [entry.id, entry]));
  // A standard worker the user edited is listed once, as their copy:
  // still standard, on its file's team, read from their own stored.
  const standardEntries = standardStored.map((stored) => {
    const file = entryOf(stored, stored.state, true);
    const copy = copies.get(file.id);
    if (copy === undefined) return file;
    copies.delete(file.id);
    // What it may call is its file's, as a turn reads it (`COPY_FIELDS`), not what the copy stored.
    const settings = isCopyOf(file.id, copy) ? withFileLocked(copy.settings, file.settings) : copy.settings;
    return { ...copy, settings, standard: true, teamName: file.teamName, forkedFrom: null, edited: true };
  });
  return [...ownEntries.filter((entry) => copies.has(entry.id)), ...standardEntries];
}
