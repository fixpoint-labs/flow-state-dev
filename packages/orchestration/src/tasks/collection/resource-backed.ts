/**
 * Resource-collection-backed task collection: tasks are instances of a parameterized resource
 * collection (`tasks/{id}`, scoped session/user/org), for a collection that outlives one request.
 * Per-task CAS rides `ResourceRef.updateState`.
 *
 * Claim: list candidates, sort and filter, then `updateState` the first, re-checking eligibility
 * inside the updater on the freshest state. A version conflict re-runs the mutator, so the loser
 * sees the winner's `running` row and skips it: a lost race is no task, never an error or a
 * second holder. That holds within one process (the filesystem store locks per key in-process);
 * use SQLite or Postgres when two processes share a board.
 *
 * Resource reads are async, so construction hydrates a sync mirror of live resource refs, shared
 * by every resolution over the same resource-collection instance: within a request, a task added
 * through any resolution is visible to all (a parked `.waitForCondition` worker relies on this).
 * Another concurrent request's writes are not guaranteed visible (a lazily-prefetched collection
 * may import them on first read). Removals reconcile at each resolution (`reconcileTaskSet`).
 *
 * The mirror never holds the whole board. Construction reads the tasks in play through the
 * ledger's phase index (`./phase`), plus each open task's dependencies by id; any other row is
 * read by id when a write or a filing names it, and history a page at a time (`page`). So a
 * request on a long board costs its open work, however many finished tasks the board holds.
 *
 * This file is the storage (mirror, one conditional write per row, re-reads, the ledger's
 * delivery); every `TaskCollectionRef` method is the method table's (`./method-table`).
 */
import type { JsonObject } from "@flow-state-dev/core";
import type { OutputItem } from "@flow-state-dev/core/items";
import type { ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import { readCommitted, updateStateWith } from "@flow-state-dev/core/helpers";
import type { Task, TaskClaimIdentity, TaskStatus } from "../schema/task";
import { isTaskStatus, isTerminalStatus } from "../schema/task-status";
import { assertTaskLedgerIndexes, TASK_CAUSE_INDEX, TASK_PARENT_INDEX, TASK_FOLLOW_UP_INDEX, TASK_PHASE_INDEX, TASK_RUN_SESSION_INDEX } from "./define-task-collection";
import { PHASES_IN_PLAY } from "./phase";
import type { TaskCollectionRef, TaskWriteDeclineReason } from "./types";
import { leaseLapsed, readAbandonments, type FilingStamp } from "./internal";
import type { TaskEndingRecorder } from "./ending";
import type { DeliveryHooks } from "../notice/delivery";
import { LAPSED_SLOT_CHECK_MS, owesUntakenNotice, resendNowPatch, taskFiler } from "../notice/task-notice";
import type { TaskChangeEvent } from "./change-event";
import type { TaskSettingsSupport } from "./filing";
import type { TaskFiledCascade } from "./cascade";
import {
  createTaskMethodTable,
  type TaskDecision,
  type TaskWritten,
  type TaskBoardView,
  type TaskStorage,
  type TaskStorageDelivery,
} from "./method-table";


/**
 * Module-private signal that a write declined, thrown inside `updateState`'s updater and caught
 * around the call into a `declined` value. A throw, not returning `current`: `updateState`
 * persists and notifies unconditionally, so an unchanged return would announce a
 * `resource_change` for a write that didn't happen. Throwing skips both, atomically.
 */
class WriteDeclined extends Error {
  readonly reason: TaskWriteDeclineReason;
  readonly status: TaskStatus;

  constructor(reason: TaskWriteDeclineReason, status: TaskStatus) {
    super(`[tasks] write declined (${reason})`);
    this.name = "WriteDeclined";
    this.reason = reason;
    this.status = status;
  }
}

export interface ResourceBackedOptions {
  collectionId: string;
  /** The parameterized resource collection ref. Pattern must be `someTopic/{id}` style. */
  collection: ResourceCollectionRef<JsonObject>;
  /** Fired after every successful task mutation (wired to `ctx.emit.data` by the factory). */
  onChange?: (event: TaskChangeEvent) => void;
  /**
   * Fired after a committed write that is no lifecycle change (a run's spend, a
   * cleared marker): with `onChange`, every row write reaches one of the two.
   */
  onWrite?: (task: Task) => void;
  /** Item-log accessor for `TaskHandle.items()`, read at call time. Omitted: `items()` is `[]`. */
  getItems?: () => readonly OutputItem[];
  /** Clock injection for tests. Default: `Date.now`. */
  now?: () => number;
  /** Execution coordinate stamped onto `task.claimedBy` at claim time. */
  claimIdentity?: TaskClaimIdentity;
  /** The user stamped onto every task added (`task.createdBy`). */
  createdBy?: string;
  /**
   * Refuse `setAssignee` on a `running` task: set by a board with dispatcher assignees, whose
   * routing key derives from the assignee. Only this backing carries it, since a dispatched board
   * must be durable.
   */
  immutableAssignee?: boolean;
  /** The session whose board `collection` is, reported as the ref's `session`. */
  session?: string;
  /** A task's tree across the boards its sessions filed on, for a board kept per session. */
  readTree?: (id: string) => Promise<Task[] | undefined>;
  /** The ledger's ending recorder, run inside every write that records an ending (`./ending`). */
  recordEnding?: TaskEndingRecorder;
  /**
   * The filing settings this board honours (`defineTaskCollection({ settings })`). Omitted, only the defaults.
   */
  settings?: TaskSettingsSupport;
  /** What every row this collection files is stamped with beside its filer. */
  filing?: FilingStamp;
  /** The board's payer for tasks a task filed, bound to the running context. */
  cascadeFiled?: TaskFiledCascade;
  /**
   * The ledger's delivery, bound to the running request: the filing session and the hooks run
   * around writes that may end a row.
   */
  delivery?: {
    ownSession: string;
    /** The running request, by its engine identity: stamped as the filing request of each row it files in its own session. */
    ownRequest?: string;
    hooks: DeliveryHooks;
  };
}

// Ordinary reads use committed resource state; CAS retries read the updater's current value.
type StoredTask = Task & JsonObject;

/**
 * Per-resource-collection task-set record (see the file header). Keyed on the collection handle
 * instance, never the id string: the registry hands one handle per execution context and scope
 * instance, so same-named boards in two sessions stay separate. A `WeakMap`, so it lives exactly
 * as long as the handle.
 */
const taskSets = new WeakMap<
  ResourceCollectionRef<StoredTask>,
  Map<string, ResourceRef<StoredTask>>
>();

/** The task-set records whose tasks in play this request has read from the store. */
const readInPlay = new WeakSet<Map<string, ResourceRef<StoredTask>>>();

/** Get (or create) the task-set record shared across resolutions of `collection`. */
function sharedTaskSet(
  collection: ResourceCollectionRef<StoredTask>
): Map<string, ResourceRef<StoredTask>> {
  const existing = taskSets.get(collection);
  if (existing !== undefined) return existing;
  const created = new Map<string, ResourceRef<StoredTask>>();
  taskSets.set(collection, created);
  return created;
}

/** The rows in play on the store: every row the phase index finds `open` or `owed`. */
async function readTasksInPlay(collection: ResourceCollectionRef<StoredTask>): Promise<ResourceRef<StoredTask>[]> {
  const found = await Promise.all(PHASES_IN_PLAY.map((phase) => collection.findBy(TASK_PHASE_INDEX, phase)));
  return found.flat();
}

/** Filing order: oldest first, then by id. The order a board in memory lists its rows in. */
function byFiling(a: Task, b: Task): number {
  return (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Whether a ref reads a usable task: a removed instance or a malformed record reads no id. */
function hasTaskId(ref: ResourceRef<StoredTask>): boolean {
  const id = ref.state.id;
  return typeof id === "string" && id.length > 0;
}

/**
 * Add stored tasks in play the mirror doesn't hold yet (rows another process filed), for a
 * touch's sweep. Never retires; {@link reconcileTaskSet} owns that.
 */
async function adoptUnknownRows(
  mirror: Map<string, ResourceRef<StoredTask>>,
  collection: ResourceCollectionRef<StoredTask>
): Promise<void> {
  for (const ref of await readTasksInPlay(collection)) {
    if (hasTaskId(ref) && !mirror.has(ref.state.id)) mirror.set(ref.state.id, ref);
  }
}

/**
 * Bring the shared record in line with the store: adopt every task in play and drop every task
 * the store no longer has. Both halves matter:
 *
 * - merge-only leaks ghosts after a `delete()` or capacity eviction;
 * - replace-all loses ids a sibling resolution inserted while the read was awaited;
 * - retiring by id would drop a same-id replacement made during the read.
 *
 * So the cleanup retires a specific ref: each entry captured before the read is dropped only if
 * the record still points at that object and that ref reads no task now. An entry the read did
 * not find in play may have finished since; it stays, as read. Entries that changed identity or
 * appeared during the await are newer than the snapshot and stay.
 *
 * A ref removed after the snapshot materialized reads `{}` with no id (an envelope can't be
 * defaulted); it is skipped by the id guard, as is a malformed record. Overlapping passes are
 * safe: retiring is identity-gated and refs for one key are interchangeable.
 */
async function reconcileTaskSet(
  mirror: Map<string, ResourceRef<StoredTask>>,
  collection: ResourceCollectionRef<StoredTask>
): Promise<void> {
  // The exact entries this pass is allowed to retire, captured before the read.
  const retirable = new Map(mirror);
  // The store is read once per request, as a prefetched board was: a later resolution in the same
  // request answers from what the first read, and only retires what it removed since.
  const listed = readInPlay.has(mirror) ? [] : await readTasksInPlay(collection);
  readInPlay.add(mirror);

  const stored = new Set<string>();
  for (const ref of listed) {
    // No usable id: the instance went away mid-read, or the record is malformed. Adopting it would
    // plant an unaddressable phantom; leaving it out lets a prior entry be retired.
    if (!hasTaskId(ref)) continue;
    stored.add(ref.state.id);
    mirror.set(ref.state.id, ref);
  }

  for (const [id, refBeforeRead] of retirable) {
    if (stored.has(id) || hasTaskId(refBeforeRead)) continue;
    // Identity, not key presence: only retire the object we decided to retire.
    if (mirror.get(id) === refBeforeRead) mirror.delete(id);
  }
}

/** Create a resource-backed `TaskCollectionRef`; async to hydrate the sync mirror once. */
export async function createResourceBackedTaskCollection<TInput = unknown, TOutput = unknown>(
  options: ResourceBackedOptions
): Promise<TaskCollectionRef<TInput, TOutput>> {
  const now = options.now ?? Date.now;
  const delivery = options.delivery;

  // Shared mirror of live refs (see `taskSets`); construction reconciles it against the store
  // (`reconcileTaskSet`).
  const collection = options.collection as ResourceCollectionRef<StoredTask>;
  assertTaskLedgerIndexes(options.collectionId, collection.config);
  const mirror = sharedTaskSet(collection);

  /** Read one row by id into the mirror, when it isn't there: one row read, or none. */
  async function readById(id: string): Promise<void> {
    if (mirror.has(id)) return;
    const ref = await collection.getOptional(id);
    if (ref !== undefined && hasTaskId(ref) && !mirror.has(id)) mirror.set(id, ref);
  }

  await reconcileTaskSet(mirror, collection);
  // An open task's dependencies are read by id: a finished one decides whether it can be claimed.
  for (const ref of [...mirror.values()]) {
    if (isTerminalStatus(ref.state.status)) continue;
    for (const dep of ref.state.deps ?? []) await readById(dep);
  }

  /** Every row this request has read (the tasks in play, and rows read by id or page), in filing order. */
  function loadedTasks(): Task[] {
    // A row removed under the board since it was read reads no id: it is gone, not a task.
    return Array.from(mirror.values(), (ref) => ref.state)
      .filter((row) => typeof row.id === "string" && row.id.length > 0)
      .sort(byFiling);
  }

  /** The board's committed row by id, read through the mirror. */
  function lookupRow(id: string): Task | undefined {
    const row = mirror.get(id)?.state;
    return row?.id === id ? row : undefined;
  }

  /**
   * The board as this request reads it: the mirror, every ref through its live getter. That is
   * the tasks in play, and every row read by id or page since.
   */
  const board: TaskBoardView = { row: lookupRow, rows: loadedTasks };

  /**
   * One row's conditional write. A decline throws {@link WriteDeclined} out of the updater and is
   * caught here into a value; a no-change write writes `current` back.
   */
  async function writeRow<R>(id: string, decide: (row: Task, view: TaskBoardView) => TaskDecision<R>): Promise<TaskWritten<R>> {
    await readById(id);
    const ref = mirror.get(id);
    if (ref === undefined) {
      throw new Error(`[tasks] task "${id}" not found`);
    }
    try {
      return await updateStateWith<StoredTask, TaskWritten<R>>(ref, (current) => {
        const decision = decide(current, board);
        if (decision === undefined) return { state: current, result: undefined };
        if ("decline" in decision) throw new WriteDeclined(decision.decline, current.status);
        return { state: decision.row as StoredTask, result: { committed: decision.result } };
      });
    } catch (err) {
      // Only the decline is absorbed; store failures, CAS exhaustion and illegal transitions propagate.
      if (!(err instanceof WriteDeclined)) throw err;
      return { declined: err.reason, status: err.status };
    }
  }

  /** Deliver what `row` owes its filer now. Never fails the committed write. */
  async function deliverAfter(row: Task): Promise<void> {
    if (delivery === undefined) return;
    // A failure's or a cancel's notice names the tasks it cancelled. A board whose session is gone
    // can't be read: the notice goes on without them (its filer is likely gone with it, and the
    // ending is then settled undeliverable).
    if (row.status === "failed" || row.status === "cancelled") {
      await readLevels(TASK_CAUSE_INDEX, row.id).catch(() => undefined);
    }
    await delivery.hooks.afterEnding(row, loadedTasks(), async (id, patch) => {
      await ref.patchMetadata(id, patch);
    });
  }

  /**
   * Whether a write to `target` may end the row or make it ready, either owing the filer's pass.
   * Decided before the write without reading status, so it errs toward owing (a spare wake is cheap).
   */
  function mayEnd(target: TaskStatus): boolean {
    return target === "done" || target === "failed" || target === "cancelled" || target === "queued";
  }

  /**
   * The filer a new row is stamped with: the filing session (a follow-up: its root's filer), plus
   * the filing request when it runs in the filer's session, so the notice waits for it to end.
   */
  function filerFor(init: { followUpOf?: string }): Task["filer"] {
    if (delivery === undefined) return undefined;
    const root = init.followUpOf === undefined ? undefined : lookupRow(init.followUpOf);
    const sessionId = (root === undefined ? undefined : taskFiler(root)) ?? delivery.ownSession;
    const filing = sessionId === delivery.ownSession ? delivery.ownRequest : undefined;
    return { sessionId, ...(filing !== undefined ? { requestId: filing } : {}) };
  }

  /**
   * Note a row this request filed, and send what it owes as the request ends rather than at the
   * pass's next resend. Registered once per request and board. At a park the delivery owes the
   * filer's pass a wake instead.
   */
  function noteFiled(row: Task): void {
    if (delivery?.ownRequest === undefined || row.filer?.requestId !== delivery.ownRequest) return;
    sendOwedAtStop();
  }

  /**
   * Note a wait slot this request lapsed, as {@link noteFiled} does: at a park the filer's pass
   * releases it, with no row I/O at the park.
   */
  function noteLapsed(row: Task | undefined): void {
    const own = delivery?.ownRequest;
    if (own === undefined || row?.wait?.lapsed !== true || row.wait.requestId !== own) return;
    sendOwedAtStop();
  }

  /** Register, once per request and board, to send what this request's rows still owe as it ends. */
  function sendOwedAtStop(): void {
    const own = delivery?.ownRequest;
    if (delivery === undefined || own === undefined) return;
    delivery.hooks.whenRequestEnds?.(async () => {
      await adoptUnknownRows(mirror, collection);
      for (const filed of loadedTasks()) {
        if (filed.filer?.requestId !== own) continue;
        await ref.refresh?.(filed.id);
        const current = lookupRow(filed.id);
        if (current === undefined || !owesUntakenNotice(current)) continue;
        const sooner = resendNowPatch(current);
        if (Object.keys(sooner).length > 0) await ref.patchMetadata(current.id, sooner);
        await deliverAfter(lookupRow(current.id) ?? current);
      }
    });
  }

  /** The ledger's delivery, run around the writes that may end a row. */
  const deliverySteps: TaskStorageDelivery | undefined =
    delivery === undefined
      ? undefined
      : {
          // A write that may end a delegated row owes the filer's wake first.
          async beforeTransition(row, targets, guards) {
            const ending = targets.some(mayEnd);
            if (ending) await delivery.hooks.beforeEnding(row);
            const ownCancel =
              guards?.viaTool === true && targets.includes("cancelled") && taskFiler(row) === delivery.ownSession;
            return { ending, ownCancel };
          },
          afterEnding: deliverAfter,
          // A row this write could settle (lapsed lease, dead worker) owes the filer's wake now, erring
          // toward owing; any other claim owes it at the lease's end.
          async beforeClaim(row, leaseDurationMs) {
            const at = now();
            if (leaseLapsed(row, at) || readAbandonments(row) > 0) {
              await delivery.hooks.beforeEnding(row);
            } else {
              await delivery.hooks.owePassAt(row, at + leaseDurationMs);
            }
          },
          // A lapsed slot is released at its request's end, by the filer's pass after a park, or by that
          // pass after a crash. Wake first, so a crash leaves a wake that pays nothing, never a slot with none.
          async beforeLapseWait(row, gateId) {
            if (row?.wait?.gateId === gateId && row.wait.lapsed !== true) {
              // Read as lapsed: a ledger that owes no notices owes no pass for a lapsed slot either.
              await delivery.hooks.owePassAt({ ...row, wait: { ...row.wait, lapsed: true } } as Task, now() + LAPSED_SLOT_CHECK_MS);
            }
          },
          afterLapsed: noteLapsed,
          // A held ending owes the filer once released: wake first, read off the mirror, erring toward owing.
          async beforeReleaseWait(row, release, dueAt) {
            if (!release.read && row?.wait?.lapsed === true && row.wait.requestId === release.requestId) {
              await delivery.hooks.owePassAt(row, dueAt);
            }
          },
          filerFor,
        };

  /** The tasks under `id` on this board, every level, one `parent` index read a level, kept in the mirror as read. */
  function readTreeOnBoard(id: string): Promise<Task[]> {
    return readLevels(TASK_PARENT_INDEX, id);
  }

  /** The rows found from `id` through `index`, one read a level, every level, kept in the mirror as read. */
  async function readLevels(index: string, id: string): Promise<Task[]> {
    const found: Task[] = [];
    const seen = new Set<string>([id]);
    for (let level = [id]; level.length > 0; ) {
      const next: Task[] = [];
      for (const parent of level) {
        for (const ref of await collection.findBy(index, parent)) {
          if (!hasTaskId(ref) || seen.has(ref.state.id)) continue;
          seen.add(ref.state.id);
          if (!mirror.has(ref.state.id)) mirror.set(ref.state.id, ref);
          next.push(mirror.get(ref.state.id)!.state);
        }
      }
      found.push(...next);
      level = next.map((task) => task.id);
    }
    return found;
  }

  const storage: TaskStorage = {
    board,
    // A tree is read through the `parent` index: on the boards its sessions filed on, or on this one.
    readTree: options.readTree ?? readTreeOnBoard,

    async readTasks(ids) {
      for (const id of new Set(ids)) await readById(id);
    },

    async readCancelledBy(id) {
      await readLevels(TASK_CAUSE_INDEX, id);
    },

    // The rows whose ids start with `prefix`: one prefix read, kept in the mirror as read.
    async readIdsStartingWith(prefix) {
      for (const ref of await collection.list(prefix)) {
        if (hasTaskId(ref) && !mirror.has(ref.state.id)) mirror.set(ref.state.id, ref);
      }
    },

    // One session's rows, finished ones included: one index read, kept in the mirror as read.
    async readRanIn(sessionId) {
      for (const ref of await collection.findBy(TASK_RUN_SESSION_INDEX, sessionId)) {
        if (hasTaskId(ref) && !mirror.has(ref.state.id)) mirror.set(ref.state.id, ref);
      }
    },

    // One task's follow-ups, finished ones included: one index read, kept in the mirror as read.
    async readFollowUpsOf(id) {
      for (const ref of await collection.findBy(TASK_FOLLOW_UP_INDEX, id)) {
        if (hasTaskId(ref) && !mirror.has(ref.state.id)) mirror.set(ref.state.id, ref);
      }
    },

    // A row the mirror doesn't hold is read by id, as committed.
    async readCommitted(id) {
      const taskRef = mirror.get(id);
      if (taskRef === undefined) return readById(id);
      // The refresh is an unchanged write, which a store checks against the task schema: a row
      // stored under a status from before a rename fails it. Nothing moves such a row to a
      // current status, so what the mirror holds is what is committed, and it is left as stored.
      if (!isTaskStatus(taskRef.state.status)) return;
      await readCommitted(taskRef, () => undefined);
    },

    // History: one page of finished rows, newest key first, each kept in the mirror as read.
    async page({ limit, cursor }) {
      const found = await collection.findPage(TASK_PHASE_INDEX, "finished", {
        limit,
        order: "desc",
        ...(cursor !== undefined ? { after: cursor } : {}),
      });
      const tasks: Task[] = [];
      for (const ref of found.entries) {
        if (!hasTaskId(ref)) continue;
        if (!mirror.has(ref.state.id)) mirror.set(ref.state.id, ref);
        tasks.push(mirror.get(ref.state.id)!.state);
      }
      return { tasks, ...(found.next !== undefined ? { next: found.next } : {}) };
    },

    // Rows another process filed after this mirror was hydrated.
    adoptStoredRows: () => adoptUnknownRows(mirror, collection),

    write: writeRow,

    // One conditional write per row: the resource layer has no CAS across instances.
    async writeEach(select, decide, { stop, before, committed }) {
      for (const candidate of select(board)) {
        if (!mirror.has(candidate.id)) continue;
        await before?.(candidate);
        const written = await writeRow(candidate.id, decide);
        if (written === undefined || "declined" in written) continue;
        await committed(written.committed);
        if (stop?.(written.committed) === true) return;
      }
    },

    // The check reads the board outside the writes; the method table re-reads an ended dependency.
    async insert(rows, check, inserted) {
      check(board);
      for (const task of rows) {
        const created = await collection.create(task.id, task as StoredTask);
        mirror.set(task.id, created);
        inserted(task);
        noteFiled(task);
      }
    },

    // Decided on the row as stored, then deleted. There is no conditional delete across instances,
    // and none is needed: nothing moves a row under an unknown status to a current one, so a field
    // write (a label, metadata) landing between the read and the delete is removed with it.
    async remove(id, refuse) {
      await readById(id);
      const taskRef = mirror.get(id);
      if (taskRef === undefined) throw new Error(`[tasks] task "${id}" not found`);
      // A plain read of the stored row, never a write: a write back re-checks the row against the
      // task schema, which an old status fails.
      const stored = await collection.getOptional(id);
      // Removed since it was read: nothing left to remove.
      if (stored === undefined || !hasTaskId(stored)) return undefined;
      const task = stored.state;
      const declined = refuse(task);
      if (declined !== undefined) return { declined, status: task.status };
      await collection.delete(id);
      if (mirror.get(id) === taskRef) mirror.delete(id);
      return { committed: true };
    },

    // No `retryBudget`: this backing counts retries but can't enforce a budget atomically across
    // instances (see `task-caps.ts` → "Lifetime").

    recording: {
      ...(options.recordEnding !== undefined ? { recordEnding: options.recordEnding } : {}),
      // A delegated row's ending owes its filer a notice; a cascaded
      // cancel owes none when its cause shares the filer.
      ...(delivery !== undefined
        ? {
            // A ledger that owes no notices still resumes a parked wait.
            delivers: delivery.hooks.notices !== false,
            causeSharesFiler: (row: Task) => {
              const cause = row.causedBy === undefined ? undefined : lookupRow(row.causedBy);
              return cause !== undefined && taskFiler(cause) === taskFiler(row);
            },
          }
        : {}),
    },

    ...(deliverySteps !== undefined ? { delivery: deliverySteps } : {}),
  };

  const ref = createTaskMethodTable<TInput, TOutput>({
    collectionId: options.collectionId,
    ...(options.session !== undefined ? { session: options.session } : {}),
    // The one clock this collection stamps and judges leases against.
    now,
    storage,
    ...(options.onChange !== undefined ? { onChange: options.onChange } : {}),
    ...(options.onWrite !== undefined ? { onWrite: options.onWrite } : {}),
    ...(options.getItems !== undefined ? { getItems: options.getItems } : {}),
    ...(options.claimIdentity !== undefined ? { claimIdentity: options.claimIdentity } : {}),
    ...(options.createdBy !== undefined ? { createdBy: options.createdBy } : {}),
    ...(options.settings !== undefined ? { settings: options.settings } : {}),
    ...(options.filing !== undefined ? { filing: options.filing } : {}),
    ...(options.immutableAssignee !== undefined ? { immutableAssignee: options.immutableAssignee } : {}),
    ...(options.cascadeFiled !== undefined ? { cascadeFiled: options.cascadeFiled } : {}),
  });

  // A request that runs again after a park re-notes its rows and lapsed slots, so it sends what it
  // held at its end and a second park owes another wake.
  if (delivery?.ownRequest !== undefined) {
    const own = loadedTasks().find((task) => task.filer?.requestId === delivery.ownRequest);
    if (own !== undefined) noteFiled(own);
    noteLapsed(loadedTasks().find((task) => task.wait?.lapsed === true && task.wait.requestId === delivery.ownRequest));
  }

  return ref;
}
