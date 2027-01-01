/**
 * `getOrCreateTaskCollection({ backing, ... })`: build a `TaskCollectionRef` over atomic state
 * (`"state"`: a ref you pass, or the request) or a resource collection (`"resource"`), emitting
 * each lifecycle transition as a `task-change` data item keyed `${collectionId}/${taskId}` so the
 * client keeps the latest per task.
 */
import type { JsonObject } from "@flow-state-dev/core";
import { requestHostOf, publishBoardChange, publishBoardInsert, recordBoardRead, runningSessionOf } from "@flow-state-dev/core/internal";
import type { ItemVisibility, OutputItem } from "@flow-state-dev/core/items";
import type {
  BlockContext,
  RequestScopeHandle,
  ResourceCollectionRef,
  StateRef,
} from "@flow-state-dev/core/types";
import type { TaskCollectionRef } from "./types";
import type { Task, TaskClaimIdentity } from "../schema/task";
import { toEmittedTask, type TaskChangeEvent } from "./change-event";
import { createStateBackedTaskCollection } from "./state-backed";
import { createResourceBackedTaskCollection } from "./resource-backed";
import { tasksUnderAcrossSessions } from "../helpers/task-tree";
import { isDefinedTaskCollection, keepsBoardPerSession } from "./define-task-collection";

import { TASK_CHANGE_DATA_TYPE } from "@flow-state-dev/contracts/items/task-attribution";
import { createDelivery } from "../notice/delivery";
import type { TaskCapOptions } from "./task-caps";
import type { FilingStamp } from "./internal";

/** Common options shared by both backings. */
interface CommonOptions {
  collectionId: string;
  /** Clock injection for tests. Default: `Date.now`. */
  now?: () => number;
  /**
   * Visibility of the emitted `task-change` items. Default `{ client: true, history: false }`: they
   * drive the live `<Plan />` UI and never enter a model's history.
   */
  changeVisibility?: ItemVisibility;
}

/**
 * Atomic-state backing options: tasks live as a `Record<id, Task>` written through the state's
 * CAS-guarded `atomicState`.
 *
 * - **`state` passed** (e.g. `ctx.sequencer`): at `[stateKey]`, default `"tasks"`. Durability
 *   follows the ref; only a sequencer's state is checkpointed.
 * - **`state` omitted**: on the request, at `[stateKey]`, default the `collectionId`; ends with
 *   the request.
 *
 * The caps are accepted here and not on {@link ResourceBackingSpec}, where nothing enforces them
 * (see `task-caps.ts`).
 */
export interface StateBackingSpec extends CommonOptions, TaskCapOptions {
  backing: "state";
  /**
   * The atomic state that holds the tasks; omit to keep them on the request. Its schema must have a
   * record at `[stateKey]`, declared as `z.record(z.string(), z.unknown())` as `taskBoardStateSchema`
   * does, not with `taskSchema` values: one task under a removed status fails a typed map, so a
   * sequencer's state stops checkpointing and the same map kept in session, user or org state reads
   * as empty.
   */
  state?: StateRef<Record<string, unknown>>;
  /**
   * Field holding the `Record<id, Task>`. Default `"tasks"` on a passed `state`, else the
   * `collectionId`.
   */
  stateKey?: string;
}

/** Resource-collection backing options. */
export interface ResourceBackingSpec extends CommonOptions {
  backing: "resource";
  /** The parameterized resource collection ref. Pattern: `someTopic/{id}`. */
  collection: ResourceCollectionRef<JsonObject>;
  /**
   * Refuse `setAssignee` on a `running` task. Set by a task board with dispatcher assignees,
   * whose child's routing key is derived from the assignee.
   */
  immutableAssignee?: boolean;
  /**
   * The session whose board `collection` is, when the caller reached another session's. Absent, a
   * session-scoped ledger's board is the running session's.
   */
  session?: string;
  /**
   * The conversation a view reads this board for, in place of the running session (a user view runs
   * in none), so notices are heard on its topic. Must be an id the owner check admitted.
   */
  readFor?: string;
}

export type GetOrCreateTaskCollectionOptions =
  | (StateBackingSpec & { ctx: BlockContext })
  | (ResourceBackingSpec & { ctx: BlockContext });

/**
 * Build a TaskCollectionRef against the chosen backing; the caller declares the storage.
 *
 * ```ts
 * const tasks = await getOrCreateTaskCollection({
 *   ctx,
 *   backing: "state",
 *   state: ctx.sequencer!,
 *   collectionId: "my-plan",
 * });
 * ```
 *
 * Throws, before touching storage, on an unknown `backing` or an empty `state`. Always `async`;
 * the resource backing hydrates a read-mirror at construction.
 */
export async function getOrCreateTaskCollection<TInput = unknown, TOutput = unknown>(
  options: GetOrCreateTaskCollectionOptions
): Promise<TaskCollectionRef<TInput, TOutput>> {
  assertKnownBacking(options);

  // Item-log accessor for `TaskHandle.items()`, duck-typed against `ctx.response`; `[]` when a mock
  // context has none.
  const getItems = (): readonly OutputItem[] => {
    const r = options.ctx.response as
      | { getItems?: () => readonly OutputItem[] }
      | undefined;
    return r?.getItems?.() ?? [];
  };

  // Read once at construction, so the write path never holds a context.
  const claimIdentity = readClaimIdentity(options.ctx);
  // Who is adding tasks through this ref: the session owner, server-set.
  const createdBy = runningSessionOf(options.ctx)?.userId;
  // Where they file it, and the host's question deadline: server-set.
  const filing = filingStampOf(options.ctx);

  // The engine returns the ledger declaration as the resource handle's config.
  const config = options.backing === "resource" ? options.collection.config : undefined;
  const ledger = isDefinedTaskCollection(config) ? config.__taskCollection : undefined;
  const session =
    options.backing === "resource" ? boardSessionOf(options, isDefinedTaskCollection(config) && keepsBoardPerSession(config)) : undefined;

  // A board notice for every committed write, to the session that filed the row (else the board's
  // session, else the running one); server-written.

  const runningSession = (options.backing === "resource" ? options.readFor : undefined) ?? runningSessionOf(options.ctx)?.id;
  /** The session an entry's board notices go to: the one rule for the publish and for a view's read of the board. */
  const filerOf = (task: Task): string | undefined => task.filer?.sessionId ?? session ?? runningSession;
  const onWrite = (task: Task): void => {
    const filer = filerOf(task);
    // Names the task: the board's read hides no row from any reader of the session, so its id may go out.
    if (filer !== undefined) publishBoardChange(options.ctx, { sessionId: filer, board: options.collectionId, taskId: task.id });
  };
  const onChange = (event: TaskChangeEvent): void => {
    // The notice beside the item: the item goes on the writing session's stream.
    onWrite(event.task);
    // A row added to a ledger also goes out on the ledger's own scope
    // topic, so a view that never named its filer's session still hears it.
    if (event.kind === "added" && options.backing === "resource") {
      publishBoardInsert(options.ctx, {
        board: options.collectionId,
        taskId: event.task.id,
        ledger: options.collection,
      });
    }
    options.ctx.emit.data(
      TASK_CHANGE_DATA_TYPE,
      {
        collectionId: event.collectionId,
        taskId: event.taskId,
        kind: event.kind,
        // The one boundary that spreads a whole row to a client, so server-only fields are dropped here.
        task: toEmittedTask(event.task),
        ...(event.prevStatus !== undefined ? { prevStatus: event.prevStatus } : {}),
      },
      {
        key: `${event.collectionId}/${event.taskId}`,
        itemVisibility: options.changeVisibility ?? { client: true, history: false },
      }
    );
  };

  if (options.backing === "state") {
    const passed = options.state;
    return createStateBackedTaskCollection<TInput, TOutput>({
      collectionId: options.collectionId,
      state: passed ?? requestStateRef(options.ctx.request),
      // `tasks` on a passed ref, the collectionId on the request, so boards in one request stay apart.
      stateKey: options.stateKey ?? (passed ? "tasks" : options.collectionId),
      onChange,
      onWrite,
      getItems,
      now: options.now,
      claimIdentity,
      ...(createdBy !== undefined ? { createdBy } : {}),
      filing,
      maxTotalTasks: options.maxTotalTasks,
      maxEnqueuedTasks: options.maxEnqueuedTasks,
      maxTotalRetries: options.maxTotalRetries,
    });
  }

  const { recordEnding, settings, cascadeFiled: filed, delivery: declaredDelivery } = ledger ?? {};
  const ctx = options.ctx;
  // A ledger a board hands rows out from delivers each ending to its filer,
  // bound to this request; and stamps the filer on each row it files.
  const sessionId = runningSessionOf(ctx)?.id;
  // The engine's identity of the running request, never input.
  const requestId = ctx.request.identity.id;
  const delivery =
    declaredDelivery !== undefined && sessionId !== undefined
      ? {
          ownSession: sessionId,
          ownRequest: requestId,
          hooks: createDelivery(ctx, declaredDelivery, {
            collectionId: options.collectionId,
            ...(session !== undefined ? { session } : {}),
          }),
        }
      : undefined;
  const ref = await createResourceBackedTaskCollection<TInput, TOutput>({
    collectionId: options.collectionId,
    collection: options.collection,
    onChange,
    onWrite,
    getItems,
    now: options.now,
    claimIdentity,
    ...(createdBy !== undefined ? { createdBy } : {}),
    filing,
    immutableAssignee: options.immutableAssignee,
    ...(session !== undefined ? { session } : {}),
    // A board kept per session reads a tree across the boards its tasks' sessions filed on.
    ...(session !== undefined ? { readTree: (id: string) => tasksUnderAcrossSessions(ctx, options.collectionId, id) } : {}),
    ...(recordEnding !== undefined ? { recordEnding } : {}),
    ...(settings !== undefined ? { settings } : {}),
    ...(filed !== undefined ? { cascadeFiled: { owes: filed.owes, pay: (row: Task) => filed.pay(ctx, row) } } : {}),
    ...(delivery !== undefined ? { delivery } : {}),
  });
  // In a view, the board is heard on its own notices: every write publishes on the session
  // `filerOf` names, and added rows also on the ledger's scope topic.
  const filers = [runningSession, ...ref.list().map(filerOf)].filter((id): id is string => id !== undefined);
  recordBoardRead(ctx, {
    board: options.collectionId,
    sessionIds: filers,
    ledger: options.collection,
  });
  return ref;
}

/**
 * The session whose board a resource-backed resolution reads on a ledger kept per session: the
 * one reached, else the running session. Refused on any other ledger.
 */
function boardSessionOf(options: ResourceBackingSpec & { ctx: BlockContext }, perSession: boolean): string | undefined {
  if (!perSession) {
    if (options.session !== undefined) {
      throw new Error(
        `[tasks] getOrCreateTaskCollection("${options.collectionId}"): a session was named ` +
          `(${JSON.stringify(options.session)}), but this ledger keeps no board per session.`
      );
    }
    return undefined;
  }
  return options.session ?? runningSessionOf(options.ctx)?.id;
}

/**
 * Reject a backing this factory does not build, naming the valid ones, before any storage is
 * read (for untyped callers).
 */
function assertKnownBacking(options: GetOrCreateTaskCollectionOptions): void {
  const raw = options as { backing?: unknown; collectionId?: unknown; state?: unknown };
  const where = `[tasks] getOrCreateTaskCollection("${String(raw.collectionId)}")`;
  if (raw.backing !== "state" && raw.backing !== "resource") {
    throw new Error(
      `${where}: unknown backing ${JSON.stringify(raw.backing)}. ` +
        'Valid backings: "state", "resource".'
    );
  }
  // An explicit `state: undefined` must not quietly become "on the request":
  // that would put the board's tasks on a different state, at a different slot.
  if (raw.backing === "state" && "state" in raw && raw.state == null) {
    throw new Error(
      `${where}: \`state\` was passed but is ${String(raw.state)}. Pass a state ref, ` +
        "or leave `state` out to keep tasks on the request."
    );
  }
}

/**
 * The execution coordinate a claim on this board records, from `ctx.request` / `ctx.session`.
 * `undefined` where no session runs (a user view), never a partial identity.
 */
function readClaimIdentity(ctx: BlockContext): TaskClaimIdentity | undefined {
  const requestId = ctx.request.identity.id;
  const sessionId = runningSessionOf(ctx)?.id;
  if (sessionId === undefined) return undefined;
  const tenantId = ctx.request.identity.tenantId;
  return {
    sessionId,
    requestId,
    ...(tenantId !== undefined ? { tenantId } : {}),
  };
}

/**
 * What every row this ref files is stamped with beside its filer: the filing request's verified
 * tenant and org, and the host's deadline for a person's stop (`RequestHost.userDeadlineMs`).
 * Server-set.
 */
function filingStampOf(ctx: BlockContext): FilingStamp {
  const identity = ctx.request?.identity ?? runningSessionOf(ctx);
  const tenantId = identity?.tenantId;
  const orgId = identity?.orgId;
  const holdDueMs = requestHostOf(ctx)?.userDeadlineMs;
  return {
    ...(tenantId !== undefined || orgId !== undefined
      ? { filedUnder: { ...(tenantId !== undefined ? { tenantId } : {}), ...(orgId !== undefined ? { orgId } : {}) } }
      : {}),
    ...(typeof holdDueMs === "number" && holdDueMs > 0 ? { holdDueMs } : {}),
  };
}

/**
 * Adapt `ctx.request` to the `StateRef` the state backing expects (the omitted-`state` case), so
 * request boards and passed-ref boards share one mutation engine.
 */
function requestStateRef(
  request: RequestScopeHandle
): StateRef<Record<string, unknown>> {
  return {
    name: "request",
    instanceId: request.identity.id,
    // Live getter: the CAS path reads current state through it; a snapshot would desync.
    get state() {
      return request.state;
    },
    input: undefined,
    patchState: request.patchState.bind(request),
    setState: request.setState.bind(request),
    incState: request.incState.bind(request),
    pushState: request.pushState.bind(request),
    setStateRecord: request.setStateRecord.bind(request),
    deleteStateRecord: request.deleteStateRecord.bind(request),
    atomicState: request.atomicState.bind(request),
  };
}
