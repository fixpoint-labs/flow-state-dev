/**
 * The `code-reviewer` flow served alongside Teammates' own flows:
 * - `list` view (user-scoped): reads every per-review resource from the
 *   `codeReviews/*` collection with live counts for the Review Manager sidebar
 *   tab, tab item, and reviews sheet.
 * - `get` view (user-scoped): reads one review resource by ID.
 * - `remove` action: deletes one review resource from the collection.
 */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import {
  countReviews,
  reviewCountsSchema,
  reviewRecordSchema,
  type ResolvedCodeReviewerConfig,
} from "./schema";
import {
  codeReviewsResources,
  getReviewRecord,
  listReviewRecords,
  removeReviewRecord,
} from "./store";

/** Flow kind name shared between the server flow and the browser UI fills. */
export const CODE_REVIEWER_API_FLOW = "code-reviewer-ui";

/** View name that returns every review resource and aggregate counts. */
export const CODE_REVIEWER_LIST_VIEW = "list";

/** View name that returns a single review resource by ID. */
export const CODE_REVIEWER_GET_VIEW = "get";

const listOutputSchema = z.object({
  autoReview: z.boolean(),
  defaultAspects: z.array(z.string()),
  preferredHarnesses: z.array(z.string()),
  counts: reviewCountsSchema,
  reviews: z.array(reviewRecordSchema),
});

/** Build the `code-reviewer-ui` flow instance serving live views & mutations over `codeReviews/*`. */
export function createCodeReviewerApiFlow(config: ResolvedCodeReviewerConfig) {
  const listView = defineView({
    scope: "user",
    description: "Every code review resource left by the Review Manager, newest first, with live status counts.",
    block: handler({
      name: CODE_REVIEWER_LIST_VIEW,
      inputSchema: z.object({}),
      outputSchema: listOutputSchema,
      resources: codeReviewsResources,
      execute: async (_input, ctx) => {
        const reviews = await listReviewRecords(ctx);
        return {
          autoReview: config.autoReview,
          defaultAspects: [...config.defaultAspects],
          preferredHarnesses: [...config.preferredHarnesses],
          counts: countReviews(reviews),
          reviews,
        };
      },
    }),
  });

  const getView = defineView({
    scope: "user",
    description: "Read one code review resource by ID.",
    block: handler({
      name: CODE_REVIEWER_GET_VIEW,
      inputSchema: z.object({ reviewId: z.string().min(1) }),
      outputSchema: z.object({ found: z.boolean(), review: reviewRecordSchema.nullable() }),
      resources: codeReviewsResources,
      execute: async (input, ctx) => {
        const review = await getReviewRecord(ctx, input.reviewId.trim());
        return { found: review !== null, review };
      },
    }),
  });

  const removeAction = handler({
    name: "remove",
    inputSchema: z.object({ reviewId: z.string().min(1) }),
    outputSchema: z.object({ removed: z.boolean() }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => ({
      removed: await removeReviewRecord(ctx, input.reviewId.trim()),
    }),
  });

  return defineFlow({
    kind: CODE_REVIEWER_API_FLOW,
    description: "Read and manage per-review resources stored in the Review Manager's codeReviews/* collection.",
    actions: {
      remove: { inputSchema: removeAction.inputSchema, block: removeAction },
    },
    views: {
      [CODE_REVIEWER_LIST_VIEW]: listView,
      [CODE_REVIEWER_GET_VIEW]: getView,
    },
  })({ id: CODE_REVIEWER_API_FLOW });
}
