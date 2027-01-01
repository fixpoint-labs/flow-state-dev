/**
 * The review a Waiting card draws, read once from its run session's stops
 * (harness-manager's `readReviewStops`), kept for the page, and never followed: a card holds no
 * stream, so the page's connections don't grow with the tasks waiting on you.
 * A run sent back for changes stops again under a new hold, and the board
 * says so, so the read is made again when the hold changes and at no other
 * time. The task's popup follows the run session itself while it is open.
 */
import { useEffect, useState } from "react";
import { readReviewStops, type CodingBoardTask, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { answersOf } from "../../plugin-ui/kept";
// The provider and not the app's index: the index imports the screens that read this.
import { useAppClient } from "../app/provider";

/**
 * The review of the stop the board's hold `holdId` on `task` is for (a stop's
 * `holdId` is that id): `review` once read (`undefined` when the stop carries
 * none, or isn't in the run session yet), and `read` once the read answered or
 * failed. A read that fails draws the line without
 * its review; the popup still reads the run.
 */
export function useReviewStop(task: CodingBoardTask, holdId: string): { review: ReviewDetail | undefined; read: boolean } {
  const { client } = useAppClient();
  const runSession = task.run?.sessionId;
  const key = `${runSession ?? ""}\n${holdId}`;
  const [found, setFound] = useState<{ key: string; review: ReviewDetail | undefined }>();
  // A stop never changes once it is there, so a review read before is this one, and isn't read again.
  const answers = answersOf(client);
  const before = answers.get(`review ${key}`).value as ReviewDetail | undefined;
  const readBefore = before !== undefined;
  useEffect(() => {
    if (runSession === undefined || readBefore) return;
    let current = true;
    readReviewStops(client, runSession).then(
      // The hold's own stop and no other: a hold the board shows before its stop can be read draws no review, never the round before's.
      (stops) => {
        const review = stops.find((stop) => stop.holdId === holdId)?.review ?? undefined;
        if (review !== undefined) answers.set(`review ${key}`, { value: review });
        if (current) setFound({ key, review });
      },
      (error) => {
        console.warn(`workstation: the review stops of run session ${runSession} couldn't be read`, error);
        if (current) setFound({ key, review: undefined });
      },
    );
    return () => {
      current = false;
    };
  }, [client, answers, runSession, key, holdId, readBefore]);
  const mine = found?.key === key ? found : undefined;
  return { review: mine?.review ?? before, read: runSession === undefined || mine !== undefined || readBefore };
}
