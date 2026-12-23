import { useCallback, useState } from "react";
import { readRecord, writeEntry } from "./stored";

const KEY = "teammates.seen";

/**
 * How many entries of each worker's conversation this viewer has seen, kept in
 * this browser. `markSeen` records a new count; a worker never marked is `undefined`.
 */
export function useSeen(): [Record<string, number>, (worker: string, count: number) => void] {
  const [seen, setSeen] = useState(() => readRecord<number>(KEY));
  const markSeen = useCallback((worker: string, count: number) => {
    setSeen((prev) => (prev[worker] === count ? prev : writeEntry(KEY, worker, count, prev)));
  }, []);
  return [seen, markSeen];
}
