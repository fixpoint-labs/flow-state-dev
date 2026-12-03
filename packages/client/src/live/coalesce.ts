// FIX-2551.
/**
 * The one coalescer: one read in flight and at most one waiting, however many
 * notices land. Every live read in the framework and its apps goes through
 * this file (`client.live`); a lint rule (`fsd/one-coalescer`) keeps a second
 * one from being written anywhere else. Not public.
 */
import { wireTopicKey, type WireNotice } from "@flow-state-dev/contracts";
import { unionNoticeIds } from "@flow-state-dev/contracts/types/push-delivery";

// FIX-2625.
/**
 * What a waiting read is handed when a second notice joins it: one of the same
 * topic, kind and origin is kept, with the ids of both unioned up to the cap
 * (`unionNoticeIds`: none when either names none, or past the cap); a
 * different one widens it to `null` (read everything). Ids union here, and
 * only here.
 */
function mergeNotices(waiting: WireNotice | null, next: WireNotice | null): WireNotice | null {
  if (waiting === null || next === null) return null;
  const same =
    waiting.kind === next.kind &&
    wireTopicKey(waiting.topic) === wireTopicKey(next.topic) &&
    waiting.origin?.requestId === next.origin?.requestId;
  if (!same) return null;
  const ids = unionNoticeIds(waiting.ids, next.ids);
  const { ids: _held, ...notice } = waiting;
  return ids === undefined ? notice : { ...notice, ids };
}

/**
 * How fast reads may start: each waits `quietMs` after the request that
 * starts it, gathering the requests that land meanwhile into the one read,
 * and starts no sooner than `minIntervalMs` after the read before it.
 */
export type ReadPace = { quietMs: number; minIntervalMs: number };

/** A coalesced read: `request` a read for a notice, `close` to drop the waiting one. */
export type Coalesced = {
  request(notice: WireNotice | null): void;
  close(): void;
};

/**
 * Run `read` on request, one at a time. A request made while a read runs
 * queues exactly one more, which starts once that read settles, with the
 * requests' notices merged. `read` settles however it went; `close` drops
 * the waiting one. With `pace`, a read also waits its turn ({@link ReadPace}),
 * merging every request that lands while it waits.
 */
export function coalesce(read: (notice: WireNotice | null) => Promise<void>, pace?: ReadPace): Coalesced {
  let running = false;
  let queued = false;
  let next: WireNotice | null = null;
  let closed = false;
  /** A paced read waiting its turn. */
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let lastStart = -Infinity;

  const run = (notice: WireNotice | null): void => {
    running = true;
    lastStart = Date.now();
    const settled = (): void => {
      running = false;
      if (closed || !queued) return;
      queued = false;
      const waiting = next;
      next = null;
      start(waiting);
    };
    read(notice).then(settled, settled);
  };

  /** Run now, or, paced, once its turn comes, with what lands meanwhile merged in. */
  const start = (notice: WireNotice | null): void => {
    if (pace === undefined) return run(notice);
    next = notice;
    queued = true;
    const delay = Math.max(pace.quietMs, lastStart + pace.minIntervalMs - Date.now());
    waitTimer = setTimeout(() => {
      waitTimer = undefined;
      if (closed) return;
      queued = false;
      const waiting = next;
      next = null;
      run(waiting);
    }, delay);
  };

  return {
    request(notice) {
      if (closed) return;
      if (!running && waitTimer === undefined) return start(notice);
      next = queued ? mergeNotices(next, notice) : notice;
      queued = true;
    },
    close() {
      closed = true;
      queued = false;
      next = null;
      clearTimeout(waitTimer);
      waitTimer = undefined;
    }
  };
}
