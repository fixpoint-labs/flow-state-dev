// FIX-3078.
/**
 * One session, followed live without React: its items, its unfinished runs,
 * and how far what it shows can be trusted. For an app that is not a
 * `useSession` chat view, such as a board of workers or a task's transcript.
 *
 * The feed reads the session's newest items first ({@link readSessionTail}),
 * then joins the session's live follow ({@link followSession}) from where
 * that read began, so nothing kept in between is missed. Copies of one item
 * are joined by {@link mayReplaceItem}: a partial copy never replaces a
 * finished one. The follow reads an item once it is finished, so an answer
 * being written comes from the send's own response, through {@link
 * SessionFeed.followResponse}. A session longer than that first read says so
 * ({@link SessionFeedSnapshot.hasEarlier}), and {@link SessionFeed.loadEarlier}
 * reaches back a page at a time ({@link readSessionEarlier}).
 *
 * **Shared.** Feeds of one session on one client object share one live
 * follow, whatever their filters: it reads every item type, and each feed
 * keeps the ones it shows. History is each feed's own, read with its filter,
 * so a filtered feed finds its newest match in a long session. The follow is
 * counted by its feeds; the last {@link SessionFeed.close} ends it, and
 * {@link SessionFeed.retry} starts it again for every feed that shows it.
 */
import { collapseToCanonicalLog, compareItemOrder } from "@flow-state-dev/contracts/items";
import { isNamedItemType } from "@flow-state-dev/contracts/items/item-type-filter";
import type { OutputItem, SessionRun } from "@flow-state-dev/core/items";
import type { Client, SessionsApi } from "../client";
import { backoffDelay } from "../internal/backoff";
import { KeptByClient } from "../internal/kept";
import { bindStoreToCallbacks } from "../stream-client/bind-store-to-callbacks";
import { createRequestStreamStore } from "../stream-client/request-stream-store";
import { createSSEClientFromResponse } from "../stream-client/streams";
import { followSession, type SessionConnectionStatus, type SessionFollow } from "./follow-session";
import { mayReplaceItem } from "./session-history";
import { readSessionEarlier, readSessionTail, SESSION_WINDOW_PAGE, type SessionItemsWindow } from "./session-window";

/** How long the first retry of a failed history read waits, by default; each later one waits twice as long. */
const DEFAULT_RETRY_MS = 2_000;
/** How many times a failed history read is tried again before the feed stops. */
const HISTORY_RETRIES = 4;
/** The item types `collapseToCanonicalLog` reads to drop a resumed gate's earlier copies. */
const RESUME_MARKERS = ["suspension", "suspension_resume"];

export type SessionFeedOptions = {
  /**
   * Keep only these item types, `data:<dataType>` for the `data` items of one
   * `dataType`. Default: every type. The history's 200 items are counted after
   * this filter, so a feed that names what it shows reads 200 of those.
   */
  readonly itemTypes?: string[];
  /** Keep transient items too. Default false, as `useSession`. */
  readonly includeTransient?: boolean;
  /**
   * How long the first retry of a failed history read waits, in ms; each later
   * one waits twice as long, and after four the feed stops. Default 2000.
   */
  readonly retryMs?: number;
};

/** What a feed shows at one moment. A new, frozen object on every change. */
export type SessionFeedSnapshot = {
  /**
   * The newest history items (`readSessionTail`'s window), the earlier pages
   * {@link SessionFeed.loadEarlier} added, and every item kept since, in
   * display order (`compareItemOrder`).
   */
  readonly items: readonly OutputItem[];
  /**
   * The session holds items older than `items[0]`: show *Load earlier*.
   * `false` until the history read lands.
   */
  readonly hasEarlier: boolean;
  /**
   * The history read has landed: `items` is what the session holds, so an
   * empty list is an empty session, not one still being read. `false` again
   * while the feed starts over.
   */
  readonly historyLoaded: boolean;
  /** The session's unfinished runs, as the follow last read them whole; `null` until it has. */
  readonly runs: readonly SessionRun[] | null;
  /** How far `items` and `runs` can be trusted. See {@link SessionConnectionStatus}. */
  readonly state: SessionConnectionStatus;
  /**
   * The last history read's failure: while it is read again, and after the
   * feed gave up (`stopped`). `null` once a read lands.
   */
  readonly error: Error | null;
};

export interface SessionFeed {
  /** What the feed shows now. The same object until something changes. */
  getSnapshot(): SessionFeedSnapshot;
  /** Called on every change. Returns what stops it. */
  subscribe(listener: (snapshot: SessionFeedSnapshot) => void): () => void;
  /**
   * Keep a send's streamed response (`send(..., { stream: true })`'s
   * `Response`): its items as they are written, until the request ends. The
   * live follow reads the finished copies from there.
   */
  followResponse(response: Response): void;
  /**
   * Add the page of history before `items[0]` (up to 200 items), and say
   * whether there is more (`hasEarlier`). Live items keep arriving meanwhile.
   * Resolves at once when there is nothing earlier, before the history read
   * lands, or once the feed is closed; a call while one is reading shares it.
   * Rejects when the read fails, and leaves the feed as it was.
   */
  loadEarlier(): Promise<void>;
  /**
   * Start over: the live follow, and the history of every feed that shares
   * it. For a feed that gave up (`stopped`, or `lapsed` for long). Does
   * nothing once this feed is closed.
   */
  retry(): void;
  /** Stop: this feed's responses, and the live follow once no other feed shares it. The state becomes `stopped`. */
  close(): void;
}

/** What a feed's client reads with: its history, the changes read, and its socket. */
export type SessionFeedClient = Pick<Client, "subscribe"> & { readonly sessions: Pick<SessionsApi, "state" | "changes"> };

/** What a feed last showed of its session, for the next one with the same filter. */
type LastFeed = Pick<SessionFeedSnapshot, "items" | "hasEarlier">;
const lastFeeds = new KeptByClient<LastFeed>();
const lastFeedKey = (sessionId: string, options: SessionFeedOptions): string =>
  JSON.stringify([sessionId, options.itemTypes ?? [], options.includeTransient === true]);

/**
 * What a feed of `sessionId` with these options last showed on this client, for a screen to draw
 * until its own feed's history lands. It may be out of date. `undefined` when there was none, or
 * the session stopped being readable, or it held no item: that it is still empty waits for the read.
 */
export function lastSessionFeed(client: object, sessionId: string, options: SessionFeedOptions = {}): LastFeed | undefined {
  const last = lastFeeds.get(client, lastFeedKey(sessionId, options));
  return last?.items.length === 0 ? undefined : last;
}

/** One feed, as its share sees it. */
type Member = {
  /** A finished item the follow read: kept if the feed shows it. */
  heard(item: OutputItem): void;
  /** The share's runs or state changed. */
  shared(): void;
  /** Drop what the feed holds and read its history again, then rejoin. */
  startOver(): void;
};

/** One live follow of one session on one client, and the feeds that share it. */
type Share = {
  readonly client: SessionFeedClient;
  readonly sessionId: string;
  readonly members: Set<Member>;
  follow?: SessionFollow;
  /** The `sessionCreatedAt` of the session the follow reads: another session under the id needs another follow. */
  sessionCreatedAt?: number;
  runs: readonly SessionRun[] | null;
  state: SessionConnectionStatus;
};

/** Every client's shares, by session id. Keyed by client object: callers that pass the same client share. */
const shares = new WeakMap<object, Map<string, Share>>();

function shareOf(client: SessionFeedClient, sessionId: string): Share {
  let bySession = shares.get(client);
  if (bySession === undefined) {
    bySession = new Map();
    shares.set(client, bySession);
  }
  let share = bySession.get(sessionId);
  if (share === undefined) {
    share = { client, sessionId, members: new Set(), runs: null, state: "connecting" };
    bySession.set(sessionId, share);
  }
  return share;
}

/** Tell every feed of the share. */
function tellAll(share: Share): void {
  for (const member of [...share.members]) member.shared();
}

/**
 * A feed's history landed: follow from it. The first feed starts the
 * follow; a later one whose history began earlier than the follow reads from
 * moves the follow's floor back to it.
 */
function join(share: Share, after: SessionItemsWindow): void {
  if (share.follow !== undefined) {
    const other = after.sessionCreatedAt !== undefined && share.sessionCreatedAt !== undefined && after.sessionCreatedAt !== share.sessionCreatedAt;
    // The session was made again under its id: the follow and every feed's history are the old one's. Start them
    // all over on the new one; reading the old one would be refused, and stop every feed that shares it.
    if (other) startOver(share);
    else if (after.at !== undefined) share.follow.reachBack(after.at);
    return;
  }
  share.runs = null;
  share.state = "connecting";
  share.sessionCreatedAt = after.sessionCreatedAt;
  const follow: SessionFollow = followSession({
    sessionId: share.sessionId,
    client: share.client,
    after,
    onItem: (item) => {
      if (share.follow !== follow) return;
      for (const member of [...share.members]) member.heard(item);
    },
    onRuns: (runs) => {
      if (share.follow !== follow) return;
      share.runs = runs;
      tellAll(share);
    },
    onConnection: (state) => {
      if (share.follow !== follow) return;
      share.state = state;
      tellAll(share);
    }
  });
  share.follow = follow;
}

/** End the share's follow, if it has one. Its feeds hear nothing more from it. */
function endFollow(share: Share): void {
  const follow = share.follow;
  share.follow = undefined;
  follow?.close();
}

/** A feed leaves; the last one ends the follow. */
function leave(share: Share, member: Member): void {
  share.members.delete(member);
  if (share.members.size > 0) return;
  endFollow(share);
  const bySession = shares.get(share.client);
  if (bySession?.get(share.sessionId) === share) bySession.delete(share.sessionId);
}

/** Start the follow over, and every feed's history with it. */
function startOver(share: Share): void {
  endFollow(share);
  share.runs = null;
  share.state = "connecting";
  for (const member of [...share.members]) member.startOver();
}

/**
 * Follow one session. The feed starts at once and runs until {@link
 * SessionFeed.close}. Feeds of one session on one client share one live
 * follow (see the file header).
 */
export function sessionFeed(client: SessionFeedClient, sessionId: string, options: SessionFeedOptions = {}): SessionFeed {
  const retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
  const shown = options.itemTypes !== undefined && options.itemTypes.length > 0 ? new Set(options.itemTypes) : undefined;
  // The resume markers are read too, though not shown: without them a filtered
  // feed can't tell a resumed gate's earlier copies from its current ones.
  const types = shown === undefined ? undefined : [...new Set([...shown, ...RESUME_MARKERS])];
  const named = types === undefined ? undefined : new Set(types);
  const passes = (item: OutputItem): boolean =>
    (options.includeTransient === true || item.transient !== true) && (named === undefined || isNamedItemType(item, named));

  const share = shareOf(client, sessionId);
  const lastKey = lastFeedKey(sessionId, options);
  /** Keep what the feed shows for the next one: the newest page, which is what that one's own first read brings. */
  const keepLast = (): void => {
    const { items, hasEarlier } = snapshot;
    lastFeeds.set(client, lastKey, { items: items.slice(-SESSION_WINDOW_PAGE), hasEarlier: hasEarlier || items.length > SESSION_WINDOW_PAGE });
  };
  const byKey = new Map<string, OutputItem>();
  const listeners = new Set<(snapshot: SessionFeedSnapshot) => void>();
  const responses = new Set<() => void>();
  let snapshot: SessionFeedSnapshot = Object.freeze({ items: [], hasEarlier: false, historyLoaded: false, runs: null, state: "connecting", error: null });
  let closed = false;
  /** The history read landed and the feed follows the share. */
  let joined = false;
  /** The history read gave up: the feed is `stopped` whatever the share says. */
  let gaveUp = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  /** Bumped on each start over, so a history read from before it is dropped. */
  let generation = 0;
  /** The history read so far: where it starts in the session, for {@link readSessionEarlier}. */
  let historyWindow: SessionItemsWindow | undefined;
  let loadingEarlier: Promise<void> | undefined;

  const keep = (item: OutputItem): boolean => {
    if (!passes(item)) return false;
    const key = `${item.requestId}\u0000${item.id}`;
    if (!mayReplaceItem(byKey.get(key), item)) return false;
    byKey.set(key, item);
    return true;
  };
  // An earlier page is read through to the session's end, so its copy of an
  // unfinished item can be older than the one already held (a send's own
  // stream runs ahead of what is stored): it only fills in items not held.
  const keepEarlier = (item: OutputItem): boolean =>
    item.status === "in_progress" && byKey.has(`${item.requestId}\u0000${item.id}`) ? false : keep(item);
  const publish = (next: Partial<SessionFeedSnapshot>): void => {
    snapshot = Object.freeze({ ...snapshot, ...next });
    for (const listener of [...listeners]) listener(snapshot);
  };
  // A resumed block's copies from before the resume drop out, as they do from
  // a fresh history read and from `useSession`.
  const sortedItems = (): OutputItem[] => {
    const canonical = collapseToCanonicalLog([...byKey.values()].sort(compareItemOrder));
    return shown === undefined ? canonical : canonical.filter((item) => isNamedItemType(item, shown));
  };
  /** The runs and state the feed shows: the share's once it follows it. */
  const fromShare = (): Pick<SessionFeedSnapshot, "runs" | "state"> => ({
    runs: joined ? share.runs : null,
    state: gaveUp ? "stopped" : joined ? share.state : "connecting"
  });

  const member: Member = {
    heard(item) {
      if (joined && !closed && keep(item)) publish({ items: sortedItems() });
    },
    shared() {
      if (!closed && joined) publish(fromShare());
    },
    startOver() {
      if (!closed) restart();
    }
  };
  share.members.add(member);

  const start = async (): Promise<void> => {
    const at = generation;
    let history;
    try {
      history = await readSessionTail(client.sessions, sessionId, { itemTypes: types });
    } catch (cause) {
      if (closed || at !== generation) return;
      const error = cause instanceof Error ? cause : new Error(String(cause));
      // Backed off, and given up: a fixed retry against a host that is down is a steady poll.
      if (failures >= HISTORY_RETRIES) {
        gaveUp = true;
        publish({ error, ...fromShare() });
        return;
      }
      publish({ error });
      retry = setTimeout(() => void start(), backoffDelay(failures, retryMs, Infinity));
      failures += 1;
      return;
    }
    if (closed || at !== generation) return;
    historyWindow = history;
    for (const item of history.items ?? []) keep(item);
    joined = true;
    join(share, history);
    // Joining found another session under the id, and started every feed over, this one too.
    if (closed || at !== generation) return;
    publish({ items: sortedItems(), hasEarlier: history.hasEarlier, historyLoaded: true, error: null, ...fromShare() });
    keepLast();
  };
  /** Start over: drop what the feed holds, read its newest items, follow the session from there. */
  const restart = (): void => {
    generation += 1;
    clearTimeout(retry);
    retry = undefined;
    for (const end of [...responses]) end();
    byKey.clear();
    lastFeeds.delete(client, lastKey);
    historyWindow = undefined;
    failures = 0;
    joined = false;
    gaveUp = false;
    publish({ items: [], hasEarlier: false, historyLoaded: false, runs: null, state: "connecting", error: null });
    void start();
  };
  void start();

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    followResponse(response) {
      if (closed) return;
      const store = createRequestStreamStore();
      let done = false;
      const end = (): void => {
        if (done) return;
        done = true;
        responses.delete(end);
        handle.close();
      };
      const handle = createSSEClientFromResponse({
        response,
        ...bindStoreToCallbacks(store, {
          itemFilter: passes,
          onChange: () => {
            if (done) return;
            store.flushDeltas();
            let changed = false;
            for (const item of store.getSorted()) changed = keep(item) || changed;
            if (changed) publish({ items: sortedItems() });
            if (store.status !== "in_progress") end();
          }
        }),
        onError: () => end(),
        // A response can end without saying how the request ended; the live follow has the rest.
        onClose: () => end()
      });
      responses.add(end);
    },
    loadEarlier() {
      if (loadingEarlier !== undefined) return loadingEarlier;
      const from = historyWindow;
      if (closed || from === undefined || !from.hasEarlier) return Promise.resolve();
      loadingEarlier = (async () => {
        try {
          // Read from the earlier start to the session's end, so nothing stored meanwhile falls between pages.
          const read = await readSessionEarlier(client.sessions, from);
          if (closed || historyWindow !== from) return;
          // Another session took the id since: what every feed of it holds and follows is the old one's.
          if (from.sessionCreatedAt !== undefined && read.sessionCreatedAt !== from.sessionCreatedAt) {
            startOver(share);
            return;
          }
          historyWindow = read;
          for (const item of read.items) keepEarlier(item);
          publish({ items: sortedItems(), hasEarlier: read.hasEarlier });
        } finally {
          loadingEarlier = undefined;
        }
      })();
      return loadingEarlier;
    },
    retry() {
      if (!closed) startOver(share);
    },
    close() {
      if (closed) return;
      closed = true;
      if (retry !== undefined) clearTimeout(retry);
      for (const end of [...responses]) end();
      // A session that stopped being readable (gone, or refused) is not shown again from memory.
      if (snapshot.state === "stopped") lastFeeds.delete(client, lastKey);
      else if (snapshot.historyLoaded) keepLast();
      leave(share, member);
      if (snapshot.state !== "stopped") publish({ state: "stopped" });
      listeners.clear();
    }
  };
}
