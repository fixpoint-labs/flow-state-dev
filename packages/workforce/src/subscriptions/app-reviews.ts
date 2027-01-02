// FIX-3538.
/**
 * The reviews the app itself posted, so a coding task hears them though they come from its own
 * account and no reviewers list names it.
 *
 * One org-scoped, server-only record per thread, written by the act that posts, before it posts. It is
 * off the subscriptions, whose entries a new follow replaces, and at org scope because routing runs as
 * the service, which reads no user's own state.
 *
 * **How a review is recognised.** By a digest of its exact text and the account that posted it, never by
 * its id alone: anyone who can write to the repository can edit a review, and GitHub still names the
 * first author. An edited one no longer matches. The first review that matches binds the record, by
 * its object id, and no other matches after, so a copy of the text is nobody's.
 *
 * **What it grants.** `appReview` on a candidate, which the own-account and trusted-reviewers screens
 * read: only for a review with findings, only to a coding task's follow, and only that of the user whose
 * orchestrator posted it. {@link usersOfAppReview} is the one place that decides it, from the record:
 * nothing an event or a run's input carries can set it.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import { collectionAt, readCommitted, retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, SubscriptionEvent } from "@flow-state-dev/core/types";
import { z } from "zod";
import { sha256Hex } from "../sha256-hex";
import { APP_REVIEWS_PATTERN, APP_REVIEWS_RESOURCE } from "./keys";
import { indexKeyOf, type IndexEntry } from "./rows";

/** One review the app posted, or is about to. */
const appReviewSchema = z.object({
  /** Whose orchestrator posted it: only this user's follow hears it. */
  userId: z.string().min(1),
  /** The commit it reviews. */
  head: z.string().min(1),
  /** The account it is posted as, in the form an event's sender id has. */
  account: z.string().min(1),
  /** The SHA-256 of its exact text. */
  digest: z.string().min(1),
  /** How many findings it has: one without any is posted and wakes nobody. */
  findings: z.number().int().nonnegative(),
  /** The most urgent of them, or null without any. */
  worst: z.enum(["P0", "P1", "P2", "P3"]).nullable(),
  /** How many changed files it didn't read. */
  unread: z.number().int().nonnegative(),
  /** The object id of the review it was matched to (`review:<id>`), or null before one was. */
  object: z.string().min(1).nullable(),
  /** The session posting it, and when it put it on record: its claim on the head ({@link claimAppReview}). */
  by: z.string().min(1),
  at: z.number()
});

export type AppReview = z.infer<typeof appReviewSchema>;

const appReviewsSchema = z.object({ reviews: z.array(appReviewSchema).default([]) });

/** How many reviews a thread's record keeps, the oldest forgotten first. */
const MAX_APP_REVIEWS = 100;

/** How long an unmatched review holds its head for the session posting it: past any post's own timeout. */
const CLAIM_MS = 60_000;

const appReviewsCollection = defineResourceCollection({
  pattern: APP_REVIEWS_PATTERN,
  scope: "org",
  flowIsolation: false,
  prefetchMode: "lazy",
  stateSchema: appReviewsSchema
});

/** The record, for a block that posts a review, reads one, or screens an event. */
export const appReviewResources = { [APP_REVIEWS_RESOURCE]: appReviewsCollection } as const;

const recordsOf = (ctx: BlockContext) =>
  collectionAt<z.infer<typeof appReviewsSchema>>(ctx, APP_REVIEWS_RESOURCE, (accessor) => `The running block doesn't declare "${accessor}". Spread \`appReviewResources\` into its resources.`);

const digestOf = (text: string) => sha256Hex(text, 32);

/** The reviews on record for `thread`, oldest first, as committed now: another session may have posted since this run began. */
export async function appReviewsOf(ctx: BlockContext, thread: string): Promise<readonly AppReview[]> {
  const ref = await recordsOf(ctx).getOptional(indexKeyOf(thread));
  return (ref && (await readCommitted(ref, (s) => s.reviews))) ?? [];
}

/**
 * Put a review on record, before it is posted: the claim on its head, one per user, since two of a
 * user's sessions may each review it. Refused, answering false, while the head has a review matched, or
 * another session's was put on record under {@link CLAIM_MS} ago and may be on its way. Older, that
 * session failed or died, and the head is free again. With `again`, one that's there already doesn't
 * refuse it: the user wants another.
 *
 * It replaces what the user has on record unmatched, but for another head's still on its way: a post
 * that failed must not leave a text that some later review could match.
 */
export async function claimAppReview(ctx: BlockContext, thread: string, review: Omit<AppReview, "digest" | "object" | "at"> & { readonly text: string }, again = false): Promise<boolean> {
  const { text, ...rest } = review;
  const entry: AppReview = { ...rest, digest: await digestOf(text), object: null, at: Date.now() };
  const ref = await recordsOf(ctx).getOrCreate(indexKeyOf(thread));
  const posting = (r: AppReview) => r.object === null && r.by !== entry.by && r.at > entry.at - CLAIM_MS;
  const claimed = await retryOnConflict(() =>
    updateStateWith<z.infer<typeof appReviewsSchema>, boolean>(ref, (s) => {
      const its = s.reviews.filter((r) => r.userId === entry.userId);
      if (its.some((r) => r.head === entry.head && ((r.object !== null && !again) || posting(r)))) return { state: s, result: false };
      return { state: { ...s, reviews: [...s.reviews.filter((r) => r.userId !== entry.userId || r.object !== null || posting(r)), entry].slice(-MAX_APP_REVIEWS) }, result: true };
    })
  );
  return claimed === true;
}

/** A review as GitHub holds it, or as its event carries it. */
export interface PostedReview {
  readonly object: string;
  readonly account: string;
  readonly text: string;
}

/**
 * The reviews on record that `posted` is, at most one per user, each bound to it now when it is the
 * first to match.
 */
export async function matchAppReview(ctx: BlockContext, thread: string, posted: PostedReview): Promise<AppReview[]> {
  const ref = await recordsOf(ctx).getOptional(indexKeyOf(thread));
  if (ref === undefined || ref.state.reviews.length === 0) return [];
  const digest = await digestOf(posted.text);
  const isText = (r: AppReview) => r.digest === digest && r.account === posted.account;
  const matched = (reviews: readonly AppReview[]): AppReview[] =>
    [...new Set(reviews.map((r) => r.userId))].flatMap((userId) => {
      const its = reviews.filter((r) => r.userId === userId);
      // Bound already: it is that review, and only while its text is unchanged.
      const bound = its.find((r) => r.object === posted.object);
      const found = bound === undefined ? its.find((r) => r.object === null && isText(r)) : isText(bound) ? bound : undefined;
      return found === undefined ? [] : [found];
    });
  if (matched(ref.state.reviews).length === 0) return [];
  // Decided on the committed record: two copies at once can't both be the first.
  return (
    (await retryOnConflict(() =>
      updateStateWith<z.infer<typeof appReviewsSchema>, AppReview[]>(ref, (s) => {
        const found = matched(s.reviews);
        return found.every((r) => r.object !== null)
          ? { state: s, result: found }
          : { state: { ...s, reviews: s.reviews.map((r) => (found.includes(r) ? { ...r, object: posted.object } : r)) }, result: found };
      })
    )) ?? []
  );
}

/** The users whose coding task hears `event` as a review the app posted: those with it on record, with findings. */
export async function usersOfAppReview(ctx: BlockContext, event: SubscriptionEvent): Promise<ReadonlySet<string>> {
  // A bot's id has the form of a user's login, so a bot is never the posting account.
  if (event.kind !== "review" || event.sender.role === "bot") return new Set();
  const users = new Set<string>();
  for (const thread of event.threads) {
    for (const review of await matchAppReview(ctx, thread, { object: event.object.id, account: event.sender.id, text: event.text })) {
      if (review.findings > 0) users.add(review.userId);
    }
  }
  return users;
}

/** The mark `entry`'s candidate carries: set for a coding task's own follow (it hears its thread's close) of one of `users`. */
export function heardAsAppReview(users: ReadonlySet<string>, entry: Pick<IndexEntry, "userId" | "hearsClose">): { appReview?: true } {
  return users.has(entry.userId) && entry.hearsClose === true ? { appReview: true } : {};
}
