import type { ReviewDetail, CodingBoardTask } from "../app";
import { ReviewHold } from "@flow-state-dev/ui/components/review-hold.tsx";

/**
 * A thread ready for review, said once, at the end of the sheet's feed, with
 * the registry's review card drawn for display only: the composer under the
 * feed holds Resolve and the request for changes. A coding thread shows its run's commits and the judge's verdict; a
 * thread with no run review (a plain worker's) shows its note instead; a
 * coding thread whose review isn't read yet shows the headline alone rather
 * than the stop's raw prompt.
 */
export function ReviewCard({ task, review }: { task: CodingBoardTask; review: ReviewDetail | undefined }) {
  const note = review === undefined && task.harness == null ? task.asks[0]?.ask.prompt : undefined;
  return (
    <div className="min-w-0">
      <ReviewHold review={review} prompt={note} />
    </div>
  );
}
