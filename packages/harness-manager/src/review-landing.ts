// FIX-3022.
/**
 * An open review of a run's work ends when that work reaches its base outside
 * the review: the user pushed the run's commit to the base, or merged it there
 * some other way, with no pull request the review could hear.
 *
 * - **What ends it.** The review's stop names a `landed` event keyed by the
 *   run's topic ({@link WORK_LANDED_EVENT}) among what ends it. Delivered, the
 *   review reads the base itself and settles as accepted, landed `in-base`,
 *   or is asked again when the work isn't there.
 * - **Who delivers it.** {@link reviewLandingCheck}, a check run each time one
 *   of the user's polls fires (Workforce's `routines.poll.ticks`). It reads
 *   only the reviews open now ({@link REVIEWS_OPEN}, written when a review is
 *   asked and removed when it ends), and ends a review only when the base's
 *   tip, as the host fetches it, holds the run's head.
 */
import { existsSync } from "node:fs";
import { defineResourceCollection } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { isSuspensionHold, readCommittedTask, releaseUserStop } from "@flow-state-dev/orchestration/internal";
import { openHolds, type TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { headInBase, type WorkspaceHost } from "@flow-state-dev/workspace";
import type { PollTick } from "@flow-state-dev/workforce";
import { z } from "zod";

/** The event that ends an open review when the run's commits reached its base outside it, keyed by the run's topic. */
export const WORK_LANDED_EVENT = "landed";

/** The accessor the open reviews are declared under. */
export const REVIEWS_OPEN = "reviews-open" as const;

/** One open review, keyed by its run's topic: where its task is, and where its run's checkout and base are. */
export const openReviewSchema = z.object({
  taskId: z.string(),
  /** The board the task is on, and its partition there. */
  collectionId: z.string(),
  partition: z.string().nullable().default(null),
  /** The run's checkout. */
  cwd: z.string(),
  /** The base the run's branch was cut from, as the host names it. */
  baseRef: z.string().nullable().default(null),
});

export type OpenReview = z.infer<typeof openReviewSchema>;

/** The user's open reviews: user-scoped, as the run record is, so any of the user's polls reads them. */
export const reviewsOpenCollection = defineResourceCollection({
  pattern: `${REVIEWS_OPEN}/**`,
  scope: "user",
  prefetchMode: "lazy",
  stateSchema: openReviewSchema,
});

/** How the user reads a base: its branch, never `refs/heads/…`; `the base` when there is none. */
export function baseNameOf(baseRef: string | null | undefined): string {
  return baseRef == null || baseRef === "HEAD" ? "the base" : baseRef.replace(/^refs\/heads\//, "");
}

/**
 * Where the run's work is on its base: the base's name and the run's head, when
 * the base's tip as `host` fetches it (`baseTip`) holds that head; `null` when
 * it doesn't, the checkout is gone, or the host can't fetch a base.
 */
export async function workOnBase(
  host: Pick<WorkspaceHost, "baseTip">,
  cwd: string,
  baseRef: string | null,
): Promise<{ readonly base: string; readonly commit: string } | null> {
  if (host.baseTip === undefined || !existsSync(cwd)) return null;
  const tip = await host.baseTip({ cwd, baseRef }).catch(() => undefined);
  const commit = tip === undefined ? null : await headInBase(cwd, tip);
  return commit === null ? null : { base: baseNameOf(baseRef), commit };
}

/** What {@link reviewLandingCheck} is built with. */
export interface ReviewLandingCheckOptions {
  /** The host the runs work on, which fetches a base's tip. */
  readonly workspace: Pick<WorkspaceHost, "baseTip">;
  /** The board a task is on, at the running user's scope, as the manager reads it from a claim. */
  readonly ledgers: (ledgerId: string, ctx: BlockContext, partition: string | undefined) => Promise<TaskCollectionRef | undefined>;
  /** The collections `ledgers` reads, declared beside the open reviews. */
  readonly resources?: Readonly<Record<string, unknown>>;
}

/**
 * A poll's check that ends each of the user's open reviews whose run's work is
 * already on its base. A review whose task no longer waits on it is forgotten
 * without reading its checkout; one whose work isn't on the base is left open.
 */
export function reviewLandingCheck(options: ReviewLandingCheckOptions): PollTick {
  return {
    name: "review-landing",
    resources: { ...options.resources, [REVIEWS_OPEN]: reviewsOpenCollection },
    run: async (ctx) => {
      const open = (ctx.resources as Record<string, ResourceCollectionRef<OpenReview> | undefined>)[REVIEWS_OPEN];
      if (open === undefined) return;
      const prefix = `${REVIEWS_OPEN}/`;
      for (const entry of await open.list()) {
        const topic = entry.path.startsWith(prefix) ? entry.path.slice(prefix.length) : entry.path;
        // Each review on its own: one that can't be read never keeps the rest from their check.
        try {
          const parsed = openReviewSchema.safeParse(entry.state);
          if (!parsed.success) {
            await open.delete(topic).catch(() => undefined);
            continue;
          }
          const review = parsed.data;
          const event = { event: WORK_LANDED_EVENT, key: topic };
          const board = await options.ledgers(review.collectionId, ctx, review.partition ?? undefined);
          const task = board === undefined ? undefined : await readCommittedTask(board, review.taskId);
          const waits =
            task !== undefined &&
            openHolds(task)
              .filter(isSuspensionHold)
              .some((hold) => (hold.source.closedBy ?? []).some((by) => by.event === event.event && by.key === event.key));
          if (!waits) {
            await open.delete(topic).catch(() => undefined);
            continue;
          }
          if ((await workOnBase(options.workspace, review.cwd, review.baseRef)) === null) continue;
          await releaseUserStop(ctx, task!, event);
        } catch (error) {
          console.warn(`[harness-manager] review-landing: review "${topic}" skipped: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
  };
}
