/**
 * Board-level meta emission. Beside the per-task `task-change` items, a `task-board-meta` item
 * carries the board's aggregate state ("drain starting", "drain finished" plus task counts), so a
 * renderer need not infer it from task aggregates; pattern wrappers emit their own extended
 * statuses on the same item. Both blocks are `.tap()` sentinels. The item is keyed by
 * `collectionId`, so the latest state replaces the previous one.
 *
 * `"dispatched"` is its own reason: a dispatch board that did its job still has a `running`
 * row owned by a child session, which is neither a failure nor "all completed". It applies only
 * when every remaining non-`done` row is dispatched.
 *
 * The retry reason is read from a persisted denial marker, never from
 * `counts.retries === maxTotalRetries`: a board can reach the limit without any retry being
 * denied.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Task, TaskBoardMeta, TaskCollectionRef } from "../../tasks";
import { anyRetryDeniedByBudget, sumGrantedRetries } from "../../tasks/collection/internal";
import { TASK_BOARD_META_DATA_TYPE } from "@flow-state-dev/contracts/items/task-attribution";
import { isDispatched, waitsOnHold, type RunsElsewhere } from "../shared";
import { leaseLapsed } from "../../tasks";
import { attemptOpen, boardHoldOf, holdActorOf, isBoardHold, openHolds } from "../../tasks/collection/holds";

/** A row that will start once its dependencies end: queued for a new attempt, or waiting only on a filing's questions. */
function notStarted(task: Task): boolean {
  if (task.status === "queued") return task.turnOwed !== true;
  return task.status === "waiting" && !attemptOpen(task) && boardHoldOf(task, "release") === undefined;
}

export interface BoardMetaOptions {
  name: string;
  collection: (ctx: BlockContext) => Promise<TaskCollectionRef>;
  collectionId: string;
}

export interface BoardMetaCompletedOptions extends BoardMetaOptions {
  /**
   * Rows whose work is routed to a child session: the same predicate the board's exit question
   * uses (see {@link isDispatched}). Absent for a plan board.
   */
  runsElsewhere?: RunsElsewhere;
}

/** Emit `{ status: "active" }` once per board invocation, before `seedCollection`. */
export function createBoardMetaActive(options: BoardMetaOptions) {
  const { name, collectionId } = options;
  return handler({
    name,
    // The emitted data item is the user-visible signal; the block_output trace would be noise.
    transient: true,
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      ctx.emit.data(
        TASK_BOARD_META_DATA_TYPE,
        { collectionId, status: "active" } satisfies TaskBoardMeta,
        { key: collectionId, itemVisibility: { client: true, history: false } }
      );
    },
  });
}

/**
 * Is any remaining row going nowhere, stuck on dependencies no running work will satisfy?
 *
 * A reachability closure, not a one-level check: the seed is everything that resolves on its own
 * (completed, worked under a live lease, or waiting on a user), closed over the rows not yet started
 * those release. Runs once, after the pool finishes.
 */
function hasRowGoingNowhere(
  all: readonly Task[],
  remaining: readonly Task[],
  now: number
): boolean {
  // Seed: rows that resolve without this board's dependency graph. Worked right now is a lease
  // question: `running` alone would seed an abandoned row, and `isDispatched` would miss a row
  // another drain's live worker holds.
  const willResolve = new Set<string>();
  for (const task of all) {
    if (
      task.status === "done" ||
      // A started row waiting on a hold dropped its lease but is owed a turn. A row filed on
      // questions still needs its deps, so it enters below.
      waitsOnHold(task) ||
      (task.status === "waiting" && attemptOpen(task)) ||
      (task.status === "running" && !leaseLapsed(task, now))
    ) {
      willResolve.add(task.id);
    }
  }
  // Close over the rows those release, the unstarted ones only: a started row's fate is settled by
  // the seed, and admitting it would let a lapsed one in through an empty `deps`. Bounded by the
  // row count.
  let added = true;
  while (added) {
    added = false;
    for (const task of all) {
      if (willResolve.has(task.id)) continue;
      // `failed` / `cancelled` / a filer's hold never resolve; rung 3 already reported them.
      if (!notStarted(task)) continue;
      if ((task.deps ?? []).every((dep) => willResolve.has(dep))) {
        willResolve.add(task.id);
        added = true;
      }
    }
  }
  return remaining.some((task) => !willResolve.has(task.id));
}

/**
 * Whether the row waits on something outside the board: an open hold no user answers, less the
 * board's own (a filer's release, its children, its request's stop), which are bookkeeping.
 */
function waitsOnAnEvent(task: Task): boolean {
  return openHolds(task).some((hold) => hold.actor !== "user" && !isBoardHold(hold));
}

/**
 * Emit `{ status: "completed", terminationReason, counts }` after the forEach drains. `counts`
 * is the final lifecycle snapshot. The ladder's order is the contract; first match wins:
 *
 * 1. a persisted retry-denial marker exists → `retry-budget-exhausted`.
 * 2. nothing un-`done` remains → `all-completed`.
 * 3. any remaining row is `failed`, `cancelled`, or held for its filer → `blocked-by-failures`.
 * 4. any remaining row is going nowhere (stuck on dependencies, or abandoned) →
 *    `blocked-by-failures`. See {@link hasRowGoingNowhere}.
 * 5. any remaining row has an open hold whose actor is a user → `waiting-on-a-user` (the words
 *    `goalSeekLoop` ends a pass with).
 * 6. any remaining row waits on something outside the board (an open hold no user answers, not
 *    one of the board's own) → `waiting-on-an-event`.
 * 7. every remaining row is dispatched → `dispatched` (a success; `counts.running` says how
 *    many).
 * 8. otherwise → `blocked-by-failures`.
 *
 * In `onIdle: "wait"` mode an early `shouldExit` reports `"blocked-by-failures"` though nothing
 * failed; read `counts` to disambiguate.
 */
export function createBoardMetaCompleted(options: BoardMetaCompletedOptions) {
  const { name, collection: collectionFactory, collectionId, runsElsewhere } = options;
  return handler({
    name,
    // The emitted data item is the user-visible signal; the block_output trace would be noise.
    transient: true,
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      const collection = await collectionFactory(ctx);
      const all = collection.list();
      const counts = {
        total: all.length,
        done: collection.count({ status: "done" }),
        failed: collection.count({ status: "failed" }),
        cancelled: collection.count({ status: "cancelled" }),
        waiting: collection.count({ status: "waiting" }),
        running: collection.count({ status: "running" }),
        queued: collection.count({ status: "queued" }),
        /** Failure retries this board authorized. */
        retries: sumGrantedRetries(all),
      };
      // Read off the collection, not this board's config: a board handed a collection it did not build
      // would otherwise report `null` for a budget the caller set. `?? null` tolerates an older custom
      // ref.
      const maxTotalRetries = collection.maxTotalRetries ?? null;
      // The collection's clock, which stamped the lease the dispatch test reads.
      const now = collection.now();
      const remaining = all.filter((task) => task.status !== "done");
      const allRemainingDispatched =
        remaining.length > 0 &&
        remaining.every((task) => isDispatched(task, now, runsElsewhere));
      // Rung 3: a row that is stuck for a reason of its own. A filer's hold joins the
      // two failure statuses here.
      const anyRemainingStuck = remaining.some(
        (task) =>
          task.status === "failed" ||
          task.status === "cancelled" ||
          boardHoldOf(task, "release") !== undefined
      );
      const terminationReason:
        | "all-completed"
        | "blocked-by-failures"
        | "retry-budget-exhausted"
        | "dispatched"
        | "waiting-on-a-user"
        | "waiting-on-an-event" = anyRetryDeniedByBudget(all)
        ? "retry-budget-exhausted"
        : remaining.length === 0
          ? "all-completed"
          : anyRemainingStuck
            ? "blocked-by-failures"
            : hasRowGoingNowhere(all, remaining, now)
              ? "blocked-by-failures"
              : remaining.some((task) => holdActorOf(task) === "user")
                ? "waiting-on-a-user"
                : remaining.some(waitsOnAnEvent)
                  ? "waiting-on-an-event"
                  : allRemainingDispatched
                  ? "dispatched"
                  : "blocked-by-failures";
      ctx.emit.data(
        TASK_BOARD_META_DATA_TYPE,
        { collectionId, status: "completed", terminationReason, counts, maxTotalRetries } satisfies TaskBoardMeta,
        { key: collectionId, itemVisibility: { client: true, history: false } }
      );
    },
  });
}
