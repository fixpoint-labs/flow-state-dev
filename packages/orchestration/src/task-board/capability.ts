/**
 * Task Board capability — the whole consumer surface for a board's tasks.
 *
 * A composer picks the board's backing once on `taskBoard({...})` and then only
 * ever touches this capability's accessor. Add `board.capability` to any block's
 * `uses` and call the sugar directly:
 *
 * ```ts
 * await ctx.cap.<name>.createTask({ goal: "…" });
 * const done = await ctx.cap.<name>.listTasks({ status: "completed" });
 * ```
 *
 * Why a capability and not a helper:
 *
 * - **Single config surface.** The board's storage choice, `collectionId`, and
 *   `stateKey` are declared once on `taskBoard({...})`. Consumers import only
 *   `board.capability` — no second `getOrCreateTaskCollection` call with
 *   matching arguments, no drift.
 * - **Direct sugar.** `createTask`/`createTasks`/`getTask`/`listTasks`/`countTasks`
 *   delegate to the resolved `TaskCollectionRef`, so a read or write is one call
 *   instead of resolve-then-call. `tasks()` is retained as the full-ref escape
 *   hatch.
 * - **Bare `ctx.cap.<name>` accessor.** The capability name is the board name
 *   verbatim. Hyphenated names (`ctx.cap["my-board"]`) work via bracket access;
 *   prototype-poisoning names are rejected at construction here — the layer that
 *   owns the key.
 *
 * Backing-aware resolution — all three backings share `buildTaskBoardAccessor`:
 * - **sequencer**: resolves strictly via `ctx.getTarget(boardName)`; throws if
 *   used from outside the board's sequencer subtree (state must be in scope).
 * - **request**: resolves via `ctx.request`; usable from any block in the
 *   request (siblings, outer loops), which is what makes add-before-drain work.
 * - **resource**: resolves the registered `DefinedTaskCollection` from
 *   `ctx.resources`; the collection is installed via the internal
 *   resource-declaring capability threaded through this capability's `uses`.
 * - **factory**: defers to the caller-supplied `(ctx) => TaskCollectionRef`.
 *
 * The resolve is re-run on every accessor call (not memoized) so a resource-
 * backed read after a mid-drain add sees fresh state.
 */
import { defineCapability, type DefinedCapability } from "@flow-state-dev/core";
import {
  getPatternPrefix,
  type AcrossSessionsCollection,
  type AcrossSessionsWhere,
  type BlockContext,
  type MaybePromise,
  type StateRef,
} from "@flow-state-dev/core/types";
import {
  getOrCreateTaskCollection,
  type DefinedTaskCollection,
  type PerSessionLedger,
  type Task,
  type TaskCollectionRef,
  type TaskFilter,
  type TaskCapOptions,
  type TaskHandle,
  type TaskInit,
} from "../tasks";

import { taskBoardStateSchema } from "./schemas";
import { assertSafeCapabilityKey } from "../tasks/collection/safe-key";
import { resolveResourceTaskCollection } from "./resolve-resource";
import { keepsBoardPerSession } from "../tasks/collection/define-task-collection";
import { currentWorkerTask } from "./flow-policy-wiring";

/**
 * Sequencer-spec options. Resolves the collection via
 * `getOrCreateTaskCollection({ backing: "state", state, ... })` against the parent
 * board sequencer's state ref (`ctx.getTarget(boardName)`). Consumers must run
 * inside the board's sequencer subtree; using the capability from a sibling
 * throws rather than writing to the wrong state.
 *
 * Declares the board's `tasks` slot via
 * `targetStateSchemas: { [boardName]: taskBoardStateSchema }` so consumers
 * contribute the state schema transitively.
 */
export interface TaskBoardSequencerCapabilityOptions extends TaskCapOptions {
  backing: "sequencer";
  /** Board name — also the `ctx.getTarget(boardName)` key for the board's state ref. */
  boardName: string;
  /** Stable collection identifier — matches `data.collectionId` on emitted `task-change` items. */
  collectionId: string;
  /** Sequencer-state slot key holding the `Record<id, Task>`. Default `"tasks"`. */
  stateKey?: string;
}

/**
 * Request-scoped options. The collection lives on `ctx.request`, so any block in
 * the request — board-internal or sibling — can read/mutate it. No
 * `targetStateSchemas`, no subtree requirement: that's what enables adding a
 * task from a sibling or outer step before the board drains, and re-entry from
 * outer loops that wrap `board.drain`.
 */
export interface TaskBoardRequestCapabilityOptions extends TaskCapOptions {
  backing: "request";
  boardName: string;
  collectionId: string;
  stateKey?: string;
}

/**
 * Resource-backed options (durable board). The collection is a
 * `DefinedTaskCollection` registered via an internal resource-declaring
 * capability, threaded through this capability's `uses` (so sibling actions that
 * list `board.capability` install the resource too) and the board sequencer's
 * `uses` (so the drain does). Resolved from `ctx.resources[resourceKey]`.
 */
export interface TaskBoardResourceCapabilityOptions {
  backing: "resource";
  boardName: string;
  collectionId: string;
  /** `ctx.resources` key the durable collection is registered under (its id). */
  resourceKey: string;
  /** Internal resource-declaring capability composed via `uses`. */
  resourceCapability: DefinedCapability;
  // FIX-982.
  /**
   * The ledger declaration this board binds. Forwarded to
   * `resolveResourceTaskCollection`, which reads the frozen-assignee policy off
   * it at resolution time — this accessor and the drain's own factory reach the
   * same rows, so a policy either of them could hold privately is one a caller
   * routes around by picking the other.
   */
  ledger: DefinedTaskCollection;
}

/**
 * Factory-backed options. Defers entirely to the caller-supplied factory — for
 * externally-managed or custom stores. No state schema is declared (the storage
 * is opaque; the factory owns any declaration).
 */
export interface TaskBoardFactoryCapabilityOptions<TInput = unknown, TOutput = unknown> {
  backing: "factory";
  boardName: string;
  collectionId: string;
  factory: (ctx: BlockContext) => MaybePromise<TaskCollectionRef<TInput, TOutput>>;
}

export type TaskBoardCapabilityOptions<TInput = unknown, TOutput = unknown> =
  | TaskBoardSequencerCapabilityOptions
  | TaskBoardRequestCapabilityOptions
  | TaskBoardResourceCapabilityOptions
  | TaskBoardFactoryCapabilityOptions<TInput, TOutput>;

/**
 * Capability accessor — what consumers see at `ctx.cap.<boardName>`.
 *
 * Generic in the board's task payload types: `taskBoard<TInput, TOutput>(...)`
 * threads `TInput`/`TOutput` through the handle to here, so `createTask` type-checks
 * the payload and the query methods return `Task<TInput, TOutput>`. Without the
 * threading a mismatched `createTask({ input })` would compile silently.
 *
 * `tasks()` returns the full `TaskCollectionRef`. The sugar methods delegate to
 * that ref: `createTask`/`createTasks` mutate; `getTask`/`listTasks`/`countTasks`
 * wrap the ref's synchronous reads (they're `async` only because resolving the
 * ref is). Every method re-resolves the ref, so reads always reflect the latest
 * committed state.
 *
 * A closed object of function-typed properties satisfies `defineCapability`'s
 * `TFns extends Record<string, (...args) => any>` constraint on its own — no
 * `& Record<string, …>` intersection, which would re-widen every method back to
 * `(...args: any[]) => any` and erase exactly the payload checking above.
 */
export type TaskBoardCapabilityAccessor<TInput = unknown, TOutput = unknown> = {
  /** The board's full `TaskCollectionRef` — the escape hatch for the whole API. */
  tasks: () => Promise<TaskCollectionRef<TInput, TOutput>>;
  /** Add one task. */
  createTask: (task: TaskInit<TInput>) => Promise<Task<TInput, TOutput>>;
  /** Add several tasks. */
  createTasks: (tasks: TaskInit<TInput>[]) => Promise<Task<TInput, TOutput>[]>;
  /** Read one task by id (undefined if absent). */
  getTask: (id: string) => Promise<TaskHandle<TInput, TOutput> | undefined>;
  /** List tasks, optionally filtered. */
  listTasks: (filter?: TaskFilter) => Promise<TaskHandle<TInput, TOutput>[]>;
  /** Count tasks, optionally filtered. */
  countTasks: (filter?: TaskFilter) => Promise<number>;
};

/** The session `ctx.cap.<name>.at` names: its id, as `ctx.resources.at` takes it. */
export type TaskBoardSessionTarget = { readonly session: string };

/** One row of a board read across sessions: the session whose board holds it, and the row as stored. */
export type TaskBoardAcrossSessionsEntry<TInput = unknown, TOutput = unknown> = {
  /** The session's id, as `ctx.cap.<name>.at({ session })` takes it. */
  readonly session: string;
  readonly task: Readonly<Task<TInput, TOutput>>;
};

/** One page of {@link TaskBoardAcrossSessions.list}. */
export type TaskBoardAcrossSessionsPage<TInput = unknown, TOutput = unknown> = {
  readonly entries: readonly TaskBoardAcrossSessionsEntry<TInput, TOutput>[];
  /** An opaque cursor, while more rows may remain. A page can be short, even empty, while it is set. */
  readonly next?: string;
};

/** A board read across every session its owner has: one store query a page. Read-only. */
export interface TaskBoardAcrossSessions<TInput = unknown, TOutput = unknown> {
  /**
   * One page of every session's rows, ordered by session, then by task id.
   * Pass the previous page's `next` as `after` for the next one, with the same
   * `where`. `where.taskId` reads the one row with that id in each session
   * that holds one, answered by the row's key in the store's query.
   * `where.session` reads that one session's board alone, in the same query,
   * and answers a session the caller can't reach as an empty board.
   */
  list(query?: { after?: string; where?: TaskBoardAcrossSessionsWhere }): Promise<TaskBoardAcrossSessionsPage<TInput, TOutput>>;
}

/** What a board read across sessions filters by: a task id, one session, or both. */
export type TaskBoardAcrossSessionsWhere = { taskId: string; session?: string } | { session: string };

/**
 * The task a claimed worker runs, as its board names it: the task's id and the
 * session whose board holds it. Set by the board's claim gate from the row it
 * verified, never from the dispatch's input.
 */
export type TaskBoardCurrentTask = { readonly id: string; readonly session: string };

/**
 * What a board kept per session adds to its accessor: another session's board
 * by naming it, and every session's at once. Only a board on a durable,
 * session-scoped collection has them (`TaskBoardReach`).
 */
export type TaskBoardSessionReach<TInput = unknown, TOutput = unknown> = {
  /**
   * The board in another of the owner's sessions, as that session's own
   * accessor reads and writes it. A session the owner doesn't hold answers
   * every verb as one nobody holds (`SessionNotFoundError`), as
   * `ctx.resources.at` does. Naming the running session answers its own board.
   */
  at: (target: TaskBoardSessionTarget) => TaskBoardCapabilityAccessor<TInput, TOutput>;
  /** The board in every session the owner has, read-only (`ctx.resources.acrossSessions()`). */
  acrossSessions: () => TaskBoardAcrossSessions<TInput, TOutput>;
  /**
   * The task this run works, when a claimed worker of this board runs it: its
   * id and the session whose board holds it. Settle it there:
   * `ctx.cap.<name>.at({ session: ctx.cap.<name>.task()!.session })`.
   * `undefined` outside a claimed worker. A function, as every member of a
   * capability's accessor is.
   */
  task: () => TaskBoardCurrentTask | undefined;
};

/**
 * Whether a board on `TCollection` reaches other sessions' boards: only a
 * {@link PerSessionLedger}, a session-scoped ledger not shared to a lineage,
 * the one `keepsBoardPerSession` guards at runtime. A user- or org-scoped
 * ledger is one board for the owner, a lineage-shared one one board for the
 * lineage, a request, sequencer or factory board has none in another session
 * the board could find, and a scope the type doesn't name is not proven to be
 * per session.
 */
export type TaskBoardReach<TCollection> = [TCollection] extends [PerSessionLedger] ? true : false;

/** What `ctx.cap.<name>` reads for a board: the board's accessor, with the reach when the board has it. */
export type TaskBoardAccessor<TInput = unknown, TOutput = unknown, TReach extends boolean = false> = TReach extends true
  ? TaskBoardCapabilityAccessor<TInput, TOutput> & TaskBoardSessionReach<TInput, TOutput>
  : TaskBoardCapabilityAccessor<TInput, TOutput>;

/**
 * Build the accessor over a per-call `resolve`. Not memoized: each method
 * re-resolves so a read after a mid-drain add sees fresh state — the freshness
 * resource backing depends on. For request/sequencer backings `resolve` is a
 * cheap synchronous wrap; for resource backing it re-hydrates the collection's
 * read-mirror (one `collection.list()`), so a tight loop of sugar calls on a
 * large durable board pays that per call. Reach for `tasks()` once and reuse the
 * ref when you need many reads in a row without intervening writes.
 */
function buildTaskBoardAccessor<TInput, TOutput>(
  resolve: () => Promise<TaskCollectionRef<TInput, TOutput>>
): TaskBoardCapabilityAccessor<TInput, TOutput> {
  return {
    tasks: resolve,
    createTask: async (task) => (await resolve()).createTask(task),
    createTasks: async (tasks) => (await resolve()).createTasks(tasks),
    getTask: async (id) => (await resolve()).get(id),
    listTasks: async (filter) => (await resolve()).list(filter),
    countTasks: async (filter) => (await resolve()).count(filter),
  };
}

/**
 * Build a `DefinedCapability` that exposes a Task Board's collection at
 * `ctx.cap.<boardName>`. See module doc. The returned capability is reused as a
 * singleton by `taskBoard()` — consumers use `board.capability`, not this.
 *
 * `TReach` is the caller's `TaskBoardReach` of the board's collection. The
 * accessor has the reach exactly when `keepsBoardPerSession` holds for a
 * resource board's ledger, the runtime half of that same type, so this is the
 * one place the type is set from the guard.
 */
export function createTaskBoardCapability<
  TInput = unknown,
  TOutput = unknown,
  const TName extends string = string,
  TReach extends boolean = false,
>(
  options: TaskBoardCapabilityOptions<TInput, TOutput> & { boardName: TName }
): DefinedCapability<TName, TaskBoardAccessor<TInput, TOutput, TReach>> {
  return buildTaskBoardCapability<TInput, TOutput, TName>(options) as DefinedCapability<
    TName,
    TaskBoardAccessor<TInput, TOutput, TReach>
  >;
}

function buildTaskBoardCapability<TInput, TOutput, const TName extends string>(
  // `& { boardName: TName }` captures the board name as a string literal (via the
  // `const` type param) so the returned capability is `DefinedCapability<TName,
  // …>`, not `DefinedCapability<string, …>`. That matters downstream: core's
  // `InferCapabilities` maps a `string` name to a `Record<string, accessor>`
  // index signature (so `ctx.cap.anyName` wrongly type-checks and multiple boards'
  // payloads intersect), whereas a literal name yields a single precise
  // `ctx.cap[<boardName>]` property.
  options: TaskBoardCapabilityOptions<TInput, TOutput> & { boardName: TName }
): DefinedCapability<TName, TaskBoardCapabilityAccessor<TInput, TOutput>> {
  const { boardName, collectionId } = options;
  // Board name flows verbatim into `ctx.cap[<name>]`. Reject prototype-poisoning
  // names here — the layer that owns the accessor key — so misuse throws at
  // construction instead of corrupting the accessor record at runtime.
  assertSafeCapabilityKey(boardName);
  const capabilityName = boardName;

  if (options.backing === "factory") {
    const userFactory = options.factory;
    return defineCapability({
      name: capabilityName,
      fns: (ctx: BlockContext): TaskBoardCapabilityAccessor<TInput, TOutput> =>
        // `async` normalizes a sync-or-async factory to a Promise and captures a
        // synchronous throw as a rejection, honoring the accessor contract.
        buildTaskBoardAccessor<TInput, TOutput>(async () => userFactory(ctx)),
    });
  }

  if (options.backing === "request") {
    // The caps ride the capability too, not just the drain's factory (FIX-931):
    // `getOrCreateTaskCollection` never caches, so `ctx.cap.<board>.createTask`
    // builds its OWN ref. One resolver per board, not one per writer — without
    // this the capability would be an uncapped writer onto the same board.
    const { stateKey, maxTotalTasks, maxEnqueuedTasks, maxTotalRetries } = options;
    return defineCapability({
      name: capabilityName,
      fns: (ctx: BlockContext): TaskBoardCapabilityAccessor<TInput, TOutput> =>
        buildTaskBoardAccessor<TInput, TOutput>(() =>
          getOrCreateTaskCollection<TInput, TOutput>({
            ctx,
            backing: "state",
            collectionId,
            stateKey,
            maxTotalTasks,
            maxEnqueuedTasks,
            maxTotalRetries,
          })
        ),
    });
  }

  if (options.backing === "resource") {
    const { resourceKey, resourceCapability, ledger } = options;
    const accessorIn = (ctx: BlockContext, session?: string): TaskBoardCapabilityAccessor<TInput, TOutput> =>
      buildTaskBoardAccessor<TInput, TOutput>(() =>
        resolveResourceTaskCollection<TInput, TOutput>(ctx, {
          boardName,
          resourceKey,
          collectionId,
          ledger,
          ...(session !== undefined ? { session } : {}),
        })
      );
    // Only a board kept per session has another session's board to name (`TaskBoardReach`).
    const reaches = keepsBoardPerSession(ledger);
    return defineCapability({
      name: capabilityName,
      // Compose the internal resource-declaring capability so any block that
      // lists `board.capability` also installs the durable collection.
      uses: [resourceCapability],
      fns: (ctx: BlockContext): TaskBoardCapabilityAccessor<TInput, TOutput> => {
        if (!reaches) return accessorIn(ctx);
        return Object.assign(accessorIn(ctx), {
          at: (target: TaskBoardSessionTarget) => accessorIn(ctx, target.session),
          acrossSessions: () => boardAcrossSessions<TInput, TOutput>(ctx, resourceKey, ledger),
          task: () => currentBoardTask(ctx, collectionId),
        } satisfies TaskBoardSessionReach<TInput, TOutput>);
      },
    });
  }

  // Sequencer-backed: state schema declared transitively; collection resolved
  // strictly via `ctx.getTarget(boardName)`. No `ctx.sequencer` fallback — the
  // targets registry only resolves inside the board's subtree, so failing loudly
  // here beats silently writing to a sibling's state.
  const { stateKey, maxTotalTasks, maxEnqueuedTasks, maxTotalRetries } = options;
  return defineCapability({
    name: capabilityName,
    targetStateSchemas: {
      [boardName]: taskBoardStateSchema,
    },
    fns: (ctx: BlockContext): TaskBoardCapabilityAccessor<TInput, TOutput> =>
      buildTaskBoardAccessor<TInput, TOutput>(async () => {
        const target = ctx.getTarget<Record<string, unknown>>(boardName);
        if (target === undefined) {
          throw new Error(
            `[task-board] capability "${capabilityName}" can only be used from a block ` +
              `executing inside the board sequencer "${boardName}". ctx.getTarget("${boardName}") ` +
              `returned undefined — the board is not on the current execution chain.`
          );
        }
        return getOrCreateTaskCollection<TInput, TOutput>({
          ctx,
          backing: "state",
          collectionId,
          state: target as StateRef<Record<string, unknown>>,
          stateKey,
          maxTotalTasks,
          maxEnqueuedTasks,
          maxTotalRetries,
        });
      }),
  });
}

/**
 * A session-scoped board read across the owner's sessions, over
 * `ctx.resources.acrossSessions()`: the engine's one query a page, owner join
 * and admission, and in a view the owner's change topic. A row's key is
 * `<collection prefix>/<task id>`, so `where.taskId` is the row's key filter,
 * answered in the store's query.
 */
function boardAcrossSessions<TInput, TOutput>(
  ctx: BlockContext,
  resourceKey: string,
  ledger: DefinedTaskCollection
): TaskBoardAcrossSessions<TInput, TOutput> {
  const prefix = getPatternPrefix(ledger.pattern);
  return {
    list: async (query) => {
      const collection = (ctx.resources.acrossSessions() as Record<string, AcrossSessionsCollection | undefined>)[resourceKey];
      if (collection === undefined) {
        throw new Error(`[task-board] this flow does not install the board's collection "${resourceKey}" in session scope.`);
      }
      const page = await collection.list({
        ...(query?.after !== undefined ? { after: query.after } : {}),
        ...(query?.where !== undefined ? { where: acrossSessionsWhere(prefix, query.where) } : {}),
      });
      return {
        entries: page.entries.map((entry) => ({ session: entry.session, task: entry.value as unknown as Task<TInput, TOutput> })),
        ...(page.next !== undefined ? { next: page.next } : {}),
      };
    },
  };
}

/** The resource read's filter for a board's: a task id is the row's key under the collection's prefix. */
function acrossSessionsWhere(prefix: string, where: TaskBoardAcrossSessionsWhere): AcrossSessionsWhere {
  const session = where.session !== undefined ? { session: where.session } : {};
  return "taskId" in where ? { ...session, key: `${prefix}/${where.taskId}` } : { session: where.session };
}

/**
 * The task a claimed worker of board `collectionId` runs, as the claim gate
 * stamped it from the row it verified: never from the dispatch's input. A
 * task on another board, or none, answers `undefined`.
 */
function currentBoardTask(ctx: BlockContext, collectionId: string): TaskBoardCurrentTask | undefined {
  const task = currentWorkerTask(ctx);
  if (task === undefined || task.collectionId !== collectionId || task.session === undefined) return undefined;
  return Object.freeze({ id: task.taskId, session: task.session });
}
