// FIX-3078.
/**
 * Following a session live, and saying how far what it last read can be
 * trusted. Every live follow of a session goes through here: {@link
 * sessionFeed} (and so `useSessionFeed`) and `useSession`'s `live`, so all of
 * them keep one meaning for when the follow vouches for a session and when it
 * has stopped.
 *
 * The follow rides the client's one push socket (a live read over
 * `client.subscribe` on the session's topic, as `client.live` makes one). A notice says when, never what: each one wakes one short
 * read, `client.sessions.changes`, of the finished items and unfinished runs
 * since a time floor. The floor and the open runs ride the read:
 *
 * - **Items.** Each read hands back the `at` of the last one as `since`; the
 *   server reads a few seconds before it, so an item can come again. Telling
 *   a repeat apart is the caller's (`requestId` and `id`).
 * - **Runs.** Each read hands back the ids of the runs the last whole answer
 *   named, which the server checks again by key: a run can end with no change
 *   to its own session. When the unfinished runs are more than a page, the
 *   answer carries a cursor, and the follow reads on at once, a page per
 *   request, until the set is whole. `onRuns` only ever hears a whole set.
 * - **The first read** waits for the socket to hear the topic (its connect
 *   read), so nothing kept between the history read and the follow is missed.
 *   Where push is unavailable or lost, it reads at once instead.
 */
import type { OutputItem, SessionRun } from "@flow-state-dev/core/items";
import type { WireNotice } from "@flow-state-dev/contracts";
import type { Client, SessionsApi } from "../client";
import type { PushCoverage } from "../subscribe/push-hub";
import { ClientHttpError } from "../types";
import { liveRead } from "../live/live-read";

/**
 * How far a session follow can be trusted.
 *
 * - `connecting`: no read has landed yet.
 * - `live`: reads land, and push covers the session (or is unavailable on
 *   this host, which reads on its timer): what it shows is current.
 * - `reconnecting`: push covered the session and has stopped (the socket is
 *   down or coming back); reads still land on the timer, so what it shows is
 *   at most a few seconds behind.
 * - `lapsed`: a read has failed; what it last read may be out of date. It
 *   becomes `live` again when a read lands.
 * - `stopped`: it will not come back: refused, the session gone, or closed.
 */
export type SessionConnectionStatus = "connecting" | "live" | "reconnecting" | "lapsed" | "stopped";

/** Answers that mean the session is not there for this caller; reading again can't change them. */
const STOP_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 409]);
/** The notice kinds a session's items and runs change on. */
const SESSION_CHANGE_KINDS: ReadonlySet<string> = new Set(["items", "request", "run"]);
/** Reads come no faster than once a second, each after 100 ms of quiet. */
const FOLLOW_PACE = { quietMs: 100, minIntervalMs: 1_000 } as const;
/** How many times one read starts a run walk again (the runs moved under it) before it leaves the runs as they were. */
const WALK_RESTARTS = 3;

export type FollowSessionOptions = {
  readonly sessionId: string;
  /** The view's client: the follow rides its socket, and reads through its transport with its credential. */
  readonly client: Pick<Client, "subscribe"> & { readonly sessions: Pick<SessionsApi, "changes"> };
  /**
   * The history read the follow carries on from: its `at` (the first read's
   * `since`) and `sessionCreatedAt`, so nothing kept after that read is
   * missed and the follow reads that session and none that takes its id
   * later. Omit to start from the first read, which reaches back a minute.
   */
  readonly after?: { readonly at?: number; readonly sessionCreatedAt?: number };
  readonly itemTypes?: string[];
  /**
   * A finished item the session kept. A later read can deliver an item again;
   * telling a repeat apart is the caller's (`requestId` and `id`, ordered by
   * `compareItemOrder`, or {@link mayReplaceItem}).
   */
  readonly onItem: (item: OutputItem) => void;
  /** The session's unfinished runs: on the first whole set, then on each change. Never a partial set. */
  readonly onRuns?: (runs: readonly SessionRun[]) => void;
  /** Each change of {@link SessionConnectionStatus}, after the first (`connecting`). */
  readonly onConnection?: (state: SessionConnectionStatus) => void;
  /**
   * Read off the state: the follow had vouched for the session and has
   * stopped doing so, on entering `lapsed`, or `stopped` after `live`. A
   * follow refused before any read landed reports nothing, and the view
   * carries on as it would without it.
   */
  readonly onLapsed?: () => void;
};

/** A running follow. */
export type SessionFollow = {
  /** Stop following. The state becomes `stopped`; a view that closes is not told it lapsed. */
  close(): void;
  /**
   * Read from `at` on, when that is earlier than where the follow reads from
   * now: a view that joins with an older history read. Reads at once.
   */
  reachBack(at: number): void;
};

/** Follow one session. See the file header. */
export function followSession(options: FollowSessionOptions): SessionFollow {
  const { sessionId, client } = options;
  let state: SessionConnectionStatus = "connecting";
  let vouched = false;
  let closed = false;
  let landed = false;
  /** A read has begun: the socket's connect read, or one made where push is unavailable. */
  let started = false;
  let stale = false;
  let coverage: PushCoverage | undefined;
  let since = options.after?.at;
  /** An earlier floor a joining view asked for ({@link SessionFollow.reachBack}), for the next read. */
  let reachedBack: number | undefined;
  let sessionCreatedAt = options.after?.sessionCreatedAt;
  /** The ids of the last whole run set; `undefined` until one is read. */
  let openRuns: string[] | undefined;
  let lastRuns: string | undefined;

  const enter = (next: SessionConnectionStatus): void => {
    if (state === next || state === "stopped") return;
    state = next;
    if (next === "live") vouched = true;
    options.onConnection?.(next);
    if (next === "lapsed" || (next === "stopped" && vouched)) options.onLapsed?.();
  };
  /** The state the reads and push say now. */
  const settle = (): void => {
    if (closed || !landed) return;
    if (stale) enter("lapsed");
    else enter(coverage === "lost" ? "reconnecting" : "live");
  };

  /** One read: the changes since the floor, then the rest of a run walk, back to back. */
  const read = async (_notice: WireNotice | null, signal: AbortSignal): Promise<void> => {
    started = true;
    const floor = reachedBack !== undefined && (since === undefined || reachedBack < since) ? reachedBack : since;
    const asked = reachedBack;
    reachedBack = undefined;
    try {
      await readFrom(floor, signal);
    } catch (error) {
      // Tried again on the backoff: still from the earlier floor.
      if (asked !== undefined && (reachedBack === undefined || asked < reachedBack)) reachedBack = asked;
      throw error;
    }
  };
  const readFrom = async (floor: number | undefined, signal: AbortSignal): Promise<void> => {
    const first = await client.sessions.changes(sessionId, {
      ...(floor !== undefined ? { since: floor } : {}),
      ...(sessionCreatedAt !== undefined ? { sessionCreatedAt } : {}),
      ...(options.itemTypes !== undefined && options.itemTypes.length > 0 ? { itemTypes: options.itemTypes } : {}),
      ...(openRuns !== undefined ? { openRuns } : {}),
      signal
    });
    let runs: SessionRun[] | undefined = [...first.runs];
    let cursor = first.cursor;
    let restarts = 0;
    while (cursor !== undefined) {
      const page = await client.sessions.changes(sessionId, { cursor, sessionCreatedAt: first.sessionCreatedAt, signal });
      if (page.restarted === true) {
        restarts += 1;
        if (restarts > WALK_RESTARTS) {
          // The runs keep moving under the walk: keep the last whole set; the next read walks again. It hands
          // back no ids: with the floor moving past runs this walk never delivered, the server would check only
          // the old ids by key, and those runs would stay missing.
          runs = undefined;
          openRuns = undefined;
          break;
        }
        runs = [];
      }
      runs.push(...page.runs);
      cursor = page.cursor;
    }
    if (closed) return;
    since = first.at;
    sessionCreatedAt = first.sessionCreatedAt;
    for (const item of first.items) {
      options.onItem(item);
      if (closed) return;
    }
    if (runs !== undefined) {
      openRuns = runs.map((run) => run.id);
      const seen = JSON.stringify(runs);
      if (seen !== lastRuns) {
        lastRuns = seen;
        options.onRuns?.(runs);
        if (closed) return;
      }
    }
    landed = true;
    settle();
  };

  const live = liveRead<void>((topics, subscribeOptions) => client.subscribe(topics, subscribeOptions), [{ scope: "session", id: sessionId }], {
    read,
    hear: (notice) => SESSION_CHANGE_KINDS.has(notice.kind),
    // The first read is the socket's connect read: one made before the socket
    // hears the topic could miss a change made between the two.
    readNow: false,
    pace: FOLLOW_PACE,
    onStale: (now) => {
      stale = now;
      settle();
    },
    onError: (error) => {
      if (error instanceof ClientHttpError && STOP_STATUSES.has(error.status)) stop();
    },
    onCoverage: (now) => {
      const before = coverage;
      coverage = now;
      // No connect read is coming (no push here, or it went before it heard
      // the topic): read now, not on the timer's first tick.
      if (!landed && before === undefined && now !== "covered") live.refresh();
      settle();
    }
  });

  const stop = (): void => {
    if (closed) return;
    closed = true;
    live.close();
    enter("stopped");
  };

  return {
    close: () => {
      // A view that closes the follow itself is not told it lapsed.
      vouched = false;
      stop();
    },
    reachBack: (at) => {
      if (closed || (since !== undefined && at >= since) || (reachedBack !== undefined && at >= reachedBack)) return;
      reachedBack = at;
      // Before the first read begins, that read (the socket's connect read) takes it.
      if (started) live.refresh();
    }
  };
}
