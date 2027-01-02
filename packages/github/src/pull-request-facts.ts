// FIX-3483.
/** What a pull request's work item keeps, and how its key names one. */
import { z } from "zod";

/** The type's name, part of every item's stored id. **Pinned.** */
export const PULL_REQUEST_ITEM = "pull-request";

export const reviewWordSchema = z.enum(["changes-requested", "approved", "commented"]);

const pullRequestReviewerSchema = z.object({
  login: z.string(),
  /** What they last said. */
  said: reviewWordSchema,
  /** Whether they said it about the latest commit. */
  onHead: z.boolean(),
});

/** One reviewer of a pull request, and what they last said. */
export type PullRequestReviewer = z.infer<typeof pullRequestReviewerSchema>;

export const pullRequestFactsSchema = z.object({
  title: z.string(),
  url: z.string(),
  /** The latest commit. */
  head: z.string(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  /**
   * The latest commit's checks as a whole: `none` when nothing is required and nothing has reported,
   * `unknown` when they can't be read whole. Null once it's merged or closed.
   */
  checks: z.enum(["green", "running", "red", "none", "unknown"]).nullable(),
  /** Whether it conflicts with its base branch. Null while GitHub hasn't worked it out, and once it's merged or closed. */
  conflicts: z.boolean().nullable().default(null),
  /** Whether its branch is in somebody's fork, so its code may come from anyone. */
  fork: z.boolean().default(false),
  reviews: z.object({
    /** One word for all of them: anyone asking for changes, else anyone approving, else anyone commenting. Not whether GitHub would let it merge. */
    said: z.enum([...reviewWordSchema.options, "none", "unknown"]),
    by: z.array(pullRequestReviewerSchema),
  }),
});

/** What a pull request's work item keeps, all of it from GitHub. */
export type PullRequestFacts = z.infer<typeof pullRequestFactsSchema>;

/** A pull request on github.com. */
export const pullRequestAtSchema = z.object({ repository: z.string(), number: z.number() });
/** {@link pullRequestAtSchema}'s type. */
export type PullRequestAt = z.infer<typeof pullRequestAtSchema>;

/** Which pull request an item's key names (core's `pullRequestKey`), or `undefined` when it isn't one on github.com. */
export function pullRequestAt(key: string): PullRequestAt | undefined {
  const at = /^github\.com\/([\w.-]+\/[\w.-]+)\/(\d+)$/.exec(key);
  return at === null ? undefined : { repository: at[1]!, number: Number(at[2]) };
}

/** Where a pull request is, as GitHub gives it: read by itself, or in a repository's list. */
export function pullRequestState(pr: Record<string, unknown>): PullRequestFacts["state"] {
  if (pr.merged === true || typeof pr.merged_at === "string") return "merged";
  return pr.state === "closed" ? "closed" : pr.draft === true ? "draft" : "open";
}
