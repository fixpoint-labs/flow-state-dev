// FIX-3022.
/**
 * An open review of a run's work ends when that work reaches its base outside
 * the review: the user pushed the run's commit to the base, or merged it there
 * some other way, with no pull request the review could hear.
 *
 * - **What ends it.** The review's stop names a `landed` event keyed by the
 *   run's topic ({@link WORK_LANDED_EVENT}) among what ends it. Delivered, the
 *   review reads the base itself and closes with the work landed `in-base`,
 *   or is asked again when the work isn't there.
 * - **Who delivers it.** Each open review is a schedule of its own: an entry in
 *   the user's {@link REVIEWS_OPEN} schedule collection ({@link openReviewsCollection}),
 *   written when the review is asked and removed when it ends, firing every few
 *   minutes on the app's schedule index. Its fire ({@link reviewLandingSchedules})
 *   checks that one review: it ends the review only when the base's tip, as the
 *   host fetches it, holds the run's head, and forgets one whose task no longer
 *   waits on it.
 */
import { existsSync } from "node:fs";
import { handler } from "@flow-state-dev/core";
import type { BlockContext, JsonObject, ResourceCollectionRef, SchedulesConfig } from "@flow-state-dev/core/types";
import { readCommittedTask, releaseUserStop, userStopClosedBy } from "@flow-state-dev/orchestration/internal";
import type { TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { createResourceCollectionScheduleResolver, defineScheduleCollection, type ScheduleIndex } from "@flow-state-dev/scheduled/collection";
import { headInBase, type WorkspaceHost } from "@flow-state-dev/workspace";
import { z } from "zod";

/** The event that ends an open review when the run's commits reached its base outside it, keyed by the run's topic. */
export const WORK_LANDED_EVENT = "landed";

/** The accessor the open reviews are declared under. */
export const REVIEWS_OPEN = "reviews-open" as const;

/** The schedule kind an open review fires as. */
const REVIEW_LANDING_KIND = "review-landing";

/** How often an open review's base is checked when the app names no interval, in minutes. */
export const REVIEW_LANDING_EVERY_MINUTES = 5;

/** One open review, as its schedule's `input`: where its task is, and where its run's checkout and base are. */
const openReviewInputSchema = z.object({
  /** The run's topic: the schedule's key, and the `landed` event's. */
  topic: z.string().min(1),
  taskId: z.string(),
  /** The board the task is on, and the session that holds it. */
  collectionId: z.string(),
  session: z.string().nullable().default(null),
  /** The run's checkout. */
  cwd: z.string(),
  /** The base the run's branch was cut from, as the host names it. */
  baseRef: z.string().nullable().default(null),
});

/** One open review, as the manager writes it. */
export type OpenReview = z.input<typeof openReviewInputSchema>;

/** The open reviews' collection on one index, or none: one per index, so every flow that declares it declares the same one. */
const collections = new WeakMap<ScheduleIndex, ReturnType<typeof defineScheduleCollection>>();
let unindexed: ReturnType<typeof defineScheduleCollection> | undefined;

/**
 * The user's open reviews, one schedule each, mirrored into `index` (none: a
 * collection nothing fires). Never isolated, as the schedule's fire reads it
 * from the user's shared cell.
 */
export function openReviewsCollection(index: ScheduleIndex | undefined): ReturnType<typeof defineScheduleCollection> {
  if (index === undefined) return (unindexed ??= defineScheduleCollection({ pattern: `${REVIEWS_OPEN}/**`, flowIsolation: false }));
  let collection = collections.get(index);
  if (collection === undefined) {
    collection = defineScheduleCollection({ pattern: `${REVIEWS_OPEN}/**`, index, flowIsolation: false });
    collections.set(index, collection);
  }
  return collection;
}

/** An open review's schedule: it fires every `everyMinutes`, one fire at a time, with the review as its input. */
export function openReviewSchedule(review: OpenReview, everyMinutes: number) {
  return {
    cron: everyMinutes >= 60 ? "0 * * * *" : `*/${everyMinutes} * * * *`,
    kind: REVIEW_LANDING_KIND,
    onOverlap: "skip" as const,
    enabled: true,
    description: `Checks every ${everyMinutes} minutes whether the work an open review waits on reached its base.`,
    input: review,
  };
}

/** How users read a base: its branch, never `refs/heads/…`; `the base` when there is none. */
export function baseNameOf(baseRef: string | null | undefined): string {
  return baseRef == null || baseRef === "HEAD" ? "the base" : baseRef.replace(/^refs\/heads\//, "");
}

/**
 * Where the run's work is on its base: the base's name and the run's head, when
 * the base's tip as `host` fetches it (`baseTip`) holds that head; `null` when
 * it doesn't, the checkout is gone, or the host can't fetch a base. A fetch
 * that fails is logged, so a check that never ends a review says why.
 */
export async function workOnBase(
  host: Pick<WorkspaceHost, "baseTip">,
  cwd: string,
  baseRef: string | null,
): Promise<{ readonly base: string; readonly commit: string } | null> {
  if (host.baseTip === undefined || !existsSync(cwd)) return null;
  const tip = await host.baseTip({ cwd, baseRef }).catch((error: unknown) => {
    console.warn(`[harness-manager] the base ${baseNameOf(baseRef)} couldn't be fetched in ${cwd}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  });
  const commit = tip === undefined ? null : await headInBase(cwd, tip);
  return commit === null ? null : { base: baseNameOf(baseRef), commit };
}

/** What {@link reviewLandingSchedules} is built with. */
export interface ReviewLandingOptions {
  /** The open reviews, as {@link openReviewsCollection} gives them on the app's index. */
  readonly collection: ReturnType<typeof defineScheduleCollection>;
  /** The index they are mirrored into, which the engine's tick claims due ones from. */
  readonly index: ScheduleIndex;
  /** The host the runs work on, which fetches a base's tip. */
  readonly workspace: Pick<WorkspaceHost, "baseTip">;
  /** The board a task is on, in the session that holds it, as the manager reads it from a claim. */
  readonly ledgers: (ledgerId: string, ctx: BlockContext, session: string | undefined) => Promise<TaskCollectionRef | undefined>;
  /** The collections `ledgers` reads. */
  readonly resources?: Readonly<Record<string, unknown>>;
}

/**
 * The `schedules` (and the `resources`) of the flow an open review's schedule
 * fires on. Each fire checks one review, as its user: one whose task no longer
 * waits on it is forgotten without reading its checkout; one whose work isn't
 * on the base is left for the next fire, as is one whose stop stayed busy.
 */
export function reviewLandingSchedules(options: ReviewLandingOptions): {
  readonly schedules: SchedulesConfig;
  readonly resources: Readonly<Record<string, unknown>>;
} {
  const resources = { ...options.resources, [REVIEWS_OPEN]: options.collection };
  const check = handler({
    name: REVIEW_LANDING_KIND,
    inputSchema: z.unknown(),
    outputSchema: z.object({ ended: z.boolean() }),
    resources: resources as unknown as Record<string, never>,
    execute: async (input, ctx) => {
      const open = (ctx.resources as unknown as Record<string, ResourceCollectionRef<JsonObject> | undefined>)[REVIEWS_OPEN];
      const parsed = openReviewInputSchema.safeParse(input);
      if (!parsed.success) {
        // An entry that names no review fires for nothing: forgotten when it names its key.
        const topic = (input as { topic?: unknown } | null)?.topic;
        if (typeof topic === "string") await open?.delete(topic).catch(() => undefined);
        return { ended: false };
      }
      const review = parsed.data;
      const event = { event: WORK_LANDED_EVENT, key: review.topic };
      const board = await options.ledgers(review.collectionId, ctx, review.session ?? undefined);
      const task = board === undefined ? undefined : await readCommittedTask(board, review.taskId);
      if (task === undefined || userStopClosedBy(task, event) === undefined) {
        await open?.delete(review.topic).catch(() => undefined);
        return { ended: false };
      }
      if ((await workOnBase(options.workspace, review.cwd, review.baseRef)) === null) return { ended: false };
      // `busy` leaves the entry, so the next fire tries again.
      return { ended: (await releaseUserStop(ctx, task, event)) === "released" };
    },
  });
  return {
    schedules: {
      resolve: createResourceCollectionScheduleResolver({ collection: options.collection, blocks: { [REVIEW_LANDING_KIND]: check } }),
      index: options.index,
    },
    resources,
  };
}
