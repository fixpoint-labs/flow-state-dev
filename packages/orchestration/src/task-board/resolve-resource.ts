/**
 * Resolve a durable board's `TaskCollectionRef` from the resource registry.
 *
 * Shared by the two places a resource-backed board reaches its collection: the
 * board's own drain factory (`index.ts`) and the capability accessor
 * (`capability.ts`). Keeping the lookup + not-registered error in one spot means
 * the "how did the resource fail to resolve" message never drifts between them.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import {
  getOrCreateTaskCollection,
  resolveResourceCollection,
  type DefinedTaskCollection,
  type TaskCollectionRef,
} from "../tasks";
import { hasFrozenLedgerAssignee } from "../tasks/collection/define-task-collection";
import { resolveTaskPartition } from "../tasks/collection/partition";

export async function resolveResourceTaskCollection<TInput = unknown, TOutput = unknown>(
  ctx: BlockContext,
  opts: {
    boardName: string;
    resourceKey: string;
    collectionId: string;
    // FIX-982.
    /**
     * The ledger declaration this board binds. Carries the frozen-
     * assignee policy, which is read HERE — at resolution — rather than passed
     * in as a boolean the caller captured when it was constructed.
     *
     * Both of a durable board's routes to its rows come through this function
     * (the drain's factory and the `ctx.cap.<name>` accessor), and so does every
     * other board bound to the same declaration. Reading the policy off the
     * shared declaration at the moment of resolution is what makes those agree:
     * a boolean captured per call site guards only that call site, and one
     * captured before the dispatched board was declared would be stale besides.
     */
    ledger: DefinedTaskCollection;
    /**
     * The partition to read, when a dispatch names one: the receiving gate
     * reads the row where the board claimed it, never where its own context
     * would put it. Omitted, a partitioned ledger reads the partition its
     * `partitionBy` names for the running context.
     */
    partition?: string;
    /**
     * Another session whose board to read and write (`ctx.cap.<name>.at`):
     * the ledger is resolved through `ctx.resources.at({ session })`, so the
     * engine admits that session as it admits every reach. Omitted, the
     * running session's own.
     */
    session?: string;
  }
): Promise<TaskCollectionRef<TInput, TOutput>> {
  // Another session's registry is looked up by the same accessor key, `get` and `list`; it has no `acrossSessions`.
  const resources =
    opts.session === undefined ? ctx.resources : (ctx.resources.at({ session: opts.session }) as BlockContext["resources"]);
  const collection = resolveResourceCollection({ resources }, opts.resourceKey);
  if (collection === undefined) {
    throw new Error(
      `[task-board] durable board "${opts.boardName}" could not resolve its resource ` +
        `collection at ctx.resources["${opts.resourceKey}"]. Run this block under ` +
        `board.drain or list board.capability in \`uses\`.`
    );
  }
  const partitionBy = opts.ledger.__taskCollection.partitionBy;
  const partition =
    opts.partition ??
    (partitionBy === undefined
      ? undefined
      : await resolveTaskPartition(opts.collectionId, partitionBy, ctx));
  return getOrCreateTaskCollection<TInput, TOutput>({
    ctx,
    backing: "resource",
    collectionId: opts.collectionId,
    collection,
    immutableAssignee: hasFrozenLedgerAssignee(opts.ledger),
    ...(partition !== undefined ? { partition } : {}),
  });
}
