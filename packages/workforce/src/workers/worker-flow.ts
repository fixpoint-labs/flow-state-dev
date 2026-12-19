/**
 * `workerFlow`: a worker flow built on the installation that runs its workers.
 *
 * A worker flow declares its installation's session and resources, so it is
 * built with the installation in hand. An app that defines its flows beside
 * the installation passes them in `workerFlows` already built. A flow that
 * lives in its own file, under `workforce/flows/workers/` where `fsdev gen`
 * finds it, has no installation to import, so its module exports a builder
 * instead, and the installation builds it, once, with itself.
 *
 * A worker flow that files, takes or hears tasks declares its three entry
 * points beside its actions, and returns the definition rather than a defined
 * flow. The builder adds the session's task board: its tools' actions, its
 * views, its internal entries, and the task entry. Nothing is spread by hand:
 *
 * ```ts
 * // workforce/flows/workers/desk-clerk.ts
 * export default workerFlow((installation, taskBoard) => {
 *   const turn = generator({ name: "desk-clerk-turn", uses: [taskBoard.tools], ... });
 *   return {
 *     kind: "desk-clerk",
 *     session: installation.session(),
 *     resources: { ...installation.resources },
 *     actions: { respond: { block: turn, ... } },
 *     onMessageReceived: turn,
 *     // Optional: which of its sessions a tell by name lands in. Here, the planner's always in its conversation.
 *     messageSession: (ctx, { from }) => (from === "planner" ? {} : undefined),
 *     onTaskReceived: turn,
 *     onTaskSettled: turn
 *   };
 * });
 * ```
 *
 * A builder that returns a defined flow (`defineFlow({ ... })`) gets no task
 * board: its flow files nothing, and declares its roles in `roles`.
 */
import { defineFlow } from "@flow-state-dev/core";
import type { MixinRef } from "@flow-state-dev/core";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import type { TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import type { WorkerInstallation } from "./installation";
import type { MessageSessionPicker } from "../messages/received-mark";
import { declareBuiltInRoles, type WorkerRole } from "../worker-roles";
import { defineWorkerTaskBoard } from "../conversation-board/worker-task-board";
import { workerTaskEntry } from "../conversation-board/task-entry";
import { WORKER_TASK_ENTRY, takesConversationTasks } from "../worker-task-entry";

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

/** The three entry points a worker flow declares. */
export const WORKER_ENTRY_POINTS = ["onMessageReceived", "onTaskReceived", "onTaskSettled"] as const;

/** One of {@link WORKER_ENTRY_POINTS}. */
export type WorkerEntryPoint = (typeof WORKER_ENTRY_POINTS)[number];

/**
 * A worker flow's entry points, declared beside its actions in the definition
 * a {@link workerFlow} builder returns. Each turn takes `{ message }`.
 */
export interface WorkerFlowEntryPoints {
  /** Another worker's message to this worker: the turn it wakes, with the message as its prompt. */
  readonly onMessageReceived?: BlockDefinition<any, any>;
  /**
   * Which of the worker's sessions a tell by name lands in, beside
   * `onMessageReceived` ({@link MessageSessionPicker}). Absent, the default:
   * its conversation with the user when the sender says the user should see
   * it, and the pair's message board otherwise.
   */
  readonly messageSession?: MessageSessionPicker;
  /**
   * A task for this worker, filed by another worker or by itself for
   * `"self"`: the turn that works it (the task as the message, the answer as
   * its result), or an entry `workerTaskEntry({ ... })` built, for a task
   * input declaration or a block of its own.
   */
  readonly onTaskReceived?: BlockDefinition<any, any> | ReturnType<typeof workerTaskEntry>;
  /**
   * A task this flow filed ended: the turn it wakes, which reads the ending as
   * a `getTask` call. Undeclared, an ending lands as a line and wakes nothing.
   */
  readonly onTaskSettled?: BlockDefinition<any, any>;
}

/**
 * The session's task board as a worker flow's builder reaches it: what its
 * turn and its own blocks use. The builder installs the rest.
 */
export interface WorkerTaskBoard {
  /**
   * The turn's tools, for its `uses`: the task tools (`createTask`,
   * `updateTask`, `getTask`, `listTasks`) while the session files, `askUser`,
   * `reportProgress`, `listDelegates`, and `tell`. One entry.
   */
  readonly tools: MixinRef;
  /**
   * Wrap a turn (`{ message }` in) with an answer-again step: the answer, and
   * another while `answerAgain` asks (`finishedTasksAnswerAgain()`).
   */
  readonly planned: (turn: BlockDefinition<any, any>, answerAgain: BlockDefinition<any, any>) => BlockDefinition<any, any>;
  /** A block that runs the board's pass through its entry, one at a time: for a door that wants the board run. */
  readonly triggerPass: BlockDefinition<any, any>;
  /**
   * The running session's task board as the worker's own turn reaches it, the
   * board its task tools file on: a task for `"self"` is one of the worker's
   * own steps. Throws while the turn files nothing: none of its worker's
   * delegates takes a task, and it works no steps of its own.
   */
  readonly tasks: (ctx: BlockContext) => Promise<TaskCollectionRef>;
  /** Whether the running session files now: one of its delegates takes a task. */
  readonly files: (ctx: BlockContext) => Promise<boolean>;
}

/**
 * Declare a worker flow built on its installation.
 *
 * @param build Builds the flow on the installation and its task board. Return
 *   the flow's definition with its entry points ({@link WorkerFlowEntryPoints})
 *   for the builder to define with its task board installed; or a defined flow
 *   (`defineFlow({ ... })`), which gets no board.
 * @param options `standardOnly` keeps the flow for the workers the app's files define.
 *   `roles`, for a builder that returns a defined flow only, declares what it
 *   does beside taking a user's message on `respond`: `contributor` (takes
 *   tasks on `onTaskReceived`, from `workerTaskEntry`). A definition's roles are
 *   read from its entry points: `onTaskReceived` is a contributor's, and the
 *   board it gets is a manager's. `showSettings` names the
 *   flow's settings a user may see on the roster. `retiredSettings` names
 *   settings it no longer takes: a stored worker that set one reads without
 *   it, and a hire or an edit naming one is refused. `settingsOnSave` is what
 *   a save of a user's own worker writes for its settings. Whether its tasks need a
 *   project is its task entry's `inputSchema` (`taskInputSchema(schema, { project })`).
 * @returns An entry for `createWorkerInstallation({ workerFlows })`, and for
 *   the `workerFlows` map `fsdev gen` writes.
 */
export function workerFlow(
  build: (installation: WorkerInstallation, taskBoard: WorkerTaskBoard) => unknown,
  options: {
    standardOnly?: boolean;
    roles?: readonly WorkerRole[];
    showSettings?: readonly string[];
    retiredSettings?: readonly string[];
    settingsOnSave?: SettingsOnSave;
  } = {}
): WorkerFlowBuilder {
  // FIX-2894; BP-034: a removed option is refused by name, never ignored.
  if (Object.hasOwn(options, "needsProject")) throw needsProjectRemoved("workerFlow(...)");
  return {
    [BUILDER]: true,
    build: (installation) => buildWorkerFlow(installation, build, options.roles),
    standardOnly: options.standardOnly === true,
    roles: options.roles === undefined ? undefined : [...options.roles],
    showSettings: [...(options.showSettings ?? [])],
    retiredSettings: [...(options.retiredSettings ?? [])],
    settingsOnSave: options.settingsOnSave
  };
}

/** The sections of a definition the builder adds to. */
type Section = "actions" | "internal" | "task" | "views";

/**
 * Build one worker flow: run `build`, and when it returns a definition, define
 * it with the session's task board and the entries it declares.
 */
function buildWorkerFlow(
  installation: WorkerInstallation,
  build: (installation: WorkerInstallation, taskBoard: WorkerTaskBoard) => unknown,
  roles: readonly WorkerRole[] | undefined
): unknown {
  let flowKind: string | undefined;
  // The board's flow is the one `build` returns, named once it has: every read of it is per call.
  const parts = defineWorkerTaskBoard({
    installation,
    get flowKind(): string {
      if (flowKind === undefined) throw new Error("workerFlow: the task board was reached before its flow was built.");
      return flowKind;
    }
  });
  const taskBoard: WorkerTaskBoard = {
    tools: parts.turnTools,
    planned: parts.planned,
    triggerPass: parts.board.triggerPass,
    tasks: async (ctx) => {
      const ref = await parts.board.turnResolver(ctx);
      if (ref === undefined) throw new Error("this session files no tasks: none of its worker's delegates takes one, and it works no steps of its own");
      return ref;
    },
    files: parts.files
  };
  const built = build(installation, taskBoard);
  // A defined flow: it carries no task board.
  if (typeof built === "function" || built === null || typeof built !== "object") return built;
  const { onMessageReceived, messageSession, onTaskReceived, onTaskSettled, ...definition } = built as Record<string, unknown> & WorkerFlowEntryPoints;
  const name = definition.kind;
  if (typeof name !== "string" || name.length === 0) throw new Error("workerFlow: the definition names no flow.");
  if (roles !== undefined) {
    throw new Error(
      `workerFlow "${name}": \`roles\` are read from the entry points its definition declares (onTaskReceived takes tasks). ` +
        "Leave `roles` off."
    );
  }
  // A misspelled entry point would leave the flow without it, silently: refused by name.
  const strays = Object.keys(definition).filter((key) => /^on[A-Z]/.test(key));
  if (strays.length > 0) {
    throw new Error(
      `workerFlow "${name}": its definition declares ${strays.map((key) => `"${key}"`).join(", ")}, which is not an entry point. ` +
        `A worker flow's entry points are ${WORKER_ENTRY_POINTS.map((entry) => `"${entry}"`).join(", ")}.`
    );
  }
  flowKind = name;
  const taskTurn = onTaskReceived !== undefined && !isTaskEntry(onTaskReceived) ? (onTaskReceived as BlockDefinition<any, any>) : undefined;
  const taskEntry =
    onTaskReceived === undefined
      ? undefined
      : taskTurn === undefined
        ? onTaskReceived
        : workerTaskEntry({ name: `${name}-task`, turn: taskTurn });
  const boardEntries = parts.entries({
    ...(onMessageReceived === undefined ? {} : { onMessageReceived }),
    ...(messageSession === undefined ? {} : { messageSession }),
    ...(onTaskSettled === undefined ? {} : { onTaskSettled }),
    // A late steer is owed the turn that works the task; else the flow's message turn.
    ...((taskTurn ?? onMessageReceived) === undefined ? {} : { steerTurn: (taskTurn ?? onMessageReceived)! })
  });
  const section = <T>(sectionName: Section, own: Record<string, T> | undefined, added: Record<string, T>): Record<string, T> => {
    const clash = Object.keys(added).filter((key) => own !== undefined && Object.hasOwn(own, key));
    if (clash.length > 0) {
      const where = sectionName === "internal" || sectionName === "task" ? `${sectionName}.actions` : sectionName;
      throw new Error(
        `workerFlow "${name}": its definition declares ${clash.map((key) => `"${key}"`).join(", ")} in \`${where}\`, ` +
          "which the task board installs. Leave them off: declare onMessageReceived, onTaskReceived and onTaskSettled instead."
      );
    }
    return { ...(own ?? {}), ...added };
  };
  const own = definition as {
    resources?: Record<string, unknown>;
    actions?: Record<string, unknown>;
    views?: Record<string, unknown>;
    internal?: { actions?: Record<string, unknown> };
    task?: { actions?: Record<string, unknown> };
  };
  // The task entry is the definition's `onTaskReceived`: under `task.actions` it would leave the roles unread.
  if (own.task?.actions !== undefined && Object.hasOwn(own.task.actions, WORKER_TASK_ENTRY)) {
    throw new Error(
      `workerFlow "${name}": its definition declares "${WORKER_TASK_ENTRY}" in \`task.actions\`. ` +
        `Declare it beside its actions instead: \`${WORKER_TASK_ENTRY}: turn\` or \`${WORKER_TASK_ENTRY}: workerTaskEntry({ ... })\`.`
    );
  }
  const flow = defineFlow({
    ...(definition as object),
    resources: { ...(own.resources ?? {}), ...parts.resources },
    actions: section("actions", own.actions, parts.actions),
    views: section("views", own.views, parts.views),
    internal: { ...(own.internal ?? {}), actions: section("internal", own.internal?.actions, boardEntries) },
    ...(taskEntry === undefined
      ? own.task === undefined
        ? {}
        : { task: own.task }
      : { task: { ...own.task, actions: section("task", own.task?.actions, { [WORKER_TASK_ENTRY]: taskEntry }) } })
  } as never);
  // A flow with the board runs its delegation board; one that takes tasks is a contributor too.
  return declareBuiltInRoles(flow as object, taskEntry === undefined ? ["manager"] : ["contributor", "manager"]);
}

/** Whether `value` is an entry `workerTaskEntry` built, not a turn. */
function isTaskEntry(value: unknown): boolean {
  return takesConversationTasks({ task: { actions: { [WORKER_TASK_ENTRY]: value } } });
}

// FIX-2894.
/** The refusal for the removed `needsProject` option: the requirement moved onto the flow's `onTaskReceived` entry. */
export function needsProjectRemoved(where: string): Error {
  return new Error(
    `${where}: \`needsProject\` is gone. Declare it on the flow's onTaskReceived entry: ` +
      `workerTaskEntry({ ..., inputSchema: taskInputSchema(schema, { project: "required" }) }).`
  );
}

/** Whether a `workerFlows` entry is a {@link workerFlow} builder. */
export function isWorkerFlowBuilder(entry: unknown): entry is WorkerFlowBuilder {
  return typeof entry === "object" && entry !== null && (entry as Record<symbol, unknown>)[BUILDER] === true;
}
