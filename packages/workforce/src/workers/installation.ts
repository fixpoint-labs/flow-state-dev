/**
 * The worker model's one module: what a session's worker is, checked when the
 * session is created (S5), and loaded with its configuration on every turn
 * (S6), with the documents it may reach (S8).
 *
 * A worker is data: a row in its owner's user scope, or a standard worker the
 * installation's files declare. The flow it names runs as one registered copy
 * shared by every worker that names it. A session names its worker once, in a
 * readonly session-state field, `workerId`, and the flow's create check
 * confirms it there: the worker is the creating user's own or a standard one,
 * and it runs on this flow. Nothing changes the field afterwards, and no turn
 * names a worker.
 *
 * Callers reach one narrow interface. The create check, `resolveWorker` for a
 * turn, and the session declaration a worker flow spreads in. None of them
 * touches the worker entry, the name resolution or the refusal rules, which
 * live here.
 *
 * Every refusal names why and changes nothing: a refused create writes no
 * session, and a refused turn leaves the row and the session for a fix.
 */
import { SESSION_HOOK_FILLS, SESSION_REQUEST_END_HOOK, type SessionHookFills } from "@flow-state-dev/core/internal";
import type { HookSlotFill } from "@flow-state-dev/core";
import { workforceOwnFills } from "./own-fills";
import type {
  BlockContext,
  FlowInstance,
  ResourceCollectionRef,
  SessionCreateCheck,
  SessionCreateCheckInput,
  SessionCreateCheckResult,
  SessionLabel,
  InitialSkill
} from "@flow-state-dev/core/types";
import type {
  SessionRequestEndHook
} from "@flow-state-dev/core/internal";
import type { DeclaredResources, ResourceVisibilityRule } from "@flow-state-dev/core";
import { z } from "zod";
import { workerSessionStateSchema } from "./session-state";
import { AGENT_FLOW, defineAgentWorkerFlow } from "../agent-worker-flow";
import {
  hireRefusalReasons,
  mintWorkers,
  resolveWorkerFlows,
  standardOnlyReason,
  type HireOptions,
  type ResolvedWorkerFlow,
  type WorkerFlowEntry
} from "../hire";
import { isWorkerFlowBuilder, type WorkerFlowBuilder } from "./worker-flow";
import { takesTasks } from "../worker-roles";
import type { PackageManifest, WorkerManifest } from "../manifest";
import { taskChainSchema } from "../conversation-board/chain";
import { serverFieldsStamp } from "../conversation-board/held-task";
import { settleRefusedSession } from "../conversation-board/refused-session";
import { reportRefusedFailures } from "../error-reporter/refused-failures";
import { payMessageDebts } from "../messages/delivery";
import { recheckRecipient } from "../messages/send-message";
import { SESSION_BOARD_SERVER_OWNED, workerMessageStateShape } from "../conversation-board/worker-task-board";
import { delegateStateShape } from "../delegates/delegate-list";
import { conversationBoardStateShape } from "../conversation-board/task-settled";
import { criteriaOfState, deriveWorkerSessionId, isDerivedWorkerSessionId } from "./derive-session-id";
import {
  FILING_FLOW_STATE_KEY,
  FILING_WORKER_STATE_KEY,
  FILING_PROJECT_STATE_KEY,
  FILING_SESSION_STATE_KEY,
  FILING_WORKSTREAM_STATE_KEY,
  MESSAGE_BOARD_STATE_KEY,
  PROJECT_STATE_KEY,
  STANDARD_WORKERS_RESOURCE,
  TASK_CHAIN_STATE_KEY,
  TASK_FLOW_STATE_KEY,
  TASK_ID_STATE_KEY,
  TASK_TITLE_STATE_KEY,
  WORKERS_RESOURCE,
  WORKER_ID_STATE_KEY,
  WORKER_NAME_STATE_KEY,
  WORKSTREAM_STATE_KEY,
  WORK_PROJECT_STATE_KEY
} from "./keys";
import { COORDINATOR_FLOW } from "../coordinator/coordinator-keys";
import { PRIVATE_PROJECTS_RESOURCE, PROJECTS_RESOURCE } from "../projects/collections";
import {
  PRIVATE_WORKSTREAMS_RESOURCE,
  WORKSTREAM_RESOURCES,
  WORKSTREAMS_RESOURCE,
  workstreamEntryKey,
  workstreamsAccessor
} from "../projects/workstream-collections";
import { parseProjectRef, parseWorkstreamRef } from "../projects/workstream-ref";
import { defineStandardWorkerCollection, standardWorkerFlow, workerDisplayName } from "./standard-workers";
import { isCopyOf, settingsOfCopy } from "./copy-settings";
import { collectionAt } from "../declared-collection";
import { composedInstructions, instructionsOf } from "./worker-instructions";
import { defineWorkerCollection, parseWorkerResourceState, type WorkerResourceState } from "./worker-row";
import { grantedAccessOf, markVerifiedWorker, type GrantedAccess } from "./verified-worker";
import { ALL_DELEGATES } from "../delegates/delegate-keys";
import { WORKER_USAGE_RESOURCE, workerSpendHook, workerUsageCollection } from "./worker-usage";
import { routineResourcesOf, type RoutineResources } from "../routines/routine-resources";
import { withSessionFields, type SessionFields } from "./session-fields";
import { noteTaskInputSource, registerTaskDoor, registerTaskInputSource, type TaskInputSource } from "../task-input/checked-ledger";
import { conversationTaskDoorOf, taskEntryNameOf } from "../worker-task-entry";
import { declarationOfFlow } from "../task-input/declaration";

export { verifiedWorkerOf } from "./verified-worker";

/** What an installation is built from: its files, its worker flows, and what its workers may name. */
export interface WorkerInstallationOptions {
  /**
   * The workers the installation's files declare (`readWorkforce(...)`'s
   * roster). Each is a standard worker: every user has it, and nobody can
   * change it at run time.
   */
  standardWorkers?: readonly WorkerManifest[];
  /**
   * The worker flows, by name, as `hireWorkforce` takes them. A function is
   * read when first needed, so a worker flow defined with this installation's
   * `session` and `resources` can be handed back to it.
   */
  workerFlows?: HireOptions["workerFlows"] | (() => HireOptions["workerFlows"]);
  /** The blocks each standard worker's own folders register (`fsdev gen`'s `workerBlocks`). */
  workerBlocks?: HireOptions["workerBlocks"];
  /** The blocks each package carries (`fsdev gen`'s `packageBlocks`). */
  packageBlocks?: HireOptions["packageBlocks"];
  /** The documents a worker may be granted (`resourcesFromDocs(...)`). */
  documents?: DeclaredResources;
  /** The references a worker may reach (`referencesFromDocs(...)`). */
  references?: DeclaredResources;
  /**
   * The skills a user's own worker may name, resolved by name on each turn.
   * Omitted, every skill a standard worker can see, by name, the first
   * standard worker in id order winning a name two of them hold.
   */
  skills?: readonly InitialSkill[];
  /** The packages a user's own worker may hold by name (the org's library). */
  packages?: readonly PackageManifest[];
  /**
   * The standard worker every user's project coordinator runs as: a standard
   * worker on the `coordinator` flow. A session linked to a project
   * (`projectId`) is a session of this worker, one per user per project.
   * Omitted, no session links to a project.
   */
  projectCoordinator?: string;
  /**
   * The app's session fields, a schema and a `written` each, by name ({@link SessionFields}):
   * declared on every worker flow's session through {@link WorkerInstallation.session},
   * written by the server only: at open, by each turn for a turn field, and at each hand-over for an open one. Omitted, none.
   */
  sessionFields?: SessionFields;
  /**
   * What other kits and the app put in the workforce kit's `hooks` slot, as
   * the slot merged them. {@link WorkerInstallation.session} carries them into
   * every worker flow after Workforce's own fills (`./own-fills`). Omitted, none.
   */
  hookFills?: readonly HookSlotFill[];
}

/**
 * The slice of a block's context a turn's worker is loaded from: the
 * session's state, and the resources the block declares. Any block's context
 * satisfies it.
 */
export type WorkerTurnContext = {
  readonly session: { readonly state: unknown };
  readonly resources: unknown;
};

/** Whether `ctx` is a running block's whole context, not only the slice a worker is loaded from. */
function isBlockContext(ctx: WorkerTurnContext): ctx is WorkerTurnContext & BlockContext {
  const session = ctx.session as { readonly identity?: { readonly id?: unknown } };
  return typeof session.identity?.id === "string" && typeof (ctx as { readonly emit?: unknown }).emit === "object";
}

/** The worker a turn runs as, with what it runs with. */
export interface ResolvedWorker {
  /** The worker's id: a row on the user's roster, or a standard worker's id. */
  id: string;
  /** Whether it is a standard worker (from the files) rather than one of the user's own. */
  standard: boolean;
  /** The flow it runs on, which is the running flow. */
  flow: string;
  /** Its description, or `null`. */
  description: string | null;
  /**
   * Its configuration, as the flow's own `configSchema` parsed it: the
   * worker's settings, its instructions, and its tools, skills and packages
   * resolved against what the installation registers. Read this, never
   * `ctx.flow.config`, which the shared copy holds once for every worker.
   */
  config: Readonly<Record<string, unknown>>;
  /**
   * Whether the worker reaches the flow's resource under `accessor` on this
   * turn: its document grants and the reference wall, applied per turn on the
   * flow's one copy. A resource that isn't a document or a reference is
   * always reached.
   */
  reaches(accessor: string): boolean;
}

/** The two ways an installation's documents and references are handed to a worker flow. */
export interface WorkerGrants {
  /**
   * Every document and reference a worker may be granted, by accessor. A
   * worker flow whose model reaches documents declares them all in its
   * `resources`, and sets {@link resourceVisibility} so each turn's model
   * reaches only its worker's.
   */
  readonly documents: DeclaredResources;
  /**
   * The flow's `resourceVisibility`: on each turn, a granted document is
   * visible to the model's resource tools when the worker `resolveWorker`
   * loaded on this turn reaches it, read-only when its grant is, and hidden
   * otherwise, including on a turn that loaded no worker. Every other resource
   * is visible.
   */
  readonly resourceVisibility: ResourceVisibilityRule;
}

/**
 * A worker on a user's roster, as {@link WorkerInstallation.rosterWorker}
 * reads it: enough to tell whether it is theirs and what it runs on, without
 * loading its configuration.
 */
export interface RosterWorker {
  /** The worker's id. */
  id: string;
  /** Whether it is a standard worker (from the files) rather than one of the user's own. */
  standard: boolean;
  /** The flow it names. */
  flow: string;
  /** Its description, or `null`. */
  description: string | null;
  /** Its display name: its row's `name`, or its file's `name:`; `null` when it has none. */
  name: string | null;
  /** Its team's display name, its `TEAM.md` `name:`, or `null` when it has none or no team. */
  teamName: string | null;
  // FIX-2081 D2.
  /**
   * The delegates its configuration lists (`delegates:`), by worker id; empty
   * when it lists none. `"all"` when its file says `delegates: all`: the
   * whole roster, read when it is used.
   */
  delegates: readonly string[] | typeof ALL_DELEGATES;
  /** Why it can't run, when its row can't be read or names a flow kept for standard workers. */
  problem?: string;
}

/**
 * Thrown when a turn can't run as the session's worker: it was fired, now
 * names another flow, names something the installation no longer registers,
 * or runs on a flow kept for standard workers. The row and the session stay
 * for a fix. Its `code` tells the engine the refusal is for good, so the wake
 * that started the turn is cleared rather than fired again. The session
 * settles what its board owes it, and lets its wake go, before this is thrown
 * (`../conversation-board/refused-session`).
 */
export class WorkerTurnRefusedError extends Error {
  readonly code = "worker-turn-refused";
  /** Whether the session's worker was fired: its row is gone from the roster. */
  readonly fired: boolean;

  constructor(
    readonly workerId: string | undefined,
    message: string,
    options: { readonly fired?: boolean } = {}
  ) {
    super(message);
    this.name = "WorkerTurnRefusedError";
    this.fired = options.fired === true;
  }
}

/** The session-state fields every worker flow declares: readonly birth fields, and the server-owned routed-from. */
export type WorkerSessionStateShape = typeof workerSessionStateSchema.shape;

/** The installation's worker model. Build it once, at boot. */
export interface WorkerInstallation extends WorkerGrants {
  /**
   * The two worker collections, the user's own workers and the standard ones
   * projected from the files, and the workstream entries the create check
   * reads a workstream session's link from, and the `worker-usage` records
   * every request's spend is added to, and the user's routine collections,
   * which a worker's request seeds the app's declared routines into. A worker
   * flow spreads them into its `resources`, and so does every block that calls
   * {@link resolveWorker} or writes a worker.
   */
  readonly resources: RoutineResources & {
    readonly [WORKERS_RESOURCE]: ReturnType<typeof defineWorkerCollection>;
    readonly [STANDARD_WORKERS_RESOURCE]: ReturnType<typeof defineStandardWorkerCollection>;
    readonly [WORKSTREAMS_RESOURCE]: (typeof WORKSTREAM_RESOURCES)[typeof WORKSTREAMS_RESOURCE];
    readonly [PRIVATE_WORKSTREAMS_RESOURCE]: (typeof WORKSTREAM_RESOURCES)[typeof PRIVATE_WORKSTREAMS_RESOURCE];
    readonly [WORKER_USAGE_RESOURCE]: typeof workerUsageCollection;
  };
  /**
   * The session-state fields a worker flow declares, readonly: spread them
   * into the flow's session `stateSchema`, beside the flow's own fields.
   * `workerId` names the session's worker; `filingSessionId`, when a
   * coordinator's delivery set it, names the conversation it was opened for;
   * `workstreamId`, when a workstream's open set it, names the workstream the
   * session leads; `taskId`, when a conversation's board handed a task over,
   * names the task the session works, `filingWorkstreamId` the workstream
   * it was filed from, and `filingProjectId` the project; `projectId`, on a
   * project coordinator's session, names its project; `workProjectId`, on a
   * user's own conversation, names the project they set it to work in
   * (not readonly: the work-project action writes and replaces it).
   */
  readonly sessionStateShape: WorkerSessionStateShape;
  /**
   * The app's session fields ({@link WorkerInstallationOptions.sessionFields}):
   * {@link session} declares them on every worker flow, and each hand-over
   * carries the filer's open values down. Empty when the app declares none.
   */
  readonly sessionFields: SessionFields;
  /** The create check a worker flow declares as `session.createCheck`. */
  readonly createCheck: SessionCreateCheck;
  /**
   * A worker flow's `session` declaration: {@link sessionStateShape}, the
   * state every worker's `onMessageReceived` keeps, the task board's, and `extraShape` as its
   * `stateSchema`, {@link createCheck}, and as
   * `serverOwned` the delegate and board fields only the server writes
   * ({@link SESSION_BOARD_SERVER_OWNED}, which carries `workProjectId` too). A flow without those fields still refuses a
   * create that seeds one, by name, rather than dropping it. `workProjectId` is exposed to the
   * session read too, so a screen shows the project a conversation works in. The app's
   * {@link sessionFields} join the schema, `serverOwned` and the session read. Its `label` names a
   * session by its worker, and its task when it has one. It also carries,
   * under framework-only symbols, the request-end hook that adds every
   * request's spend to the worker's usage record (`worker-usage`), and the
   * workforce kit's hook fills (Workforce's own, then its `hooks` slot's),
   * which `defineFlow` resolves with the flow's own.
   */
  session<TShape extends z.ZodRawShape = Record<never, never>>(
    extraShape?: TShape
  ): {
    stateSchema: z.ZodObject<WorkerSessionStateShape & TShape>;
    createCheck: SessionCreateCheck;
    serverOwned: readonly string[];
    client: { expose: readonly string[] };
    label: SessionLabel;
    [SESSION_REQUEST_END_HOOK]: SessionRequestEndHook;
    [SESSION_HOOK_FILLS]: SessionHookFills;
  };
  /**
   * The worker this turn runs as, loaded now: the session's worker read from
   * the user's roster or the standard workers, with its configuration
   * resolved. Call it on every turn of a worker flow: in the flow's
   * `request.hooks.requestStarted`, which runs again when a request resumes, or in the
   * block that reads the worker. Not in an earlier step of the turn: a
   * resumed request reuses a finished step's recorded output without running
   * it, so the worker it loaded is gone on the resumed run.
   *
   * @param ctx The block's context. The block must declare {@link resources}.
   * @param flowKind The running flow's name.
   * @throws WorkerTurnRefusedError when the turn can't run as the worker.
   */
  resolveWorker(ctx: WorkerTurnContext, flowKind: string): Promise<ResolvedWorker>;
  /**
   * The worker `workerId` names on the session user's roster, read by id
   * now: one of their own (read at their scope, so another user's is simply
   * not there) or a standard one. `undefined` when the user has no such
   * worker, which is also the answer for another user's.
   *
   * Answers "is it yours", not "may it run": nothing is minted.
   *
   * @param ctx The block's context. The block must declare {@link resources}.
   */
  rosterWorker(ctx: WorkerTurnContext, workerId: string): Promise<RosterWorker | undefined>;
  /**
   * The session user's whole roster, read now: their own workers (one list of
   * their worker collection) and every standard worker, by id order. A
   * standard worker of the same id as one of theirs is theirs: a hire can't
   * take a standard id, so this only matters for a row written by hand.
   *
   * @param ctx The block's context. The block must declare {@link resources}.
   */
  roster(ctx: WorkerTurnContext): Promise<RosterWorker[]>;
  /** A standard worker by id, or `undefined`. */
  standardWorker(id: string): WorkerManifest | undefined;
  /** Every standard worker, by id order. */
  standardWorkers(): readonly WorkerManifest[];
  /** The worker flows, resolved: each one's flow and whether it is kept for standard workers. */
  workerFlows(): Record<string, ResolvedWorkerFlow>;
  /**
   * The standard worker every user's project coordinator runs as, and the
   * flow it runs on, or `undefined` when the installation names none.
   */
  projectCoordinator(): { readonly worker: string; readonly flow: string } | undefined;
  /**
   * Check a worker's configuration as its flow would on a turn, without
   * running anything: the same resolution and the same refusals. Used by
   * hire, fork and edit before they write.
   *
   * @returns The reasons it would be refused; empty when it would run.
   */
  configurationProblems(id: string, row: WorkerResourceState): string[];
  /**
   * Check every standard worker the same way, as its file declares it. Used by
   * `hireWorkforce`, which refuses to register anything while one would be
   * refused on its first turn.
   *
   * @returns Each refusal, prefixed with the worker's id; empty when every one would run.
   */
  standardWorkerProblems(): string[];
}

/** The worker ids a configuration's `delegates:` lists, `"all"` for the whole roster, or none. */
function declaredDelegates(declared: Readonly<Record<string, unknown>>): string[] | typeof ALL_DELEGATES {
  const listed = declared.delegates;
  if (listed === ALL_DELEGATES) return ALL_DELEGATES;
  return Array.isArray(listed) ? listed.filter((name): name is string => typeof name === "string") : [];
}

// BP-034.
/**
 * The settings a row hands its flow: its own settings, keyed as a `WORKER.md`
 * frontmatter. When the row is the user's copy of the standard worker `file`,
 * the file's locked fields (`COPY_FIELDS`: its grants) replace whatever the
 * row stores (`settingsOfCopy`). A setting its flow retired is left out, so a
 * worker stored before it was retired still runs.
 */
function declaredOf(row: WorkerResourceState, retired: readonly string[], file?: WorkerManifest): Record<string, unknown> {
  const declared: Record<string, unknown> = { ...settingsOfCopy(row, file), flow: row.flow };
  for (const key of retired) delete declared[key];
  delete declared.description;
  return declared;
}

/**
 * A worker's problems as one clause for a sentence the caller ends: each
 * problem's own closing full stop dropped (a flow's refusal is a whole
 * sentence), joined with "; ". Every sentence that names a worker's problems
 * goes through here, so none ends on a doubled stop.
 */
export function problemsClause(problems: readonly string[]): string {
  return problems.map((problem) => problem.replace(/\.$/, "")).join("; ");
}

/**
 * Build the installation's worker model.
 *
 * Refuses a standard worker whose file names no flow, or names one the
 * installation doesn't run, two standard workers under one id, and a standard
 * worker whose `delegates:` names a worker that isn't standard: every user has
 * a standard worker, so its defaults can name only what every user has too.
 */
export function createWorkerInstallation(options: WorkerInstallationOptions = {}): WorkerInstallation {
  const standard = new Map<string, WorkerManifest>();
  for (const manifest of options.standardWorkers ?? []) {
    if (standard.has(manifest.id)) {
      throw new Error(`createWorkerInstallation: standard worker "${manifest.id}" is declared twice.`);
    }
    if (standardWorkerFlow(manifest, AGENT_FLOW) === undefined) {
      throw new Error(
        `createWorkerInstallation: standard worker "${manifest.id}" declares a \`flow:\` that names no flow.`
      );
    }
    standard.set(manifest.id, manifest);
  }
  for (const manifest of standard.values()) {
    const delegates = manifest.declared.delegates;
    if (!Array.isArray(delegates)) continue;
    const unknown = delegates.filter((name) => typeof name !== "string" || !standard.has(name));
    if (unknown.length > 0) {
      throw new Error(
        `createWorkerInstallation: standard worker "${manifest.id}" names ` +
          `${unknown.map((name) => JSON.stringify(name)).join(", ")} in \`delegates:\`, which ` +
          `${unknown.length === 1 ? "isn't a standard worker" : "aren't standard workers"}. ` +
          `A standard worker's delegates must be standard workers too.`
      );
    }
  }

  const projectCoordinator = options.projectCoordinator;
  const sessionFields: SessionFields = Object.freeze({ ...(options.sessionFields ?? {}) });
  if (projectCoordinator !== undefined) {
    const manifest = standard.get(projectCoordinator);
    if (manifest === undefined) {
      throw new Error(
        `createWorkerInstallation: the project coordinator "${projectCoordinator}" isn't a standard worker. ` +
          `Name one the installation's files declare.`
      );
    }
    if (standardWorkerFlow(manifest, AGENT_FLOW) !== COORDINATOR_FLOW) {
      throw new Error(
        `createWorkerInstallation: the project coordinator "${projectCoordinator}" runs on flow ` +
          `"${standardWorkerFlow(manifest, AGENT_FLOW)}"; a project coordinator runs on "${COORDINATOR_FLOW}".`
      );
    }
  }

  // The built-in `agent`, bound to this installation, unless the app passes
  // its own: built on first use, once, so every turn checks its workers
  // against the one copy `hireWorkforce` registers.
  let boundAgent: unknown;
  // A `workerFlow(...)` builder, built on this installation once.
  const built = new Map<WorkerFlowBuilder, WorkerFlowEntry>();
  const buildOf = (entry: WorkerFlowEntry): WorkerFlowEntry => {
    if (!isWorkerFlowBuilder(entry)) return entry;
    let flow = built.get(entry);
    if (flow === undefined) {
      flow = {
        flow: entry.build(installation) as never,
        standardOnly: entry.standardOnly,
        ...(entry.roles === undefined ? {} : { roles: entry.roles }),
        showSettings: entry.showSettings,
        retiredSettings: entry.retiredSettings,
        ...(entry.settingsOnSave === undefined ? {} : { settingsOnSave: entry.settingsOnSave })
      };
      built.set(entry, flow);
    }
    return flow;
  };
  const workerFlowsOption = (): HireOptions["workerFlows"] => {
    const read = typeof options.workerFlows === "function" ? options.workerFlows() : options.workerFlows;
    const given =
      read === undefined ? undefined : Object.fromEntries(Object.entries(read).map(([flow, entry]) => [flow, buildOf(entry)]));
    if (given !== undefined && Object.hasOwn(given, AGENT_FLOW)) return given;
    boundAgent ??= defineAgentWorkerFlow({ installation });
    return { [AGENT_FLOW]: boundAgent as never, ...given };
  };
  /** The standard worker `stored` is the user's copy of, under `id`, or `undefined` for a worker of their own. */
  const copiedFile = (id: string, stored: WorkerResourceState): WorkerManifest | undefined =>
    isCopyOf(id, stored) ? standard.get(id) : undefined;
  // FIX-2894.
  /**
   * What a task's input is checked against, for this installation: each
   * flow's declaration, and a worker's flow and declared configuration (its
   * row's settings, or its file's front matter, marked `fromFile`), read now. Registered, so a
   * raw ledger handle in one of its sessions checks what it files.
   */
  const taskInputSource: TaskInputSource = {
    declarationOf: (flow) => (Object.hasOwn(workerFlows(), flow) ? declarationOfFlow(workerFlows()[flow]!.flow) : undefined),
    workerOf: async (ctx, id) => {
      const found = lookupWorker(id, (await workerCollection(ctx as WorkerTurnContext, "taskInputSchema").getOptional(id))?.state);
      if (found.found === "own") return { flow: found.flow, config: declaredOf(found.row, retiredOf(found.flow), copiedFile(id, found.row)) };
      if (found.found === "standard") return { flow: found.flow, config: found.manifest.declared, fromFile: true };
      return undefined;
    },
    serverStamp: (ctx) => serverFieldsStamp(ctx, sessionFields)
  };
  // BP-034.
  /** The settings `flow` retired, which a stored row is read without. */
  const retiredOf = (flow: string): readonly string[] => (Object.hasOwn(workerFlows(), flow) ? workerFlows()[flow]!.retiredSettings : []);
  let resolvedFlows: Record<string, ResolvedWorkerFlow> | undefined;
  const workerFlows = (): Record<string, ResolvedWorkerFlow> => {
    if (resolvedFlows === undefined) {
      resolvedFlows = resolveWorkerFlows(workerFlowsOption());
      // Each flow's `onTaskReceived` door names this installation and the flow, so a claim behind it knows the flow it
      // runs on (FIX-2894). A hire that is refused gives them up (`hireWorkforce`).
      // A door names exactly one flow, which the claim's authority check reads: one `workerTaskEntry(...)`
      // reused by two flows is refused, by name.
      const flowOfDoor = new Map<object, string>();
      for (const [name, { flow }] of Object.entries(resolvedFlows)) {
        const door = conversationTaskDoorOf(flow);
        if (door === undefined) continue;
        const first = flowOfDoor.get(door);
        if (first !== undefined) {
          resolvedFlows = undefined;
          const entry = taskEntryNameOf(door);
          throw new Error(
            `workerTaskEntry${entry === undefined ? "" : ` "${entry}"`} is used by two flows ("${first}", "${name}"): give each flow its own entry.`
          );
        }
        flowOfDoor.set(door, name);
      }
      for (const [door, name] of flowOfDoor) registerTaskDoor(door, taskInputSource, name);
      // Frozen, so no flow joins the record after the scan above: a door is checked once, and names one flow.
      Object.freeze(resolvedFlows);
    }
    return resolvedFlows;
  };

  // The settings a user sees on a worker's roster row: the ones its flow's
  // registration names, read when a row is, since the flows are read lazily.
  const shownSettings = (flow: string): readonly string[] =>
    Object.hasOwn(workerFlows(), flow) ? workerFlows()[flow]!.showSettings : [];

  const skillCatalog = new Map<string, InitialSkill>();
  if (options.skills !== undefined) {
    for (const skill of options.skills) skillCatalog.set(skill.name, skill);
  } else {
    for (const manifest of [...standard.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      for (const skill of manifest.skills ?? []) {
        if (!skillCatalog.has(skill.name)) skillCatalog.set(skill.name, skill);
      }
    }
  }

  // The routine collections join once the installation exists: their indexes are read through it.
  const resources = {
    [WORKERS_RESOURCE]: defineWorkerCollection(shownSettings),
    [STANDARD_WORKERS_RESOURCE]: defineStandardWorkerCollection(() => standard, AGENT_FLOW, shownSettings),
    ...WORKSTREAM_RESOURCES,
    [WORKER_USAGE_RESOURCE]: workerUsageCollection
  } as WorkerInstallation["resources"];

  const sessionStateShape = { ...workerSessionStateSchema.shape };

  /** Every resource a worker may be granted: the documents and the references. */
  const documents: DeclaredResources = Object.freeze({ ...(options.documents ?? {}), ...(options.references ?? {}) });

  /**
   * What `hireWorkforce` would refuse this worker for, or the instance it
   * would mint. Nothing is registered: the instance is read and dropped.
   *
   * Reusing the hire on every turn is deliberate: one path decides what a
   * worker runs with, so a save, a hire and a turn refuse the same things in
   * the same words. It costs about 0.13 ms a turn against about 10 ms for a
   * turn with no model (in-memory stores), so it isn't cached.
   */
  const mint = (
    manifest: WorkerManifest
  ): { ok: true; worker: FlowInstance } | { ok: false; problems: string[] } => {
    try {
      const [worker] = mintWorkers([manifest], {
        workerFlows: workerFlowsOption(),
        ...(options.workerBlocks !== undefined ? { workerBlocks: options.workerBlocks } : {}),
        ...(options.packageBlocks !== undefined ? { packageBlocks: options.packageBlocks } : {}),
        ...(options.documents !== undefined ? { documents: options.documents } : {}),
        ...(options.references !== undefined ? { references: options.references } : {})
      });
      return { ok: true, worker: worker! };
    } catch (error) {
      return { ok: false, problems: hireRefusalReasons(error, manifest.id) };
    }
  };

  /**
   * A user's row as the record a hire mints from, or the skills it names that
   * nothing registers. The last refusal names the skills that are registered,
   * so a hire can be made again with one of them, or with none.
   */
  const manifestOfRow = (
    id: string,
    row: WorkerResourceState
  ): { ok: true; manifest: WorkerManifest } | { ok: false; problems: string[] } => {
    // The user's copy of a standard worker keeps its file's reach: its own
    // skills by name, where two workers' skills share one, and its packages.
    const file = copiedFile(id, row);
    const ownSkills = new Map((file?.skills ?? []).map((skill) => [skill.name, skill]));
    const skillOf = (name: string) => ownSkills.get(name) ?? skillCatalog.get(name);
    const teamInstructions = file === undefined ? row.teamInstructions : (file.teamInstructions ?? null);
    const missing = row.skills.filter((name) => skillOf(name) === undefined);
    if (missing.length > 0) {
      const registered = [...skillCatalog.keys()].sort().map((name) => `"${name}"`);
      const known = registered.length === 0 ? "It registers no skills" : `Skills it registers: ${registered.join(", ")}`;
      return {
        ok: false,
        problems: missing.map(
          (name, index) =>
            `names skill "${name}", which this installation doesn't register. Remove it, or register it` +
            (index === missing.length - 1 ? `. ${known}` : "")
        )
      };
    }
    return {
      ok: true,
      manifest: {
        id,
        declared: declaredOf(row, retiredOf(row.flow), file),
        // A standard worker's copy runs on its file's core instructions and
        // team text, with the user's additions after them.
        body: composedInstructions(instructionsOf(row, file)) ?? "",
        skills: row.skills.map((name) => skillOf(name)!),
        ...(teamInstructions !== null ? { teamInstructions } : {}),
        packages: [...(file?.packages ?? options.packages ?? [])]
      }
    };
  };

  /**
   * Which worker an id names, from its stored row (read at the caller's own
   * scope) or the standard workers: the caller's own row first, since a hire
   * can't take a standard worker's id. The create check and a turn word what
   * they find differently, so each keeps its own refusals.
   */
  const lookupWorker = (
    workerId: string,
    stored: unknown
  ):
    | { found: "own"; row: WorkerResourceState; flow: string; standardOnly: boolean }
    | { found: "standard"; manifest: WorkerManifest; flow: string }
    | { found: "unreadable"; problem: string }
    | { found: "none" } => {
    if (stored !== undefined) {
      const parsed = parseWorkerResourceState(stored);
      if ("problem" in parsed) return { found: "unreadable", problem: parsed.problem };
      const flow = parsed.worker.flow;
      return { found: "own", row: parsed.worker, flow, standardOnly: workerFlows()[flow]?.standardOnly === true };
    }
    const file = standard.get(workerId);
    if (file === undefined) return { found: "none" };
    return { found: "standard", manifest: file, flow: standardWorkerFlow(file, AGENT_FLOW)! };
  };

  const configurationProblems = (id: string, row: WorkerResourceState): string[] => {
    const flows = workerFlows();
    const entry = Object.hasOwn(flows, row.flow) ? flows[row.flow] : undefined;
    if (entry === undefined) {
      const known = Object.keys(flows).sort().map((name) => `"${name}"`).join(", ");
      return [`names flow "${row.flow}", which isn't a worker flow here. Worker flows: ${known}`];
    }
    if (entry.standardOnly) return [standardOnlyReason(row.flow, false)];
    const built = manifestOfRow(id, row);
    if (!built.ok) return built.problems;
    const minted = mint(built.manifest);
    return minted.ok ? [] : minted.problems;
  };

  // A standard worker with `delegates: all` passes here, and reaches the
  // user's own workers too: `all` is the user's whole roster, not the files'.
  const standardWorkerProblems = (): string[] =>
    [...standard.values()].flatMap((manifest) => {
      const minted = mint(manifest);
      const problems = minted.ok ? [] : minted.problems.map((problem) => `worker "${manifest.id}" — ${problem}`);
      const noTaker = noTakerProblem(manifest);
      return noTaker === undefined ? problems : [...problems, noTaker];
    });

  // FIX-3303 D2.
  /**
   * A standard worker on a flow that runs a delegation board, whose explicit
   * `delegates:` list names no worker that takes tasks: nothing it files could
   * ever run. Fixed at registration, since every listed delegate is a standard
   * worker on a registered flow. A list that changes later (`addDelegate`,
   * `delegates: all`) is the filing rule's, at the time of the filing.
   */
  const noTakerProblem = (manifest: WorkerManifest): string | undefined => {
    const delegates = manifest.declared.delegates;
    if (!Array.isArray(delegates) || delegates.length === 0) return undefined;
    const flows = workerFlows();
    const own = flows[standardWorkerFlow(manifest, AGENT_FLOW)!];
    if (own === undefined || !own.roles.some((role) => role === "manager" || role === "coordinator")) return undefined;
    const takes = delegates.some((id) => {
      const delegate = standard.get(id as string);
      return delegate !== undefined && takesTasks(flows[standardWorkerFlow(delegate, AGENT_FLOW)!]);
    });
    if (takes) return undefined;
    return (
      `worker "${manifest.id}" lists ${delegates.map((id) => JSON.stringify(id)).join(", ")} in \`delegates:\`, and none of them takes tasks: ` +
      `a delegate takes tasks when its flow declares onTaskReceived. List a delegate that does, or leave \`delegates:\` off.`
    );
  };

  const createCheck: SessionCreateCheck = async (
    input: SessionCreateCheckInput
  ): Promise<SessionCreateCheckResult> => {
    const workerId = input.state[WORKER_ID_STATE_KEY];
    if (typeof workerId !== "string" || workerId.length === 0) {
      return {
        ok: false,
        message: `A session of flow "${input.flow.kind}" runs one worker: name it as "${WORKER_ID_STATE_KEY}" when the session is created.`
      };
    }
    // A task's session is opened only by its board's hand-over, a dispatch
    // into a child of the conversation. A caller naming a task would make a
    // decoy that lookups take for the real one, a caller naming a chain or a
    // flow would set how deep its filings go and where its split is reached,
    // and one naming a workstream or a filing project would point a run at
    // another project's files (BP-031).
    for (const key of [
      TASK_ID_STATE_KEY,
      TASK_TITLE_STATE_KEY,
      FILING_FLOW_STATE_KEY,
      FILING_WORKER_STATE_KEY,
      TASK_CHAIN_STATE_KEY,
      TASK_FLOW_STATE_KEY,
      FILING_WORKSTREAM_STATE_KEY,
      FILING_PROJECT_STATE_KEY
    ]) {
      if (input.state[key] !== undefined && input.via !== "dispatch") {
        return {
          ok: false,
          status: 400,
          message: `"${key}" is set only when a session's board hands a task over; a caller cannot set it.`
        };
      }
    }
    // The app's session fields: written by the server at open or by a turn, or born with a hand-over. Refused
    // here too, not only by `serverOwned`, which a flow that declares its own list replaces.
    for (const key of Object.keys(sessionFields)) {
      if (input.state[key] !== undefined && input.via !== "dispatch") {
        return {
          ok: false,
          status: 400,
          message: `"${key}" is written only by the server, when the session opens or a task is handed over; a caller cannot set it.`
        };
      }
    }
    // The worker's name is this check's to write, from the worker it reads below (FIX-2881), so it is
    // refused on every path, a dispatch's included. `taskTitle` is the hand-over's, refused above off it.
    if (input.state[WORKER_NAME_STATE_KEY] !== undefined) {
      return { ok: false, status: 400, message: `"${WORKER_NAME_STATE_KEY}" is written from the worker when the session is created; no create can set it.` };
    }
    // A conversation's delegate session is opened only by the coordinator's
    // delivery, a dispatch into a child of the conversation. A caller naming
    // a conversation would make a decoy that lookups by it can return.
    if (input.state[FILING_SESSION_STATE_KEY] !== undefined && input.via !== "dispatch") {
      return {
        ok: false,
        status: 400,
        message: `"${FILING_SESSION_STATE_KEY}" is set only when a conversation opens the session; a caller cannot set it.`
      };
    }
    // FIX-3318: a worker's session on a message board is opened only by a message's dispatch. A caller
    // naming a board would open a session that reads the board's messages as that worker's.
    if (input.state[MESSAGE_BOARD_STATE_KEY] !== undefined && input.via !== "dispatch") {
      return {
        ok: false,
        status: 400,
        message: `"${MESSAGE_BOARD_STATE_KEY}" is set only when a message opens a worker's session on its board; a caller cannot set it.`
      };
    }

    // A derived id names its owner. Recomputed for this caller, so a create at
    // another user's derived id is refused before that user's first ensure.
    if (isDerivedWorkerSessionId(input.sessionId)) {
      const own = await deriveWorkerSessionId({
        userId: input.principal.userId,
        orgId: input.principal.orgId,
        flow: input.flow.kind,
        criteria: criteriaOfState(workerId, input.state)
      });
      if (own !== input.sessionId) {
        return {
          ok: false,
          status: 403,
          message: `Session id "${input.sessionId}" is reserved for another worker session; create this one without it.`
        };
      }
    }

    // The caller's own worker, read at their scope: another user's row is
    // simply not there, so it is refused exactly as a worker that doesn't
    // exist is.
    const found = lookupWorker(workerId, await input.readCollectionResource(WORKERS_RESOURCE, workerId));
    if (found.found === "none") return { ok: false, status: 404, message: `No worker "${workerId}".` };
    if (found.found === "unreadable") {
      return { ok: false, message: `Worker "${workerId}" can't be used: ${found.problem}.` };
    }
    if (found.flow !== input.flow.kind) {
      return {
        ok: false,
        message: `Worker "${workerId}" runs on flow "${found.flow}", not "${input.flow.kind}". Create its session on "${found.flow}".`
      };
    }
    if (found.found === "own" && found.standardOnly) {
      return { ok: false, message: `Worker "${workerId}" ${standardOnlyReason(found.flow, false)}.` };
    }
    const project = input.state[PROJECT_STATE_KEY];
    const workstream = input.state[WORKSTREAM_STATE_KEY];
    const linked =
      typeof project === "string"
        ? await projectLinkCheck(input, workerId, project)
        : typeof workstream === "string"
          ? await workstreamLinkCheck(input, workerId, workstream)
          : ({ ok: true } as const);
    if (!linked.ok) return linked;
    // The name a reader calls the session by, from the worker just read: a label reads only the session (FIX-2881).
    const name = found.found === "own" ? found.row.name : workerDisplayName(found.manifest);
    return name === null || name.length === 0 ? { ok: true } : { ok: true, state: { [WORKER_NAME_STATE_KEY]: name } };
  };

  /**
   * A session that names a project is that user's coordinator for it: a
   * session of the standard worker the installation names, one per user per
   * project (so at the id derived from the user, the organization and the
   * project), on a project the creator can read now. A private project is
   * read in the creator's own user scope and a shared one in their
   * organization, so another user's private project, or another
   * organization's, is never found.
   */
  const projectLinkCheck = async (
    input: SessionCreateCheckInput,
    workerId: string,
    ref: string
  ): Promise<SessionCreateCheckResult> => {
    if (projectCoordinator === undefined) {
      return { ok: false, message: `"${PROJECT_STATE_KEY}" links a session to a project, and this installation names no project coordinator.` };
    }
    if (workerId !== projectCoordinator) {
      return {
        ok: false,
        message: `Only a session of the project coordinator "${projectCoordinator}" links to a project, not one of "${workerId}".`
      };
    }
    if (!isDerivedWorkerSessionId(input.sessionId)) {
      return {
        ok: false,
        message:
          `A project's coordinator is one session per user per project, at the id derived for it: ` +
          `create it with ensureWorkerSession({ worker, projectId }), with no session id of your own.`
      };
    }
    const address = parseProjectRef(ref);
    if (address === undefined) {
      return { ok: false, message: `"${PROJECT_STATE_KEY}" "${ref}" names no project: it is <visibility>/<project>.` };
    }
    const accessor = address.visibility === "private" ? PRIVATE_PROJECTS_RESOURCE : PROJECTS_RESOURCE;
    let row: Record<string, unknown> | undefined;
    try {
      row = await input.readCollectionResource(accessor, address.id);
    } catch {
      return {
        ok: false,
        message: `Flow "${input.flow.kind}" declares no project resources, so a session of it can't be linked to project "${address.id}".`
      };
    }
    if (row === undefined) {
      return {
        ok: false,
        status: 404,
        message:
          address.visibility === "private"
            ? `You have no private project "${address.id}".`
            : `This organization has no project "${address.id}" you can read.`
      };
    }
    return { ok: true };
  };

  /**
   * A session that names a workstream is that workstream's lead session: the
   * creating user's own entry must exist, name this worker as its lead, and
   * name no other session. Read at the creator's own scope, so another user's
   * entry is never the one found.
   */
  const workstreamLinkCheck = async (
    input: SessionCreateCheckInput,
    workerId: string,
    ref: string
  ): Promise<SessionCreateCheckResult> => {
    const address = parseWorkstreamRef(ref);
    if (address === undefined) {
      return { ok: false, message: `"${WORKSTREAM_STATE_KEY}" "${ref}" names no workstream: it is <visibility>/<project>/<workstream>.` };
    }
    const entry = await input.readCollectionResource(
      workstreamsAccessor(address.project.visibility),
      workstreamEntryKey(address.project.id, input.principal.userId, address.id)
    );
    if (entry === undefined) {
      return {
        ok: false,
        status: 404,
        message: `You have no workstream "${address.id}" in ${address.project.visibility} project "${address.project.id}". Open it first.`
      };
    }
    if (entry.lead !== workerId) {
      return { ok: false, status: 403, message: `Workstream "${address.id}" is led by "${String(entry.lead)}", not "${workerId}".` };
    }
    if (typeof entry.sessionId === "string" && entry.sessionId !== input.sessionId) {
      return { ok: false, status: 403, message: `Workstream "${address.id}" already has its lead's session, "${entry.sessionId}".` };
    }
    return { ok: true };
  };

  /** The user's worker collection, as the calling block declared it. */
  const workerCollection = (ctx: WorkerTurnContext, caller: string): ResourceCollectionRef => {
    return collectionAt(
      ctx,
      WORKERS_RESOURCE,
      () => `${caller} needs the worker collection: declare \`resources: { ...installation.resources }\` on the block that calls it.`,
      "getOptional"
    );
  };

  // FIX-2849.
  /**
   * {@link resolveWorker}, and a refused session is terminal: before the
   * refusal is thrown, what the session's board owes it is settled and its
   * wake let go, since its pass never runs again (`../conversation-board/refused-session`).
   * When that can't be done in full, the turn fails with an error that is not
   * the refusal, so the engine keeps the wake and the next turn tries again.
   */
  const resolveWorkerSettlingRefusals = async (ctx: WorkerTurnContext, flowKind: string): Promise<ResolvedWorker> => {
    try {
      return await resolveWorker(ctx, flowKind);
    } catch (error) {
      if (!(error instanceof WorkerTurnRefusedError) || !isBlockContext(ctx)) throw error;
      const detail = error.fired ? "its worker was fired" : `its worker can't run there: ${error.message}`;
      // The session's message debts, as its pass pays them (`../conversation-board/session-board`).
      // This request is refused for good, so a debt it owes counts as ended,
      // whatever its record says (a replay put it back `in_progress`).
      const payMessages = (inner: BlockContext) =>
        payMessageDebts(inner, (at, message) => recheckRecipient(at, installation, message), inner.request.identity.id);
      // Its final failures first, as a notice entry reports one before acknowledging it:
      // a report the intake didn't take settles nothing, so it goes again with the next turn.
      let unsettled: string | undefined;
      try {
        await reportRefusedFailures(ctx);
      } catch (reportError) {
        unsettled = (reportError as Error).message;
      }
      unsettled ??= await settleRefusedSession(ctx, detail, payMessages);
      if (unsettled !== undefined) {
        throw new Error(`${error.message} What this session is owed couldn't all be settled yet, so the next turn tries again: ${unsettled.replace(/\.+$/, "")}.`);
      }
      throw error;
    }
  };

  const resolveWorker = async (ctx: WorkerTurnContext, flowKind: string): Promise<ResolvedWorker> => {
    const workerId = (ctx.session.state as Record<string, unknown>)[WORKER_ID_STATE_KEY];
    if (typeof workerId !== "string" || workerId.length === 0) {
      throw new WorkerTurnRefusedError(
        undefined,
        `This session of flow "${flowKind}" names no worker, so this turn has no worker to run as.`
      );
    }
    const refuse = (message: string): never => {
      throw new WorkerTurnRefusedError(workerId, message);
    };

    const flows = workerFlows();
    if (!Object.hasOwn(flows, flowKind)) {
      refuse(`Flow "${flowKind}" isn't a worker flow here, so worker "${workerId}" can't run on it.`);
    }

    const collection = workerCollection(ctx, "resolveWorker");
    const worker = lookupWorker(workerId, (await collection.getOptional(workerId))?.state);
    if (worker.found === "none") {
      throw new WorkerTurnRefusedError(workerId, `Worker "${workerId}" was fired. This session stays readable; a new turn can't run as it.`, {
        fired: true
      });
    }
    if (worker.found === "unreadable") return refuse(`Worker "${workerId}" can't run: ${worker.problem}.`);
    const flow = worker.flow;
    if (flow !== flowKind) {
      refuse(
        `Worker "${workerId}" now runs on flow "${flow}", and this session runs on "${flowKind}". ` +
          `A session stays on the flow it was created on: start a new session to talk to it on "${flow}".`
      );
    }

    let manifest: WorkerManifest;
    let description: string | null;
    if (worker.found === "own") {
      if (worker.standardOnly) refuse(`Worker "${workerId}" ${standardOnlyReason(flow, false)}.`);
      const built = manifestOfRow(workerId, worker.row);
      if (!built.ok) return refuse(`Worker "${workerId}" can't run: ${problemsClause(built.problems)}.`);
      manifest = built.manifest;
      description = worker.row.description;
    } else {
      manifest = worker.manifest;
      const declaredDescription = manifest.declared.description;
      description = typeof declaredDescription === "string" ? declaredDescription : null;
    }

    const minted = mint(manifest);
    if (!minted.ok) return refuse(`Worker "${workerId}" can't run: ${problemsClause(minted.problems)}.`);
    const instance = minted.worker;
    const reached = (instance.resources ?? {}) as Record<string, unknown>;

    // What the worker's grants let its model do with each grantable resource:
    // the mint narrows a read-only grant by turning its write flags off.
    const granted = new Map<string, GrantedAccess>();
    for (const accessor of Object.keys(documents)) {
      if (!Object.hasOwn(reached, accessor)) continue;
      const entry = reached[accessor] as { llmWritable?: unknown; writable?: unknown };
      granted.set(accessor, entry.llmWritable === true && entry.writable !== false ? "visible" : "read-only");
    }
    markVerifiedWorker(ctx.session, workerId, instance.config as Readonly<Record<string, unknown>>, granted);
    noteTaskInputSource(ctx.session, taskInputSource);
    return {
      id: workerId,
      standard: worker.found === "standard",
      flow,
      description,
      config: instance.config as Readonly<Record<string, unknown>>,
      reaches: (accessor: string) => Object.hasOwn(reached, accessor)
    };
  };

  /** A worker as the roster reads it, from what `lookupWorker` found. */
  const rosterEntry = (workerId: string, found: ReturnType<typeof lookupWorker>): RosterWorker | undefined => {
    if (found.found === "none") return undefined;
    if (found.found === "unreadable") {
      return { id: workerId, standard: false, flow: "", description: null, name: null, teamName: null, delegates: [], problem: found.problem };
    }
    if (found.found === "own") {
      // A row under a standard worker's id is the user's copy of it (FIX-2526):
      // still that standard worker, on its team, as the user edited it.
      const file = standard.get(workerId);
      return {
        id: workerId,
        standard: file !== undefined,
        flow: found.flow,
        description: found.row.description,
        name: found.row.name,
        teamName: file?.teamName ?? null,
        delegates: declaredDelegates(found.row.settings),
        ...(found.standardOnly ? { problem: standardOnlyReason(found.flow, false) } : {})
      };
    }
    const declaredDescription = found.manifest.declared.description;
    return {
      id: workerId,
      standard: true,
      flow: found.flow,
      description: typeof declaredDescription === "string" ? declaredDescription : null,
      name: workerDisplayName(found.manifest),
      teamName: found.manifest.teamName ?? null,
      delegates: declaredDelegates(found.manifest.declared)
    };
  };

  const rosterWorker = async (ctx: WorkerTurnContext, workerId: string): Promise<RosterWorker | undefined> => {
    const collection = workerCollection(ctx, "rosterWorker");
    return rosterEntry(workerId, lookupWorker(workerId, (await collection.getOptional(workerId))?.state));
  };

  const roster = async (ctx: WorkerTurnContext): Promise<RosterWorker[]> => {
    const collection = workerCollection(ctx, "roster");
    const byId = new Map<string, RosterWorker>();
    for (const id of standard.keys()) byId.set(id, rosterEntry(id, lookupWorker(id, undefined))!);
    for (const ref of (await collection.list()) as { path: string; state: unknown }[]) {
      // A worker's id is its key's last segment, as the client's roster reads it.
      const id = ref.path.slice(ref.path.lastIndexOf("/") + 1);
      if (id.length === 0) continue;
      const entry = rosterEntry(id, lookupWorker(id, ref.state));
      if (entry !== undefined) byId.set(id, entry);
    }
    return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  };

  /**
   * The hook fills every worker flow receives on its session config:
   * Workforce's own, then what other kits and the app put in the kit's
   * `hooks` slot. Built once, on the first `session()`, since Workforce's own
   * close over this installation.
   */
  let hookFills: readonly HookSlotFill[] | undefined;
  const hookFillsOf = (): readonly HookSlotFill[] => (hookFills ??= [...workforceOwnFills(installation), ...(options.hookFills ?? [])]);

  /**
   * What a reader calls a worker session: its worker's name, and the title of
   * the task it was opened for when it was. Both are written when the session
   * is born (the name by the create check, the title by the hand-over), so the
   * label reads only the session. A session born before they were falls back
   * to a standard worker's file `name:`, then to the ids.
   */
  const workerSessionLabel: SessionLabel = ({ state }) => {
    const workerId = state[WORKER_ID_STATE_KEY];
    if (typeof workerId !== "string") return undefined;
    const named = state[WORKER_NAME_STATE_KEY];
    const file = standard.get(workerId);
    const worker = typeof named === "string" ? named : ((file === undefined ? null : workerDisplayName(file)) ?? workerId);
    const task = state[TASK_TITLE_STATE_KEY] ?? state[TASK_ID_STATE_KEY];
    return typeof task === "string" ? `${worker} · ${task}` : worker;
  };

  const installation: WorkerInstallation = {
    resources,
    documents,
    resourceVisibility: (ctx, { name }) =>
      Object.hasOwn(documents, name) ? (grantedAccessOf(ctx.session as object, name) ?? "hidden") : "visible",
    sessionStateShape,
    createCheck,
    rosterWorker,
    roster,
    sessionFields,
    session(extraShape) {
      const session = withSessionFields(
        {
          // The task board's state too, which `workerFlow` installs on a flow that declares its entry points.
          stateSchema: z
            .object({ ...sessionStateShape, ...workerMessageStateShape, ...delegateStateShape, ...conversationBoardStateShape, ...(extraShape ?? {}) }) as never,
          createCheck,
          serverOwned: SESSION_BOARD_SERVER_OWNED,
          client: { expose: [WORK_PROJECT_STATE_KEY, TASK_TITLE_STATE_KEY] },
          label: workerSessionLabel
        },
        sessionFields
      );
      // Spend is the one request-end verdict (epic D3); the routine seed is a
      // `requestFinished` fill among the kit's fills.
      return { ...session, [SESSION_REQUEST_END_HOOK]: workerSpendHook, [SESSION_HOOK_FILLS]: hookFillsOf() } as never;
    },
    resolveWorker: resolveWorkerSettlingRefusals,
    standardWorker: (id) => standard.get(id),
    standardWorkers: () => [...standard.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    workerFlows,
    projectCoordinator: () =>
      projectCoordinator === undefined
        ? undefined
        : { worker: projectCoordinator, flow: standardWorkerFlow(standard.get(projectCoordinator)!, AGENT_FLOW)! },
    configurationProblems,
    standardWorkerProblems
  };
  Object.assign(resources, routineResourcesOf(installation));
  registerTaskInputSource(taskInputSource, installation);
  return installation;
}
