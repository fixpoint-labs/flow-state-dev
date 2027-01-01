import { useCallback, useState } from "react";
import type { ItemLine } from "@flow-state-dev/react";
import { readRecord, writeEntry } from "./stored";

/** Not `workstation.seen`: that held how many lines were loaded, a number that changes with how much of the conversation is. */
const KEY = "workstation.seenUpTo";

/**
 * When each thing a worker has for you to read was written: a reply it finished, and a turn that
 * failed. What it did on the way there (tool calls, tasks filed, messages to others, an approval) isn't
 * one, nor is a reply still being written or cut off.
 */
function newsOf(lines: readonly ItemLine[]): number[] {
  return lines.flatMap((line) => {
    if (line.kind === "failed") return [line.item.ts ?? 0];
    if (line.kind !== "assistant" || line.streaming || line.incomplete || line.item.status === "in_progress") return [];
    return [line.item.ts ?? 0];
  });
}

/** When the newest thing to read in `lines` was written; 0 when there is none. */
export const newestOf = (lines: readonly ItemLine[]): number => Math.max(0, ...newsOf(lines));

/** How many replies and failed turns in `lines` came after `seen`. A worker never seen starts with nothing unread. */
export const unreadIn = (lines: readonly ItemLine[], seen: number | undefined): number => (seen === undefined ? 0 : newsOf(lines).filter((ts) => ts > seen).length);

/** Whether `lines`, `worker`'s main conversation, holds something this viewer hasn't read, by the marks as they are now. */
export const hasUnread = (worker: string, lines: readonly ItemLine[]): boolean => unreadIn(lines, readRecord<number>(KEY)[worker]) > 0;

/**
 * How far this viewer has read each worker's main conversation, kept in this browser: when the newest
 * thing they saw there was written. A time, so it holds however much of the conversation is loaded.
 * `markSeen` records a new one; a worker never marked is `undefined`.
 */
export function useSeen(): [Record<string, number>, (worker: string, upTo: number) => void] {
  const [seen, setSeen] = useState(() => readRecord<number>(KEY));
  const markSeen = useCallback((worker: string, upTo: number) => {
    setSeen((prev) => (prev[worker] === upTo ? prev : writeEntry(KEY, worker, upTo)));
  }, []);
  return [seen, markSeen];
}
