/**
 * The verdict an accept of a coding run's review stop sends. The stop itself
 * is read with harness-manager's `latestReviewStop` (`src/app/tasks.ts`).
 */
import type { ReviewAnswer, ReviewLand } from "@flow-state-dev/ui/components/review-hold.tsx";

/**
 * The verdict an accept sends: plain, or naming how the work lands. Without a `land` the key is
 * absent, so a plain accept on a run that can't land reads as it always did. Exported for its tests.
 */
export function acceptOf(land?: ReviewLand): ReviewAnswer {
  return land === undefined ? { verdict: "accepted" } : { verdict: "accepted", land };
}
