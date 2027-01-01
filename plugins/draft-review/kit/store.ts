/** Where reviews live: one record each, so a long one costs the others nothing, and one short list of them all. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { z } from "zod";
import { type Line, lineOf, MOST, Refused, type Review } from "../ui/rules";
import { listSchema, reviewSchema } from "./schema";

/** What the list, the sidebar row and the reply buttons load: no document's text. */
export const listResources = {
  draftReviews: defineResource({ ref: "draft-review/list", scope: "user", flowIsolation: false, stateSchema: listSchema, default: { reviews: [] } as z.infer<typeof listSchema> }),
} as const;
export const resources = {
  ...listResources,
  draftReview: defineResourceCollection({ pattern: "draft-review/reviews/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: reviewSchema }),
} as const;

type List = { readonly reviews: readonly Line[] };
type Kept = { readonly state: Review };
type Reviews = {
  getOptional(key: string): Promise<Kept | undefined>;
  create(key: string, state: Review): Promise<Kept>;
  delete(key: string): Promise<void>;
};
// The context a block gets isn't typed by the resources it declares, so the casts are here once.
const listOf = (ctx: BlockContext) => (ctx.resources as unknown as { draftReviews: { readonly state: List } }).draftReviews;
const reviewsOf = (ctx: BlockContext) => (ctx.resources as unknown as { draftReview: Reviews }).draftReview;

export const readList = (ctx: BlockContext): readonly Line[] => listOf(ctx).state.reviews;
export const readReview = async (ctx: BlockContext, id: string): Promise<Review | undefined> => (await reviewsOf(ctx).getOptional(id))?.state;

const changeList = (ctx: BlockContext, next: (now: readonly Line[]) => readonly Line[]) =>
  retryOnConflict(() => updateStateWith(listOf(ctx) as never, (now: List) => ({ state: { reviews: next(now.reviews) }, result: undefined }) as never));
/** Put a review's line in the list. Two writes can arrive in either order: the later state wins. */
const list = (ctx: BlockContext, review: Review) =>
  changeList(ctx, (now) => (now.some((one) => one.id === review.id && one.rev >= review.rev) ? now : [...now.filter((one) => one.id !== review.id), lineOf(review)]));

export async function addReview(ctx: BlockContext, review: Review): Promise<void> {
  if (readList(ctx).length >= MOST.reviews) throw new Refused(`You have ${MOST.reviews} reviews. Delete some you no longer need.`);
  await reviewsOf(ctx).create(review.id, review);
  await list(ctx, review);
}
/** Change a review as it is now, in one step, so two windows never lose each other's change. A `Refused` is thrown, and nothing is stored. */
export async function changeReview(ctx: BlockContext, id: string, next: (now: Review) => Review): Promise<Review> {
  const kept = await reviewsOf(ctx).getOptional(id);
  if (kept === undefined) throw new Refused("This review was deleted.");
  const review = (await retryOnConflict(() =>
    updateStateWith(kept as never, (now: Review) => {
      const state = next(now);
      return { state, result: state } as never;
    }),
  )) as Review;
  await list(ctx, review);
  return review;
}
export async function dropReview(ctx: BlockContext, id: string): Promise<void> {
  await reviewsOf(ctx).delete(id);
  await changeList(ctx, (now) => now.filter((one) => one.id !== id));
}

/** Run `make`; a refusal comes back in words instead of failing the request. */
export async function told<T extends object>(make: () => Promise<T>): Promise<T | { refused: string }> {
  try {
    return await make();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { refused: error.message };
  }
}
