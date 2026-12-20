/**
 * Task Board mixin: the whole consumer surface for a board's tasks. The backing is chosen
 * once on `taskBoard({...})`; add `board.mixin` to a block's `uses` and call the sugar:
 *
 * ```ts
 * await ctx.fns.<name>.createTask({ goal: "…" });
 * const open = await ctx.fns.<name>.listTasks({ status: "queued" });
 * const { tasks, next } = await ctx.fns.<name>.listTasks({ status: "done", limit: 50 });
 * ```
 *
 * A durable board's `listTasks(filter)` reads the tasks in play (open, or finished and still owed
 * to its filer); its history is read a page at a time, newest first: pass `limit` or `cursor`.
 *
 * A mixin rather than a helper so storage config is declared once (no second
 * `getOrCreateTaskCollection` call to drift). The accessor key is the board name verbatim;
 * prototype-poisoning names are rejected here. `tasks()` is the full-ref escape hatch.
 *
 * Resolution by backing: **sequencer** via `ctx.getTarget(boardName)` (throws outside the board's
 * subtree); **request** via `ctx.request` (usable from any block in the request, so tasks can be
 * added before the drain); **resource** from `ctx.resources`, installed through this
 * mixin's `uses`; **factory** via the caller's `(ctx) => TaskCollectionRef`. Re-resolved on
 * every call, so a read after a mid-drain add is fresh.
 */
import { defineMixin, type DefinedMixin } from "@flow-state-dev/core";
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
  type TaskPage,
  type TaskPageQuery,
} from "../tasks";

import { taskBoardStateSchema } from "./schemas";
import { assertSafeMixinKey } from "../tasks/collection/safe-key";
import { resolveResourceTaskCollection } from "./resolve-resource";
import { keepsBoardPerSession } from "../tasks/collection/define-task-collection";
import { currentWorkerTask } from "./flow-policy-wiring";

/**
 * Sequencer-spec options. Resolves against the board sequencer's state ref
 * (`ctx.getTarget(boardName)`), so use from a sibling throws rather than writing the wrong state.
 * Declares the `tasks` slot through `targetStateSchemas`.
 */
export interface TaskBoardSequencerMixinOptions extends TaskCapOptions {
  backing: "sequencer";
  /** Board name — also the `ctx.getTarget(boardName)` key for the board's state ref. */
  boardName: string;
  /** Stable collection identifier — matches `data.collectionId` on emitted `task-change` items. */
  collectionId: string;
  /** Sequencer-state slot key holding the `Record<id, Task>`. Default `"tasks"`. */
  stateKey?: string;
}

/**
 * Request-scoped options. The collection lives on `ctx.request`, so any block in the request can
 * use it: adding a task before the board drains, or re-entering from an outer loop.
 */
export interface TaskBoardRequestMixinOptions extends TaskCapOptions {
  backing: "request";
  boardName: string;
  collectionId: string;
  stateKey?: string;
}

/**
 * Resource-backed options (durable board). The `DefinedTaskCollection` is installed by an
 * internal mixin threaded through this mixin's `uses` and the board sequencer's, and
 * resolved from `ctx.resources[resourceKey]`.
 */
export interface TaskBoardResourceMixinOptions {
  backing: "resource";
  boardName: string;
  collectionId: string;
  /** `ctx.resources` key the durable collection is registered under (its id). */
  resourceKey: string;
  /** Internal resource-declaring mixin composed via `uses`. */
  resourceMixin: DefinedMixin;
  /**
   * The ledger declaration this board binds; `resolveResourceTaskCollection` reads the
   * frozen-assignee policy off it, so this accessor and the drain agree.
   */
  ledger: DefinedTaskCollection;
}

/** Factory-backed options: defers to the caller's factory, which owns any declaration. */
export interface TaskBoardFactoryMixinOptions<TInput = unknown, TOutput = unknown> {
  backing: "factory";
  boardName: string;
  collectionId: string;
  factory: (ctx: BlockContext) => MaybePromise<TaskCollectionRef<TInput, TOutput>>;
}

export type TaskBoardMixinOptions<TInput = unknown, TOutput = unknown> =
  | TaskBoardSequencerMixinOptions
  | TaskBoardRequestMixinOptions
  | TaskBoardResourceMixinOptions
  | TaskBoardFactoryMixinOptions<TInput, TOutput>;

/**
 * What consumers see at `ctx.fns.<boardName>`. Generic in the board's payload types, so
 * `createTask` checks the payload and reads return `Task<TInput, TOutput>`. Every method
 * re-resolves the ref. A closed object type, not `& Record<string, …>`, which would widen every
 * method and erase that checking.
 */
export type TaskBoardMixinAccessor<TInput = unknown, TOutput = unknown> = {
  /** The board's full `TaskCollectionRef` — the escape hatch for the whole API. */
  tasks: () => Promise<TaskCollectionRef<TInput, TOutput>>;
  /** Add one task. */
  createTask: (task: TaskInit<TInput>) => Promise<Task<TInput, TOutput>>;
  /** Add several tasks. */
  createTasks: (tasks: TaskInit<TInput>[]) => Promise<Task<TInput, TOutput>[]>;
  /** Read one task by id, finished or not (undefined if absent). */
  getTask: (id: string) => Promise<TaskHandle<TInput, TOutput> | undefined>;
  /**
   * List tasks, optionally filtered: on a durable board, the tasks in play. With `limit` or
   * `cursor`, one page of finished tasks instead, newest first, and the cursor for the next.
   */
  listTasks: {
    (filter: TaskFilter & TaskPageQuery & ({ readonly limit: number } | { readonly cursor: string })): Promise<TaskPage<TInput, TOutput>>;
    (filter?: TaskFilter): Promise<TaskHandle<TInput, TOutput>[]>;
  };
  /** Count tasks, optionally filtered. */
  countTasks: (filter?: TaskFilter) => Promise<number>;
};

/** The session `ctx.fns.<name>.at` names: its id, as `ctx.resources.at` takes it. */
export type TaskBoardSessionTarget = { readonly session: string };

/** One row of a board read across sessions: the session whose board holds it, and the row as stored. */
export type TaskBoardAcrossSessionsEntry<TInput = unknown, TOutput = unknown> = {
  /** The session's id, as `ctx.fns.<name>.at({ session })` takes it. */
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
   * One page of every session's rows, ordered by session, then task id; pass `next` as `after`
   * with the same `where`. `where.taskId` reads that row in each session; `where.session` reads one
   * session's board, and a session the caller can't reach reads as empty.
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
   * The board in another of the owner's sessions, as that session's own accessor. A session the
   * owner doesn't hold answers `SessionNotFoundError`, as `ctx.resources.at` does.
   */
  at: (target: TaskBoardSessionTarget) => TaskBoardMixinAccessor<TInput, TOutput>;
  /** The board in every session the owner has, read-only (`ctx.resources.acrossSessions()`). */
  acrossSessions: () => TaskBoardAcrossSessions<TInput, TOutput>;
  /**
   * The task this run works, when a claimed worker of this board runs it; settle it via
   * `ctx.fns.<name>.at({ session: ctx.fns.<name>.task()!.session })`. `undefined` outside a
   * claimed worker.
   */
  task: () => TaskBoardCurrentTask | undefined;
};

/**
 * Whether a board on `TCollection` reaches other sessions' boards: only a
 * {@link PerSessionLedger}, the type half of `keepsBoardPerSession`.
 */
export type TaskBoardReach<TCollection> = [TCollection] extends [PerSessionLedger] ? true : false;

/** What `ctx.fns.<name>` reads for a board: the board's accessor, with the reach when the board has it. */
export type TaskBoardAccessor<TInput = unknown, TOutput = unknown, TReach extends boolean = false> = TReach extends true
  ? TaskBoardMixinAccessor<TInput, TOutput> & TaskBoardSessionReach<TInput, TOutput>
  : TaskBoardMixinAccessor<TInput, TOutput>;

/**
 * Build the accessor over a per-call `resolve`, not memoized. On a resource board the request's
 * first call reads its tasks in play (one index read); a later call answers from that read and
 * what the request has written since. For many reads in a row, call `tasks()` once and reuse it.
 */
function buildTaskBoardAccessor<TInput, TOutput>(
  resolve: () => Promise<TaskCollectionRef<TInput, TOutput>>
): TaskBoardMixinAccessor<TInput, TOutput> {
  return {
    tasks: resolve,
    createTask: async (task) => (await resolve()).createTask(task),
    createTasks: async (tasks) => (await resolve()).createTasks(tasks),
    getTask: async (id) => {
      const ref = await resolve();
      return ref.getCommitted !== undefined ? ref.getCommitted(id) : ref.get(id);
    },
    listTasks: (async (filter?: TaskFilter & TaskPageQuery) => {
      const ref = await resolve();
      if (filter === undefined || (filter.limit === undefined && filter.cursor === undefined)) return ref.list(filter);
      const { limit, cursor, ...rest } = filter;
      if (ref.listPage === undefined) {
        throw new Error("[task-board] this board's collection reads no page of history: list its tasks with listTasks(filter).");
      }
      return ref.listPage(rest, { ...(limit !== undefined ? { limit } : {}), ...(cursor !== undefined ? { cursor } : {}) });
    }) as TaskBoardMixinAccessor<TInput, TOutput>["listTasks"],
    countTasks: async (filter) => (await resolve()).count(filter),
  };
}

/**
 * Build the mixin exposing a board's collection at `ctx.fns.<boardName>`; `taskBoard()`
 * reuses it as a singleton. `TReach` is set from `keepsBoardPerSession`, its runtime guard.
 */
export function createTaskBoardMixin<
  TInput = unknown,
  TOutput = unknown,
  const TName extends string = string,
  TReach extends boolean = false,
>(
  options: TaskBoardMixinOptions<TInput, TOutput> & { boardName: TName }
): DefinedMixin<TName, TaskBoardAccessor<TInput, TOutput, TReach>> {
  return buildTaskBoardMixin<TInput, TOutput, TName>(options) as DefinedMixin<
    TName,
    TaskBoardAccessor<TInput, TOutput, TReach>
  >;
}

function buildTaskBoardMixin<TInput, TOutput, const TName extends string>(
  // `& { boardName: TName }` keeps the name a literal, so `InferMixinFns` yields one precise
  // `ctx.fns[<boardName>]` property instead of a `string` index signature.
  options: TaskBoardMixinOptions<TInput, TOutput> & { boardName: TName }
): DefinedMixin<TName, TaskBoardMixinAccessor<TInput, TOutput>> {
  const { boardName, collectionId } = options;
  // The name flows verbatim into `ctx.fns[<name>]`: reject prototype-poisoning names here.
  assertSafeMixinKey(boardName);
  const mixinName = boardName;

  if (options.backing === "factory") {
    const userFactory = options.factory;
    return defineMixin({
      name: mixinName,
      fns: (ctx: BlockContext): TaskBoardMixinAccessor<TInput, TOutput> =>
        // `async` turns a sync factory's throw into a rejection.
        buildTaskBoardAccessor<TInput, TOutput>(async () => userFactory(ctx)),
    });
  }

  if (options.backing === "request") {
    // The caps ride the mixin too: `getOrCreateTaskCollection` never caches, so without them
    // `ctx.fns.<board>.createTask` would be an uncapped writer onto the board.
    const { stateKey, maxTotalTasks, maxEnqueuedTasks, maxTotalRetries } = options;
    return defineMixin({
      name: mixinName,
      fns: (ctx: BlockContext): TaskBoardMixinAccessor<TInput, TOutput> =>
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
    const { resourceKey, resourceMixin, ledger } = options;
    const accessorIn = (ctx: BlockContext, session?: string): TaskBoardMixinAccessor<TInput, TOutput> =>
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
    return defineMixin({
      name: mixinName,
      // So any block listing `board.mixin` also installs the durable collection.
      uses: [resourceMixin],
      fns: (ctx: BlockContext): TaskBoardMixinAccessor<TInput, TOutput> => {
        if (!reaches) return accessorIn(ctx);
        return Object.assign(accessorIn(ctx), {
          at: (target: TaskBoardSessionTarget) => accessorIn(ctx, target.session),
          acrossSessions: () => boardAcrossSessions<TInput, TOutput>(ctx, resourceKey, ledger),
          task: () => currentBoardTask(ctx, collectionId),
        } satisfies TaskBoardSessionReach<TInput, TOutput>);
      },
    });
  }

  // Sequencer-backed: strictly `ctx.getTarget(boardName)`, no `ctx.sequencer` fallback, so use
  // outside the subtree fails loudly instead of writing a sibling's state.
  const { stateKey, maxTotalTasks, maxEnqueuedTasks, maxTotalRetries } = options;
  return defineMixin({
    name: mixinName,
    targetStateSchemas: {
      [boardName]: taskBoardStateSchema,
    },
    fns: (ctx: BlockContext): TaskBoardMixinAccessor<TInput, TOutput> =>
      buildTaskBoardAccessor<TInput, TOutput>(async () => {
        const target = ctx.getTarget<Record<string, unknown>>(boardName);
        if (target === undefined) {
          throw new Error(
            `[task-board] mixin "${mixinName}" can only be used from a block ` +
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
 * A session-scoped board read across the owner's sessions over `ctx.resources.acrossSessions()`.
 * A row's key is `<collection prefix>/<task id>`, so `where.taskId` filters in the store query.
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
 * The task a claimed worker of board `collectionId` runs, as the claim gate stamped it (never
 * from the dispatch input), or `undefined`.
 */
function currentBoardTask(ctx: BlockContext, collectionId: string): TaskBoardCurrentTask | undefined {
  const task = currentWorkerTask(ctx);
  if (task === undefined || task.collectionId !== collectionId || task.session === undefined) return undefined;
  return Object.freeze({ id: task.taskId, session: task.session });
}
