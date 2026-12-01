/**
 * `workerFlow`: a worker flow built on the installation that runs its workers.
 *
 * A worker flow declares its installation's session and resources, so it is
 * built with the installation in hand. An app that defines its flows beside
 * the installation passes them in `workerFlows` already built. A flow that
 * lives in its own file, under `workforce/flows/workers/` where `fsdev gen`
 * finds it, has no installation to import, so its module exports a builder
 * instead, and the installation builds it, once, with itself:
 *
 * ```ts
 * // workforce/flows/workers/desk-clerk.ts
 * export default workerFlow((installation) =>
 *   defineFlow({
 *     kind: "desk-clerk",
 *     session: installation.session(),
 *     resources: { ...installation.resources },
 *     ...
 *   })
 * );
 * ```
 */
import type { WorkerInstallation } from "./installation";
import type { WorkerRole } from "../worker-roles";

const BUILDER = Symbol.for("flow-state-dev/workforce/worker-flow");

/** A worker flow waiting for its installation. See {@link workerFlow}. */
export interface WorkerFlowBuilder {
  readonly [BUILDER]: true;
  /** Builds the flow on the installation that runs its workers. Called once per installation. */
  readonly build: (installation: WorkerInstallation) => unknown;
  /** Whether the app keeps the flow for the workers its files define. */
  readonly standardOnly: boolean;
  /**
   * The roles the flow declares, beside every worker's door; `undefined` when
   * the builder names none, so a built-in flow it builds keeps its own.
   */
  readonly roles: readonly WorkerRole[] | undefined;
  /** The flow's settings a user may see on the roster; empty when it names none. */
  readonly showSettings: readonly string[];
  /** Settings the flow no longer takes: a stored worker that set one reads without it, and a hire or an edit naming one is refused. */
  readonly retiredSettings: readonly string[];
  /** What a save of a user's own worker on the flow writes for its settings; `undefined` when it writes them as given. */
  readonly settingsOnSave: SettingsOnSave | undefined;
}

/**
 * What a save of a user's own worker on a flow (its hire, and each edit of
 * it) writes for the settings the save would store: the flow's own settings
 * those imply, such as a coder's lock on the harness it names. Checked as the
 * save's own: against the flow's schema, for a credential, and for a model the
 * app doesn't run workers on. A standard worker's copy is never rewritten.
 */
export type SettingsOnSave = (settings: Readonly<Record<string, unknown>>) => Record<string, unknown>;

/**
 * Declare a worker flow built on its installation.
 *
 * @param build Builds the flow (`defineFlow({ ..., session: installation.session() })`).
 * @param options `standardOnly` keeps the flow for the workers the app's files define.
 *   `roles` declares what it does beside taking a user's message on `respond`:
 *   `contributor` (takes tasks on `work`, from `workerTaskEntry`) and
 *   `manager` (runs its delegation board on `dispatch`, from
 *   `defineSessionBoard`). The hire checks each role's entries, and refuses a
 *   role's piece on a flow that doesn't declare it. `showSettings` names the
 *   flow's settings a user may see on the roster. `retiredSettings` names
 *   settings it no longer takes: a stored worker that set one reads without
 *   it, and a hire or an edit naming one is refused. `settingsOnSave` is what
 *   a save of a user's own worker writes for its settings. Whether its tasks need a
 *   project is its `work` entry's `inputSchema` (`taskInputSchema(schema, { project })`).
 * @returns An entry for `createWorkerInstallation({ workerFlows })`, and for
 *   the `workerFlows` map `fsdev gen` writes.
 */
export function workerFlow(
  build: (installation: WorkerInstallation) => unknown,
  options: {
    standardOnly?: boolean;
    roles?: readonly WorkerRole[];
    showSettings?: readonly string[];
    retiredSettings?: readonly string[];
    settingsOnSave?: SettingsOnSave;
  } = {}
): WorkerFlowBuilder {
  // FIX-2894; BP-030: a removed option is refused by name, never ignored.
  if (Object.hasOwn(options, "needsProject")) throw needsProjectRemoved("workerFlow(...)");
  return {
    [BUILDER]: true,
    build,
    standardOnly: options.standardOnly === true,
    roles: options.roles === undefined ? undefined : [...options.roles],
    showSettings: [...(options.showSettings ?? [])],
    retiredSettings: [...(options.retiredSettings ?? [])],
    settingsOnSave: options.settingsOnSave
  };
}

// FIX-2894.
/** The refusal for the removed `needsProject` option: the requirement moved onto the flow's `work` entry. */
export function needsProjectRemoved(where: string): Error {
  return new Error(
    `${where}: \`needsProject\` is gone. Declare it on the flow's work entry: ` +
      `workerTaskEntry({ ..., inputSchema: taskInputSchema(schema, { project: "required" }) }).`
  );
}

/** Whether a `workerFlows` entry is a {@link workerFlow} builder. */
export function isWorkerFlowBuilder(entry: unknown): entry is WorkerFlowBuilder {
  return typeof entry === "object" && entry !== null && (entry as Record<symbol, unknown>)[BUILDER] === true;
}
