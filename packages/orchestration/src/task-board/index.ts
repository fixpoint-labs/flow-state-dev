/**
 * Task Board pattern: a concurrent drain over a task collection, with dependency gating and
 * per-task worker routing by `task.assignee`. Mid-drain enqueues are picked up automatically.
 *
 * Outer: `.tap(seedCollection?) → .forEach(workerId, makeWorker)`. Each worker loops
 * `claimTask → stepIf(claimed, workerBody) → checkBoard → loopBack`, and `workerBody` is
 * `workerStep → recordSuccess`, `.rescue(recordError)`. The worker block runs as a step, never
 * from inside another block. Both recorders read the claim from the worker's own state and
 * present it to the substrate, so a throw fails exactly the task this worker still owns.
 *
 * `mode: "plan"` (default) runs and waits on every row; `"delegation"` hands every row to
 * another session through a dispatcher and waits on none (`./board-mode`).
 *
 * `onIdle`: `"complete-or-blocked"` (default) exits when drained, or when nothing is in flight
 * and nothing pending is claimable (`terminationReason` tells the two apart); `"complete"` waits
 * until nothing is pending or in progress; `"wait"` defers to `shouldExit`. A row waiting on a
 * person is in flight but not an active worker, so such a board exits `blocked` and leaves it.
 *
 * Dispatch is CAS-safe: `collection.claim` scans and flips in one mutator pass.
 */
import { handler, sequencer, defineCapability, utility } from "@flow-state-dev/core";
import { z } from "zod";
import { whenBoardClaimable } from "./predicates";
import type { BoardQuiescenceOptions } from "./quiescence";
import type { DefinedCapability, SequencerDefinition } from "@flow-state-dev/core";
import type { OutputItem } from "@flow-state-dev/core/items";
import type {
  BlockContext,
  BlockDefinition,
  MaybePromise,
  StateRef,
} from "@flow-state-dev/core/types";
import {
  getOrCreateTaskCollection,
  onTaskChangeFor,
  startLeaseRenewal,
  ticketForClaim,
  type DefinedTaskCollection,
  type TaskCapOptions,
  type TaskCollectionRef,
  type ClaimOrder,
  type TaskInit,
  type TaskWorker,
} from "../tasks";
import {
  freezeLedgerAssignee,
  isDefinedTaskCollection,
  taskLedgerResources,
  keepsBoardPerSession,
} from "../tasks/collection/define-task-collection";
import { resolveTaskCapDefaults } from "../tasks/collection/task-caps";
import type { TaskWorkerRegistry } from "../tasks/workers/types";
// The Node-only async-context seam — see `tasks/lease-renewal-scope`.
import {
  currentLeaseRenewal,
  stampLeaseRenewal,
  withLeaseRenewalScope,
} from "../tasks/lease-renewal-scope";
import {
  createTaskBoardCapability,
  type TaskBoardAccessor,
  type TaskBoardCapabilityAccessor,
  type TaskBoardReach,
} from "./capability";
import { resolveResourceTaskCollection } from "./resolve-resource";

import {
  taskBoardStateSchema,
  taskBoardWorkerStateSchema,
  taskBoardWorkerBodyStateSchema,
  claimResultSchema,
  type ClaimResult,
} from "./schemas";
import { taskSchema, type Task } from "../tasks";
import { resolveClaimOrder, type TaskBoardClaimOrderInput } from "./shared";
import { createSeedCollection } from "./blocks/seed-collection";
import { owesATouch } from "../tasks/collection/cascade";
import { createClaimTask } from "./blocks/claim-task";
import { buildWorkerStep } from "./blocks/worker-step";
import {
  createRecordSuccess,
  createRecordError,
} from "./blocks/record-result";
import { createRaiseRecorderFailures } from "./blocks/raise-recorder-failures";
import { createCheckBoard } from "./blocks/check-board";
import {
  createBoardMetaActive,
  createBoardMetaCompleted,
} from "./blocks/board-meta";
import {
  createFlowPolicyResolver,
  createInstallBoardFlowState,
  createTeardownBoardFlowState,
  currentBoardRunId,
  openWorkerClaimScope,
  stampCurrentClaim,
} from "./flow-policy-wiring";
import {
  assertDispatchBoardSupported,
  isTaskDispatcher,
  resolveWorkerSlots,
  type DispatchingAssignee,
  type AnyTaskAssignee,
  type TaskAssigneeRegistry,
  type TaskDispatcherBlock,
} from "./dispatch-assignee";
import { assertBoardModeSupported, runsElsewhereFor, type TaskBoardMode } from "./board-mode";
import { createTaskGate } from "./task-entry";
import { createTaskDispatch } from "./blocks/dispatch-task";
import { markDelegating, TASK_SETTLED_ENTRY } from "../tasks/notice/delivery";
import { recordBoardResolver } from "./board-resolver";

// ---------------------------------------------------------------------------
// Re-exports
// ---------------------------------------------------------------------------

export { taskWorkerInputSchema } from "../tasks/workers/types";
export type { TaskBoardClaimOrderInput } from "./shared";
export {
  createRecordSuccess,
  createRecordError,
  TaskEndsForGoodError,
} from "./blocks/record-result";
export type {
  RecordSuccessOptions,
  RecordErrorOptions,
  RecorderFailureWiring,
} from "./blocks/record-result";
// A board that saved a result and could not announce it.
export {
  TaskBoardRecorderFailureError,
  TaskBoardReportFailureError,
} from "./blocks/recorder-failure";
export type {
  RecorderFailureReport,
  RecorderKind,
  RecorderWriteVerdict,
} from "./blocks/recorder-failure";
export { createApplyReplan } from "./apply-replan";
export type { ApplyReplanOptions, TaskContextSupply } from "./apply-replan";
export {
  goalSeekLoop,
  mapToVerdict,
} from "./goal-seek-loop";
export type {
  GoalSeekLoopConfig,
  Verdict,
  JudgeSlot,
  JudgeInput,
  VerdictMapping,
} from "./goal-seek-loop";
export {
  type TaskBoardAccessor,
  type TaskBoardAcrossSessions,
  type TaskBoardAcrossSessionsEntry,
  type TaskBoardAcrossSessionsPage,
  type TaskBoardAcrossSessionsWhere,
  type TaskBoardCurrentTask,
  type TaskBoardCapabilityAccessor,
  type TaskBoardReach,
  type TaskBoardSessionReach,
  type TaskBoardSessionTarget,
} from "./capability";
export { currentWorkerClaim, type WorkerClaimReader } from "./flow-policy-wiring";
// The wait on a task, under `getTask({ wait })` and a plan board's drain on a row it handed
// over, and whether this host can hold one. Node-only.
export {
  waitOnTask,
  canHoldWait,
  waitGateId,
  type TaskWaitRefusal,
  type TaskWaitResult,
  type WaitOnTaskOptions,
} from "../tasks/helpers/wait-on-task";
export type {
  DispatchingAssignee,
  TaskDispatcherBlock,
  TaskAssignee,
  TaskAssigneeAddress,
  TaskAssigneeRegistry,
} from "./dispatch-assignee";
export type { TaskBoardMode } from "./board-mode";
export { StaleTaskClaimError } from "./stale-claim";
export {
  UnknownTaskLedgerError,
  taskDispatchInputSchema,
  taskLedgers,
  type TaskLedgersOptions,
} from "./task-entry";
export type { TaskDispatchInput } from "./task-entry";
export { askMidway, cancelFromTurn, noteTaskAnswer, taskRequestAdmission, waitExternally, SPEND_TICK_MS, type TurnCancel } from "./task-request";
export type { MidwayAsk, TaskEndRules, TaskRequestAdmissionOptions } from "./task-request";
// A durable board's task tools as flow actions, exported where a board's author looks for them.
export {
  taskToolActions,
  type TaskToolActionsBoard,
} from "../skills/task-tools-capability";

// ---------------------------------------------------------------------------
// Public config / handle
// ---------------------------------------------------------------------------

/**
 * Request-scoped collection spec, the default backing: tasks on `ctx.request`, so they survive
 * re-entry of `board.drain` and adds from sibling or outer steps before the drain. Its capability
 * reaches the collection from any block in the request. `collectionId` defaults to the board name.
 */
export interface TaskBoardRequestCollectionSpec {
  backing?: "request";
  /** Stable collection id. Defaults to the board `name`. */
  collectionId?: string;
  /** Top-level `ctx.request.state` field holding the `Record<id, Task>`; defaults to `collectionId`. */
  stateKey?: string;
}

/**
 * Sequencer-state-backed spec (opt-in): the outer sequencer's `stateSchema` must include a
 * `Record<string, Task>` at `[stateKey]` (default `"tasks"`; see `taskBoardStateSchema`).
 * Single-invocation: it does not survive across `board.drain` calls.
 */
export interface TaskBoardSequencerCollectionSpec {
  backing: "sequencer";
  collectionId: string;
  stateKey?: string;
}

/** Caller-supplied factory — full control. Receives the worker's `BlockContext`. */
export type TaskBoardCollectionFactory<TInput, TOutput> = (
  ctx: BlockContext
) => MaybePromise<TaskCollectionRef<TInput, TOutput>>;

export interface TaskBoardConfig<TInput = unknown, TOutput = unknown> {
  /** Board name: the outer sequencer's name and every internal block's prefix (unique in a flow). */
  name: string;

  /**
   * Stable board identifier, required when any assignee holds a task dispatcher. A dispatched
   * row's child session is keyed on it, so renaming it orphans live child sessions. It can't be
   * derived from `name` (unique per flow, not session) or `collectionId` (constant for factories).
   */
  boardId?: string;

  /**
   * Whether the drain waits on its rows, checked against the assignees at construction:
   *
   * - `"plan"` (default): waits on every row, inline or dispatched (`dispatcher` or `newSession`).
   *   A dispatcher with `wait: false` is refused.
   * - `"delegation"`: every row goes to another session through a dispatcher, which settles it;
   *   the drain waits on none. Inline assignees are refused. `goalSeekLoop` refuses this mode.
   */
  mode?: TaskBoardMode;

  /**
   * Where the collection lives:
   *
   * - `TaskBoardRequestCollectionSpec` (default, or omitted): on `ctx.request`.
   * - `DefinedTaskCollection`: durable, resource-backed; the board registers and resolves it.
   * - `TaskBoardSequencerCollectionSpec`: on the board's sequencer state; single-invocation.
   * - `TaskBoardCollectionFactory`: caller-supplied `(ctx) => collection`.
   */
  collection?:
    | TaskBoardRequestCollectionSpec
    | TaskBoardSequencerCollectionSpec
    | DefinedTaskCollection
    | TaskBoardCollectionFactory<TInput, TOutput>;

  /**
   * Worker(s): one uniform worker, or a registry routed by `task.assignee`. On a delegation board a
   * registry value is a `dispatcher({ action, session })`: the row is dispatched through the
   * board's claim gate to the `task` entry it names, so the child settles the row this drain claimed.
   */
  workers: TaskWorker<TInput, TOutput> | TaskAssigneeRegistry;

  /**
   * Registry path only: the router's `fallback`, run for an unknown or absent assignee. Without it
   * a miss fails the task per `onError`.
   */
  defaultWorker?: AnyTaskAssignee;

  /**
   * A plan board's way to run a row in its own session: a row filed `session: "new"` is handed to
   * this dispatcher and waited on. Refused on a delegation board.
   */
  newSession?: TaskDispatcherBlock;

  /** Maximum parallel workers (`.forEach({ maxConcurrency })`). Default 4. */
  concurrency?: number;

  /**
   * Maximum tasks added while others are `pending` (default 100; `null` unbounded), checked at
   * creation, so it bounds one fan-out burst. Only when the board builds its own collection;
   * passing it with a supplied `collection` is a construction error.
   *
   * The bound lives in the resolved ref's closure and refs are never cached, so a writer resolving
   * the same ledger into its own ref must be handed `board.caps`.
   */
  maxEnqueuedTasks?: number | null;

  /**
   * Maximum tasks the board may ever hold, terminal ones included (default 500; `null`
   * unbounded): the backstop against drain-then-re-enqueue runaways. Lifetime: see
   * `tasks/collection/task-caps.ts`.
   */
  maxTotalTasks?: number | null;

  /**
   * Cumulative failure retries across every task (default 50; `null` unbounded; `0` never
   * retries). At the bound a failing task settles `errored` and the board reports
   * `retry-budget-exhausted`. `unblock` and `reclaim` don't count. See `tasks/collection/task-caps.ts`.
   */
  maxTotalRetries?: number | null;

  /** Claim order: a `ClaimOrder`, or `"fifo"` (default) / `"priority"`. Unmet `deps` never claim. */
  claimOrder?: TaskBoardClaimOrderInput;

  /**
   * Termination when the worker pool is idle: `"complete-or-blocked"` (default), `"complete"`, or
   * `"wait"` (defer to `shouldExit`). See the module doc.
   */
  onIdle?: "wait" | "complete" | "complete-or-blocked";

  /** Tasks seeded into the collection at board start. Optional. */
  initialTasks?: readonly TaskInit<TInput>[];

  /**
   * Worker-failure policy. `"skip"` (default): fail the task, siblings continue. `"fail"`: rethrow
   * after `fail`, failing the board. Either way only the worker's own claimed task is failed.
   */
  onError?: "skip" | "fail";

  /** Per-worker `loopBack` cap: a circuit-breaker for enqueue cycles. Default 10_000. */
  maxIterations?: number;

  /** For `onIdle: 'wait'`: return `true` to terminate; checked once per iteration in `checkBoard`. */
  shouldExit?: (collection: TaskCollectionRef) => boolean;

  /** Sleep when a claim returns null. Default 50ms. */
  idlePollMs?: number;

  /**
   * Per-run tool-result memoization, on when any worker tool declares `cacheable`; `false`
   * disables. Torn down when the run ends or errors.
   */
  toolCache?: boolean;

  /**
   * Which prior-task observations a worker sees on `TaskWorkerInput.priorWork`. Default
   * `flowPolicy.declaredDepsOnly()`.
   */
  flowPolicy?: import("../tasks").TaskFlowPolicy;
}

/**
 * The board's storage backing: `request` / `resource` re-enter `board.drain`; `sequencer` is
 * single-invocation; `factory` is opaque.
 */
export type TaskBoardBacking = "request" | "resource" | "sequencer" | "factory";

export interface TaskBoardHandle<
  TInput = unknown,
  TOutput = unknown,
  TName extends string = string,
  TReach extends boolean = false,
> {
  /**
   * The drain sequencer. On `{ backing: "sequencer" }`, the parent's `stateSchema` must include
   * the tasks slot (`taskBoardStateSchema`).
   */
  drain: SequencerDefinition<any, any>;
  /** Stable identifier for the collection — matches `data.collectionId` on emitted `task-change` items. */
  collectionId: string;
  /**
   * The board's tasks at `ctx.cap.<name>` (`ctx.cap.<name>.createTask(...)`, `.tasks()` for the
   * ref), typed by the board's `TInput` / `TOutput` and name literal. A durable session-scoped board
   * also has `.at({ session })` and `.acrossSessions()`. On the sequencer backing it throws outside
   * the board's subtree.
   */
  capability: DefinedCapability<TName, TaskBoardAccessor<TInput, TOutput, TReach>>;
  /** The board's backing, so a consumer like `goalSeekLoop` can reject one at construction. */
  backing: TaskBoardBacking;
  /** The board's mode; a consumer needing every row ended when the drain returns refuses `"delegation"`. */
  mode: TaskBoardMode;
  /** The declared `boardId`; always present when a dispatcher assignee exists. */
  boardId?: string;
  /** The assignees holding a task dispatcher, in declaration order. */
  dispatchers: readonly DispatchingAssignee[];
  /**
   * Whether `initialTasks` has a task without a stable `id`; such a task is re-added on every
   * drain re-entry, so a multi-drain consumer rejects the board.
   */
  hasIdlessInitialTasks: boolean;
  /**
   * The resolved creation caps (empty when the caller supplied the collection). A writer resolving
   * this board's collection outside `collectionFactory` / `capability` must pass these, or it
   * writes past the bounds (see `maxEnqueuedTasks`).
   */
  caps: TaskCapOptions;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/** Build a task board. See the module doc. */
export function taskBoard<
  TInput = unknown,
  TOutput = unknown,
  const TName extends string = string,
  TCollection extends TaskBoardConfig<TInput, TOutput>["collection"] = TaskBoardConfig<TInput, TOutput>["collection"],
>(
  // `& { name: TName }` captures the name literal so `capability` is keyed by it on `ctx.cap`, and
  // `TCollection` captures the collection's scope so only a session-scoped board gets the reach.
  // TypeScript infers no type argument once any is written explicitly.
  config: TaskBoardConfig<TInput, TOutput> & { name: TName; collection?: TCollection }
): TaskBoardHandle<TInput, TOutput, TName, TaskBoardReach<TCollection>> {
  const {
    name,
    boardId,
    mode = "plan",
    collection: collectionConfig,
    workers: workersConfig,
    defaultWorker: defaultWorkerConfig,
    newSession: newSessionConfig,
    concurrency = 4,
    claimOrder: claimOrderInput = "fifo",
    onIdle = "complete-or-blocked",
    initialTasks = [],
    onError = "skip",
    maxIterations = 10_000,
    shouldExit,
    idlePollMs = 50,
    toolCache,
    flowPolicy: flowPolicyConfig,
  } = config;

  // `dispatcher` was the claim order's old option name. Refused by name so a board doesn't
  // silently drop its claim order (and a guard such as `runOwnerClaimOrder()`).
  if ((config as { dispatcher?: unknown }).dispatcher !== undefined) {
    throw new Error(
      `[task-board] "${name}" sets \`dispatcher\`, which is now \`claimOrder\`. Pass the same ` +
        `claim order (or "fifo", "priority") as \`claimOrder\`.`
    );
  }

  const caps = resolveBoardCaps(name, config);

  if (concurrency < 1) {
    throw new Error(
      `[task-board] "${name}" concurrency must be >= 1 (got ${concurrency})`
    );
  }
  if (maxIterations < 1) {
    throw new Error(
      `[task-board] "${name}" maxIterations must be >= 1 (got ${maxIterations})`
    );
  }
  if (idlePollMs < 0) {
    throw new Error(
      `[task-board] "${name}" idlePollMs must be >= 0 (got ${idlePollMs})`
    );
  }

  // Read every assignee down to the bare block the drain composes, refusing removed shapes by name.
  const resolvedWorkers = resolveWorkerSlots({
    name,
    // The cast only widens the input side: a dispatcher's input is the
    // envelope, not the packed worker input, and the substitution below never
    // runs it here.
    workers: workersConfig as TaskWorker | TaskAssigneeRegistry,
    ...(defaultWorkerConfig !== undefined
      ? { defaultWorker: defaultWorkerConfig as TaskWorker }
      : {}),
  });
  const workers = resolvedWorkers.workers;
  const defaultWorker = resolvedWorkers.defaultWorker;
  const dispatchers = resolvedWorkers.dispatchers;
  const inlineAssignees = resolvedWorkers.inline;
  const newSession = resolveNewSession(name, mode, newSessionConfig);
  // Every dispatcher the board holds, for the refusals that apply to any.
  const allDispatchers = newSession === undefined ? dispatchers : [...dispatchers, newSession];

  const claimOrder: ClaimOrder = resolveClaimOrder(claimOrderInput);
  const binding = resolveCollectionBinding<TInput, TOutput, TName, TCollection>(
    name,
    collectionConfig,
    caps
  );
  const {
    collectionFactory,
    collectionId,
    capability,
    backing,
    collectionDeclaration,
    collectionInSession,
    drainUses,
  } = binding;

  // The dispatch refusals, after the binding, since the backing is known only then.
  assertDispatchBoardSupported({
    name,
    boardId,
    backing,
    dispatchers: allDispatchers,
  });

  // The declared mode against the assignees. After the dispatch
  // refusals, so a board that can't dispatch at all is told that first.
  assertBoardModeSupported({
    name,
    mode,
    dispatchers: allDispatchers,
    inline: inlineAssignees,
    uniformInline:
      typeof (workersConfig as { run?: unknown }).run === "function" &&
      !dispatchers.some((assignee) => assignee.kind === "uniform"),
    floorInline:
      defaultWorker !== undefined && !dispatchers.some((assignee) => assignee.kind === "floor"),
  });

  // An initial task without a stable id is re-added on every drain re-entry.
  const hasIdlessInitialTasks = initialTasks.some((t) => t.id === undefined);

  const seedBlock = createSeedCollection<TInput>({
    name: `${name}-seed`,
    collection: collectionFactory,
    initialTasks,
  });

  // A drain is a touch of the board: an idle worker pays cascades owed past their due time
  // (`makeWorker`); this last step pays once more for rows only the store shows (another
  // process's dependent). Not before the first claim: resolving a durable board reads the store
  // and would delay every start.
  const payOwedCascades = handler({
    name: `${name}-pay-owed-cascades`,
    transient: true,
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      const collection = await collectionFactory(ctx);
      await collection.payOwedCascades?.();
    },
  });

  const boardMetaActive = createBoardMetaActive({
    name: `${name}-meta-active`,
    collection: collectionFactory,
    collectionId,
  });

  // One predicate from the declared mode for every consumer (wake test, exit check, completion
  // meta), so a board that exited because its work runs elsewhere doesn't report a failure.
  const runsElsewhere = runsElsewhereFor(mode);

  const boardMetaCompleted = createBoardMetaCompleted({
    name: `${name}-meta-completed`,
    collection: collectionFactory,
    collectionId,
    ...(runsElsewhere !== undefined ? { runsElsewhere } : {}),
  });

  const claimStepName = `${name}-worker-claim`;
  const claimTask = createClaimTask({
    name: claimStepName,
    collection: collectionFactory,
    claimOrder,
    workerId: (ctx) => resolveWorkerIdFromCtx(ctx, name),
  });

  // Run state installed on the request at the top of the outer sequencer and cleared on both
  // completion and error, so a re-entered board starts fresh. Per request, not per definition.
  const installFlowState = createInstallBoardFlowState({
    name,
    collectionId,
    flowPolicy: flowPolicyConfig,
    toolCache,
    collection: collectionFactory,
  });
  const teardownFlowState = createTeardownBoardFlowState({ name });

  // A dispatcher assignee routes to a block that puts the claimed row through the dispatch seam
  // instead of running it; the drain's shape is unchanged. Keyed by assignee, not block identity
  // (one dispatcher may sit at two assignees). The dispatch carries the board's binding (its id
  // and its one claim gate) so `defineFlow` can put the addressed entry behind this board's gate.
  const dispatchByAssignee = new Map<string, TaskWorker>();
  let floorDispatch: TaskWorker | undefined;
  let newSessionDispatch: TaskWorker | undefined;
  // A plan board's drain waits on every row it hands over.
  const planWaits = mode === "plan" ? { collection: collectionFactory } : undefined;
  // The entry the filer's pass runs in: a plan board's rows owe only the drain's resume; every
  // other board's owe `onTaskSettled`.
  const passEntry =
    mode === "plan" ? (collectionDeclaration?.__taskCollection.delivery?.passEntry ?? TASK_SETTLED_ENTRY) : TASK_SETTLED_ENTRY;
  if (boardId !== undefined && allDispatchers.length > 0) {
    // A board that hands rows out delivers each ending to its filer's `onTaskSettled`; a plan
    // board's endings just resume its drain.
    if (collectionDeclaration !== undefined) markDelegating(collectionDeclaration, mode === "plan" ? { notices: false } : {});
    const gate = createTaskGate({
      name,
      boardId,
      collection: collectionFactory,
      ...(collectionInSession !== undefined ? { collectionInSession } : {}),
      // The board's failure policy decides the child's outcome as it decides the drain's.
      onError,
      // The gated entry is reached by a task dispatch, not through the drain,
      // so it has to declare the board's durable collection itself.
      ...(drainUses !== undefined ? { uses: drainUses } : {}),
    });
    for (const assignee of allDispatchers) {
      if (assignee.kind === "newSession") {
        newSessionDispatch = createTaskDispatch({
          // A wire value, kept: a router's recorded decision names it.
          name: `${name}-to-new-session`,
          boardId,
          address: assignee.dispatch,
          // An entry that reads tasks off a ledger by id takes this board's rows through its own gate.
          binding: { boardId, gate, viaEntrySource: true },
          ...(planWaits !== undefined ? { wait: planWaits } : {}),
        });
        continue;
      }
      if (assignee.kind === "floor") {
        // The fallback stands in for every assignee the board does not name,
        // so its dispatch carries no assignee: each row goes over under its own.
        floorDispatch = createTaskDispatch({
          // A router's recorded decision names it, so a resumed request reselects the same route.
          name: `${name}-dispatch-fallback`,
          boardId,
          address: assignee.dispatch,
          binding: { boardId, gate, requiresInternal: [passEntry] },
          ...(planWaits !== undefined ? { wait: planWaits } : {}),
        });
        continue;
      }
      if (assignee.kind !== "named") continue;
      dispatchByAssignee.set(
        assignee.name,
        createTaskDispatch({
          name: `${name}-dispatch-${assignee.name}`,
          boardId,
          assignee: assignee.name,
          address: assignee.dispatch,
          binding: { boardId, gate, requiresInternal: [passEntry] },
          ...(planWaits !== undefined ? { wait: planWaits } : {}),
        })
      );
    }
  }

  const dispatchWorkers: TaskWorker | TaskWorkerRegistry =
    typeof (workers as { run?: unknown }).run === "function"
      ? (workers as TaskWorker)
      : Object.fromEntries(
          Object.entries(workers as TaskWorkerRegistry).map(([assignee, worker]) => [
            assignee,
            dispatchByAssignee.get(assignee) ?? worker,
          ])
        );
  const dispatchDefaultWorker = floorDispatch ?? defaultWorker;

  const assigneeStep = buildWorkerStep({
    name,
    workers: dispatchWorkers,
    ...(dispatchDefaultWorker !== undefined
      ? { defaultWorker: dispatchDefaultWorker }
      : {}),
    collection: collectionFactory,
    resolveFlowPolicy: createFlowPolicyResolver(name),
  });
  // A row filed `session: "new"` goes to `newSession`, the rest to
  // the assignees. Inline or handed over is read per row, not per board.
  const workerStep =
    newSessionDispatch === undefined
      ? assigneeStep
      : utility.keyedRouter({
          name: `${name}-session-router`,
          inputSchema: taskSchema,
          outputSchema: z.unknown(),
          blocks: {
            inline: assigneeStep,
            "new-session": buildWorkerStep({
              name: `${name}-new-session`,
              workers: newSessionDispatch,
              collection: collectionFactory,
              resolveFlowPolicy: createFlowPolicyResolver(name),
            }),
          },
          select: (task: Task) => (task.session === "new" ? "new-session" : "inline"),
        });

  // The inline batch is the one place a recorder failure may be deferred: reported here and raised
  // at `raiseRecorderFailures`, so siblings finish first.
  const recorderFailure = {
    runId: (ctx: BlockContext) => currentBoardRunId(name, ctx),
    onRecorderFailure: "defer" as const,
  };

  const recordSuccess = createRecordSuccess({
    name: `${name}-worker-record-success`,
    collection: collectionFactory,
    recorderFailure,
  });

  const recordError = createRecordError({
    name: `${name}-worker-record-error`,
    collection: collectionFactory,
    onError,
    recorderFailure,
  });

  const raiseRecorderFailures = createRaiseRecorderFailures({
    name,
    runId: (ctx: BlockContext) => currentBoardRunId(name, ctx),
  });

  // The exit question's options, one object for the exit check and the wake test.
  const quiescence: BoardQuiescenceOptions = { onIdle, shouldExit, ...(runsElsewhere !== undefined ? { runsElsewhere } : {}) };
  const checkBoard = createCheckBoard({ name: `${name}-worker-check-board`, collection: collectionFactory, ...quiescence });

  // Worker body: the worker block runs directly. Its own state holds `currentClaim`, stamped by
  // the leading `.tap()`, so both recorders read the same per-iteration claim.
  const workerBody = sequencer({
    name: `${name}-worker-body`,
    // Not `taskSchema` as the input generic: `typeof taskSchema` in this type chain OOMs TypeScript.
    stateSchema: taskBoardWorkerBodyStateSchema,
  })
    .tap(async (task: Task, ctx) => {
      // First statements, before any await: past the first `await` the claim slot and lease scope
      // publish to nobody.
      openWorkerClaimScope();
      return withLeaseRenewalScope(async () => {
        // The one mint site for this board's claim tickets; `task` is what `claim()` returned, so this
        // is this worker's attempt. The board id comes from the resolved ref: a factory board's closure
        // id is `"factory-supplied"`, and minting from it would refuse every write-back.
        const boardCollection = await collectionFactory(ctx);
        // On a per-session board the ticket names the session the claim was taken on.
        const ticket = ticketForClaim(
          boardCollection.collectionId,
          task,
          boardCollection.session
        );
        // Both recorders scope their write-back to this claim.
        await ctx.sequencer!.patchState({ currentClaim: ticket });
        // Stamp items the worker emits with the task id, for correct per-task attribution under
        // concurrency and across `loopBack` turns.
        ctx._markTaskScope?.(task.id);
        // Also on the per-worker AsyncLocalStorage seam, so cache writes attribute to this task and task
        // tools present the ticket without the model seeing it.
        stampCurrentClaim(ticket, ctx);
        // Renew the lease while working, so a lapsed lease means "no live worker". On the seam because
        // an AbortController isn't state, and `workerBody` is shared by every worker.
        stampLeaseRenewal(
          startLeaseRenewal({
            collection: boardCollection,
            ticket,
            claimedTask: task,
            signal: ctx.signal,
          })
        );
      });
    })
    // The worker runs under the driver's lease-loss signal. Stopping it saves cost; the write fence
    // is what makes dispatch safe.
    .step(workerStep, {
      abortSignal: () => currentLeaseRenewal()?.signal,
      // A worker that calls `ctx.suspend()` exits through neither recorder (`SuspensionError`
      // bypasses `.rescue()`), so the driver would renew a parked worker's task forever and nothing
      // could recover it. Stop renewal only on that exit: on the others a recorder still owes a
      // ticket-fenced write, and stopping first could have it refused on a lapsed lease.
      onSettled: (_ctx, outcome) => {
        if (outcome === "suspended") currentLeaseRenewal()?.stop();
      },
    })
    .tap(recordSuccess)
    .rescue([{ block: recordError }]);

  function makeWorker(workerId: number) {
    // Per-worker cell holding the resolved ref: the `.waitForCondition` predicate gets no ctx, so a
    // leading `.tap` captures it. Resolving once per worker is safe because every resolution in one
    // request reads one task set (see `tasks/collection/resource-backed.ts`).
    const cell: {
      collection?: TaskCollectionRef;
      wakeFilter?: (item: OutputItem) => boolean;
    } = {};

    const idleWait = sequencer({
      name: `${name}-worker-${workerId}-idle-wait`,
      inputSchema: z.unknown(),
      // Feeds the same `.stepIf` gates as `claimTask`, so it must produce a `ClaimResult`; the
      // trailing `.map` erases the schema, so the runtime exit gate enforces it.
      outputSchema: claimResultSchema,
    })
      .tap(async (_input, ctx) => {
        if (cell.collection === undefined) {
          cell.collection = await collectionFactory(ctx);
          cell.wakeFilter = onTaskChangeFor(cell.collection.collectionId);
        }
        // Pay owed cascades before the exit check reads the rows: a row behind a dead dependency is never
        // claimable and would stall the drain. Only once nothing is claimable and the payer would cancel
        // a row now, since paying reads the store.
        if (owesATouch(cell.collection.list(), cell.collection.now())) await cell.collection.payOwedCascades?.();
      })
      .waitForCondition(
        (items) =>
          cell.collection === undefined
            ? false
            : whenBoardClaimable(cell.collection, quiescence)(items),
        // Long timeout (`idlePollMs * 100`) as the bound on a missed wake; `loopBack` re-checks exit on
        // every wake. `wakeOn` keeps sibling workers' `resource_change` / `block_trace` items from
        // triggering a full scan each.
        {
          timeoutMs: Math.max(idlePollMs * 100, 50),
          // Deferred to the cell, which the leading `.tap` fills; open (`true`) before then.
          wakeOn: (item) =>
            cell.wakeFilter === undefined ? true : cell.wakeFilter(item),
        }
      )
      .map(() => ({ claimed: false, task: undefined as Task | undefined }));

    return sequencer({
      name: `${name}-worker-${workerId}`,
      stateSchema: taskBoardWorkerStateSchema,
    })
      .step(claimTask)
      .stepIf(
        (out: ClaimResult) => !out.claimed,
        () => undefined,
        idleWait
      )
      .stepIf(
        (out: ClaimResult) => out.claimed,
        // `task` is defined when `claimed === true`.
        (out: ClaimResult) => out.task!,
        workerBody
      )
      .step(checkBoard)
      .loopBack(claimStepName, {
        when: (v) => (v as { shouldContinue?: boolean }).shouldContinue === true,
        maxIterations,
      });
  }

  const drain = sequencer({
    name,
    stateSchema: taskBoardStateSchema,
    // Resource-backed boards install the durable collection on the drain's tree, so seed and worker
    // blocks resolve it from `ctx.resources`.
    ...(drainUses !== undefined ? { uses: drainUses } : {}),
  })
    // Install run state before seed, so a tool a seed handler calls sees it too.
    .tap(installFlowState)
    .tap(boardMetaActive)
    .tap(seedBlock)
    .forEach(
      () => Array.from({ length: concurrency }, (_, i) => i),
      (workerId: number) => makeWorker(workerId),
      {
        maxConcurrency: concurrency,
        // The per-worker wrapper is built at run time, so `defineFlow`'s walk would miss the dispatchers
        // in the worker router. Declaring the static blocks lets a flow missing a dispatched task entry
        // be refused at definition.
        blocks: [claimTask, workerBody, checkBoard],
      }
    )
    .tap(boardMetaCompleted)
    .tap(payOwedCascades)
    // Fail the run if this drain saved a result it could not announce; before teardown, which the
    // `.rescue` below still runs.
    .tap(raiseRecorderFailures)
    // Teardown on success; the `.rescue` below runs it on error, so stale run state never crosses
    // re-entries.
    .tap(teardownFlowState)
    .rescue([{ block: teardownFlowState }]);

  // A dispatched board's assignee is fixed while an attempt holds a task (the child's routing key
  // derives from it). Recorded on the ledger declaration, not the ref: another board may bind the
  // same ledger. Last, because the mark is one-way and must not survive a construction that throws.
  if (dispatchers.length > 0 && isDefinedTaskCollection(collectionConfig)) {
    freezeLedgerAssignee(collectionConfig);
  }

  // `resolveCollectionBinding` maps the backing onto every downstream wiring, so `uses:
  // [board.capability]` gets a typed accessor regardless of backing.
  const handle: TaskBoardHandle<TInput, TOutput, TName, TaskBoardReach<TCollection>> = {
    drain,
    collectionId,
    capability,
    backing,
    mode,
    ...(boardId !== undefined ? { boardId } : {}),
    dispatchers,
    hasIdlessInitialTasks,
    caps,
  };
  // So `taskToolActions(board)` reaches the rows through the drain's resolver without a public field.
  recordBoardResolver(handle, collectionFactory);
  return handle;
}

// ---------------------------------------------------------------------------
// Internals

/**
 * Read a board's `newSession`: a task dispatcher, on a plan board.
 *
 * @throws {Error} naming the board and the fix, for anything else.
 */
function resolveNewSession(
  name: string,
  mode: TaskBoardMode,
  newSession: TaskDispatcherBlock | undefined
): DispatchingAssignee | undefined {
  if (newSession === undefined) return undefined;
  if (!isTaskDispatcher(newSession)) {
    throw new Error(
      `[task-board] "${name}" newSession is not a task dispatcher. Put a ` +
        `\`dispatcher({ action, session })\` there, naming the task entry that a task filed ` +
        `\`session: "new"\` runs in.`
    );
  }
  if (mode !== "plan") {
    throw new Error(
      `[task-board] "${name}" is a delegation board and declares newSession: a delegation ` +
        `board hands every task to another session already. Drop newSession, or drop \`mode\` ` +
        `for a plan board, whose tasks run inline unless filed \`session: "new"\`.`
    );
  }
  return { name: "", kind: "newSession", label: "newSession", dispatch: newSession.dispatch };
}
// ---------------------------------------------------------------------------

/**
 * Resolve the board's creation caps. Caps belong to the collection: they apply only when the
 * board constructs it (request/sequencer forms). With a supplied collection, cap options are
 * refused at construction.
 */
function resolveBoardCaps(
  name: string,
  config: TaskBoardConfig<any, any>
): TaskCapOptions {
  const supplied =
    typeof config.collection === "function" ||
    isDefinedTaskCollection(config.collection);
  const capsRequested =
    config.maxTotalTasks !== undefined ||
    config.maxEnqueuedTasks !== undefined ||
    config.maxTotalRetries !== undefined;

  if (supplied) {
    if (capsRequested) {
      throw new Error(
        `[task-board] "${name}" cannot take maxTotalTasks/maxEnqueuedTasks/maxTotalRetries ` +
          `together with a supplied collection — caps belong to the collection, so configure ` +
          `them where it is created (e.g. getOrCreateTaskCollection({ backing: "state", ` +
          `maxTotalTasks })). A board only applies caps to a collection it constructs itself.`
      );
    }
    return {};
  }

  // The board constructs the collection, so the defaults apply (`resolveTaskCapDefaults` owns them).
  return resolveTaskCapDefaults(`[task-board] "${name}"`, {
    maxTotalTasks: config.maxTotalTasks,
    maxEnqueuedTasks: config.maxEnqueuedTasks,
    maxTotalRetries: config.maxTotalRetries,
  });
}

/**
 * Everything that depends on the backing: the collection factory, `collectionId`, the accessor
 * capability, and (durable only) the drain's extra `uses`.
 */
interface CollectionBinding<TInput, TOutput, TName extends string, TReach extends boolean> {
  collectionFactory: (
    ctx: BlockContext
  ) => Promise<TaskCollectionRef<TInput, TOutput>>;
  collectionId: string;
  capability: DefinedCapability<
    TName,
    TaskBoardAccessor<TInput, TOutput, TReach>
  >;
  /** The once-chosen backing, surfaced on the handle. */
  backing: TaskBoardBacking;
  /** The durable collection's declaration; only the `resource` backing has one. */
  collectionDeclaration?: DefinedTaskCollection;
  /**
   * Resolve the board in a named session (a per-session ledger): the claim gate reads a dispatch's
   * row on the board of the session the dispatch names.
   */
  collectionInSession?: (
    ctx: BlockContext,
    session: string
  ) => Promise<TaskCollectionRef<TInput, TOutput>>;
  drainUses?: readonly DefinedCapability[];
}

/**
 * Map the `collection` config onto every backing-dependent wiring:
 *
 * - omitted / request spec (default): state backing on the request; reachable from any block.
 * - `DefinedTaskCollection`: resource backing, registered by an internal capability on both
 *   `board.capability`'s and the drain's `uses`.
 * - sequencer spec: state backing on `ctx.getTarget(boardName)` (or `ctx.sequencer` for the seed).
 * - factory: passed through.
 *
 * `caps` apply only where the board constructs the collection, on both factory and capability.
 */
function resolveCollectionBinding<
  TInput,
  TOutput,
  const TName extends string,
  TCollection extends TaskBoardConfig<TInput, TOutput>["collection"],
>(
  boardName: TName,
  collectionConfig: TaskBoardConfig<TInput, TOutput>["collection"],
  caps: TaskCapOptions
): CollectionBinding<TInput, TOutput, TName, TaskBoardReach<TCollection>> {
  // 1. Caller-supplied factory. Sync-or-async, normalized via `Promise.resolve`.
  if (typeof collectionConfig === "function") {
    const userFactory = collectionConfig;
    const collectionId = "factory-supplied";
    return {
      collectionFactory: (ctx) => Promise.resolve(userFactory(ctx)),
      collectionId,
      backing: "factory",
      capability: createTaskBoardCapability<TInput, TOutput, TName, TaskBoardReach<TCollection>>({
        backing: "factory",
        boardName,
        collectionId,
        factory: userFactory,
      }),
    };
  }

  // 2. Durable, resource-backed collection.
  if (isDefinedTaskCollection(collectionConfig)) {
    const definedCollection = collectionConfig;
    const resourceKey = definedCollection.__taskCollection.id;
    const collectionId = resourceKey;
    // Named apart from the public board cap so the two never collide in `flattenCapabilities`.
    const resourceCapability = defineCapability({
      name: `${boardName}__taskCollection`,
      resources: taskLedgerResources(definedCollection),
    });
    const collectionFactory = (ctx: BlockContext) =>
      resolveResourceTaskCollection<TInput, TOutput>(ctx, {
        boardName,
        resourceKey,
        collectionId,
        ledger: definedCollection,
      });
    return {
      collectionFactory,
      collectionId,
      backing: "resource",
      collectionDeclaration: definedCollection,
      ...(keepsBoardPerSession(definedCollection)
        ? {
            collectionInSession: (ctx: BlockContext, session: string) =>
              resolveResourceTaskCollection<TInput, TOutput>(ctx, {
                boardName,
                resourceKey,
                collectionId,
                ledger: definedCollection,
                session,
              }),
          }
        : {}),
      capability: createTaskBoardCapability<TInput, TOutput, TName, TaskBoardReach<TCollection>>({
        backing: "resource",
        boardName,
        collectionId,
        resourceKey,
        resourceCapability,
        ledger: definedCollection,
      }),
      drainUses: [resourceCapability],
    };
  }

  // 3. Sequencer opt-in.
  if (collectionConfig !== undefined && collectionConfig.backing === "sequencer") {
    const { collectionId, stateKey } = collectionConfig;
    // The `ctx.sequencer` fallback is the drain's only (its seed handler runs under the board
    // sequencer). The capability accessor uses `getTarget` only, so a sibling can't write to the
    // wrong state.
    const collectionFactory = (ctx: BlockContext) => {
      const target = ctx.getTarget<Record<string, unknown>>(boardName);
      const stateRef = (target ?? ctx.sequencer) as
        | StateRef<Record<string, unknown>>
        | undefined;
      if (stateRef === undefined) {
        throw new Error(
          `[task-board] sequencer-backed collection "${collectionId}" requires either ctx.getTarget("${boardName}") or ctx.sequencer — call this block inside the board sequencer`
        );
      }
      return getOrCreateTaskCollection<TInput, TOutput>({
        ctx,
        backing: "state",
        collectionId,
        state: stateRef,
        stateKey,
        ...caps,
      });
    };
    return {
      collectionFactory,
      collectionId,
      backing: "sequencer",
      capability: createTaskBoardCapability<TInput, TOutput, TName, TaskBoardReach<TCollection>>({
        backing: "sequencer",
        boardName,
        collectionId,
        stateKey,
        ...caps,
      }),
    };
  }

  // 4. Request (default) — omitted collection, or a request spec. `collectionId`
  // defaults to the board name so an omitted collection needs no fields at all.
  const collectionId = collectionConfig?.collectionId ?? boardName;
  const stateKey = collectionConfig?.stateKey;
  const collectionFactory = (ctx: BlockContext) =>
    getOrCreateTaskCollection<TInput, TOutput>({
      ctx,
      backing: "state",
      collectionId,
      stateKey,
      ...caps,
    });
  return {
    collectionFactory,
    collectionId,
    backing: "request",
    capability: createTaskBoardCapability<TInput, TOutput, TName, TaskBoardReach<TCollection>>({
      backing: "request",
      boardName,
      collectionId,
      stateKey,
      ...caps,
    }),
  };
}

/**
 * A stable per-worker id from the ctx (the instance id includes the forEach index), or a
 * board-prefixed default without identity.
 */
function resolveWorkerIdFromCtx(ctx: BlockContext, boardName: string): string {
  const identity = (ctx as { _blockIdentity?: { blockInstanceId?: string } })
    ._blockIdentity;
  const instanceId = identity?.blockInstanceId;
  if (instanceId !== undefined && instanceId.length > 0) return instanceId;
  return `${boardName}-worker`;
}
