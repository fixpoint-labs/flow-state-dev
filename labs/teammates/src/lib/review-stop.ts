/**
 * The review a Waiting card draws, read once from its run session's stops
 * (harness-manager's `readReviewStops`) and never followed: a card holds no
 * stream, so the page's connections don't grow with the tasks waiting on you.
 * A run sent back for changes stops again under a new hold, and the board
 * says so, so the read is made again when the hold changes and at no other
 * time. The task's popup follows the run session itself while it is open.
 */
import { useEffect, useState } from "react";
import { readReviewStops, type CodingBoardTask, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
// The provider and not the app's index: the index imports the screens that read this.
import { useAppClient } from "../app/provider";

/**
 * `task`'s latest review stop's review, for the hold `holdId` the board holds
 * now: `review` once read (`undefined` when the stop carries none), and `read`
 * once the read answered or failed. A read that fails draws the line without
 * its review; the popup still reads the run.
 */
export function useReviewStop(task: CodingBoardTask, holdId: string): { review: ReviewDetail | undefined; read: boolean } {
  const { client } = useAppClient();
  const runSession = task.run?.sessionId;
  // The task's own stops of a run session later tasks share: its requests', else its current run's.
  const requests = (task.requests ?? (task.run?.requestId === undefined ? [] : [task.run.requestId])).join(" ");
  const key = `${runSession ?? ""}\n${holdId}\n${requests}`;
  const [found, setFound] = useState<{ key: string; review: ReviewDetail | undefined }>();
  useEffect(() => {
    if (runSession === undefined) return;
    let current = true;
    const own = new Set(requests.split(" "));
    readReviewStops(client, runSession).then(
      (stops) => current && setFound({ key, review: [...stops].reverse().find((stop) => own.has(stop.requestId))?.review ?? undefined }),
      (error) => {
        console.warn(`teammates: the review stops of run session ${runSession} couldn't be read`, error);
        if (current) setFound({ key, review: undefined });
      },
    );
    return () => {
      current = false;
    };
  }, [client, runSession, key, requests]);
  const mine = found?.key === key ? found : undefined;
  return { review: mine?.review, read: runSession === undefined || mine !== undefined };
}
