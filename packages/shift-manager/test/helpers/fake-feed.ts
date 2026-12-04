// A stand-in for react's `useSessionFeed`, for a component test:
// `vi.mock("@flow-state-dev/react", async (original) => ({ ...(await original<object>()), ...(await import("./helpers/fake-feed")).fakeFeeds(...) }))`.
import { useEffect, useState } from "react";
import { errorText } from "@flow-state-dev/core/helpers";

/** Where a fake feed reports: what its first read answered, what a case pushes, and a failure. */
export type FakeFeed = {
  sessionId: string;
  closed: boolean;
  onRead(read: { items: unknown[]; truncated: boolean; loadEarlier?: () => Promise<void> }): void;
  onFailure(failure: { message: string }): void;
};

/**
 * A `useSessionFeed` whose first answer is `read(sessionId)`'s (when given), and each feed it
 * opens pushed to `opened`. A failure after items landed keeps them, as the feed does. Its
 * `retry` opens every feed on that session anew, as the shared feed starts over for every pane.
 */
export function fakeFeeds(opened: FakeFeed[], read?: (sessionId: string) => unknown, retried: string[] = []) {
  // Each mounted feed's restart, by session: Retry opens that session's feeds anew.
  const restarts = new Map<string, Set<() => void>>();
  const retry = (sessionId: string) => () => {
    retried.push(sessionId);
    for (const restart of [...(restarts.get(sessionId) ?? [])]) restart();
  };
  return {
    useSessionFeed: (sessionId: string | null | undefined) => {
      const [generation, setGeneration] = useState(0);
      useEffect(() => {
        if (sessionId == null) return;
        const restart = () => setGeneration((n) => n + 1);
        const set = restarts.get(sessionId) ?? new Set();
        restarts.set(sessionId, set.add(restart));
        return () => void set.delete(restart);
      }, [sessionId]);
      const [held, setHeld] = useState<{ sessionId: string; items?: unknown[]; hasEarlier: boolean; loadEarlier: () => Promise<void>; error: Error | null }>();
      useEffect(() => {
        if (sessionId == null) return;
        const entry: FakeFeed = {
          sessionId,
          closed: false,
          onRead: (got) => {
            if (!entry.closed) setHeld({ sessionId, items: got.items, hasEarlier: got.truncated, loadEarlier: got.loadEarlier ?? (async () => {}), error: null });
          },
          onFailure: (why) => {
            if (!entry.closed) setHeld((was) => (was?.items !== undefined ? was : { sessionId, hasEarlier: false, loadEarlier: async () => {}, error: new Error(why.message) }));
          },
        };
        opened.push(entry);
        // A restart drops what the feed it replaced read, as a new feed starts empty.
        if (generation > 0) setHeld(undefined);
        if (read !== undefined) {
          Promise.resolve(read(sessionId)).then(
            (got) => entry.onRead(got as never),
            (error: unknown) => entry.onFailure({ message: errorText(error) }),
          );
        }
        return () => void (entry.closed = true);
      }, [sessionId, generation]);
      return held === undefined || held.sessionId !== sessionId ? undefined : { ...held, state: "live", runs: null, followResponse: () => {}, retry: retry(sessionId!) };
    },
  };
}
