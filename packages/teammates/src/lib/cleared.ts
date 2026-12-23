/**
 * Failed tasks a viewer cleared from a teammate's panel. Clearing only hides a
 * row in this browser: the task, its history and its board row stay as they
 * are, and the popup, the conversation and the heading's counts still show it.
 */
import { useCallback, useState } from "react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { readRecord, writeEntry } from "./stored";

const KEY = "teammates.cleared";

/**
 * What a cleared row is remembered by: the task and when it ended. A retried
 * task that fails again ends at a new time, so its new failure shows again.
 */
export function clearMark(t: Pick<CodingBoardTask, "id" | "completedAt">): string {
  return `${t.id}@${t.completedAt ?? ""}`;
}

/** One conversation's cleared marks, and a call that clears more. */
export function useCleared(sessionId: string): [ReadonlySet<string>, (marks: readonly string[]) => void] {
  const [all, setAll] = useState(() => readRecord<string[]>(KEY));
  const clear = useCallback(
    (marks: readonly string[]) =>
      // With this conversation's stored marks: another tab may have cleared more of it since.
      setAll((held) => writeEntry(KEY, sessionId, [...new Set([...(held[sessionId] ?? []), ...(readRecord<string[]>(KEY)[sessionId] ?? []), ...marks])], held)),
    [sessionId],
  );
  return [new Set(all[sessionId]), clear];
}
