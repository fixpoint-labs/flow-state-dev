/**
 * Session-focused reactive hook for session lifecycle, request streaming, and item views.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ClientHttpError,
  compareItemOrder,
  createRequestStreamStore,
  createSSEClientFromResponse,
  type ExecuteActionResponse,
  type FlowHandle,
  type RequestSSECallbacks,
  type RequestStreamHandle,
  type SessionDetail,
  type SessionRequestSummary,
  type SessionStateSnapshotResponse,
  type ChildSessionSummary,
  type WireNotice,
  topic
} from "@flow-state-dev/client";
import type {
  ContentAudioDeltaEvent,
  FileContent,
  ItemVisibility,
  MessageItem,
  OutputItem,
  ReasoningItem,
  ResourceChangeItem,
  SessionMetadataChangedEvent,
  SessionRun,
  StateChangeItem,
  SuspensionItem
} from "@flow-state-dev/core/items";
import { backoffDelay, followSession, mayReplaceItem, readSessionHistory, liveRead, storageRootsOf } from "@flow-state-dev/client/internal";
import { isRequestStoppedItem, REQUEST_STOPPED_CODE } from "@flow-state-dev/contracts/items/request-stopped";
import { ENDED_REQUEST_STATUSES } from "@flow-state-dev/contracts/types/request-status";
import { mayHold } from "@flow-state-dev/contracts/types/view-hearing";
import type { RequestStatus, ResumeAction } from "@flow-state-dev/core/types";
// From contracts, not core: react may only type-import core.
import { resolveItemVisibility } from "@flow-state-dev/contracts";
import { useFlowContext } from "../context/FlowContext";
import { useClient } from "../internal/useClient";
import { answerStop } from "../internal/answerStop";
import {
  isReducibleStateChange,
  isReplayableStateChange,
  mergeStateChangeIntoSnapshot
} from "../internal/mergeStateChangeIntoSnapshot";
import {
  isReducibleResourceChange,
  mergeResourceChangeIntoSnapshot
} from "../internal/mergeResourceChangeIntoSnapshot";

/**
 * Where one read of session state stands, taken when it is requested: its place
 * among every read of state, and how many live changes had arrived by then. Later
 * ones are put back on top of what it read.
 */
type StateRead = { sequence: number; changesBefore: number };

/**
 * Where one snapshot read stands, taken when it is requested: how many live copies
 * had arrived by then, its place among the reads that load items, and its place as
 * a read of state.
 */
type SnapshotRead = { arrivalsBefore: number; sequence: number; state: StateRead };

/** How many live state and resource changes the view keeps for reads in flight to put back. */
const KEPT_LIVE_CHANGES = 256;

/**
 * Whether a live change can be put back on top of a read that may already hold it.
 * A resource change carries the whole entry, so it always can.
 */
function isRepeatable(item: StateChangeItem | ResourceChangeItem): boolean {
  return item.type === "resource_change" || isReplayableStateChange(item as StateChangeItem);
}

/** The request a view shows last, as {@link SessionView.followedRequest} reports it. */
export type FollowedRequest = Pick<SessionRequestSummary, "id" | "status" | "startedAtMs" | "completedAtMs" | "failedAtMs">;

/** Options for {@link SessionView.refresh}. */
export type SessionRefreshOptions = {
  /**
   * `false` re-reads the session's state, detail and background work, and no
   * item history: one state read, whatever the history's length. The items on
   * screen stay as they are. Default `true`: the whole view.
   */
  items?: boolean;
};

/** Whether a request with this status has ended (a suspended one has not). */
function hasEnded(status: RequestStatus): boolean {
  return ENDED_REQUEST_STATUSES.has(status);
}

/**
 * Rows the mount's in-progress lookup reads. Above one because under `allow`
 * concurrency the request running when the snapshot was read may not be the newest.
 * Past this many running at once, an older one reads as finished and costs one spare
 * snapshot read.
 */
const IN_PROGRESS_LOOKUP_LIMIT = 10;

/**
 * The id of the user message the view shows for a request while it is sent,
 * until the server's own copy replaces it.
 */
function optimisticIdOf(requestId: string): string {
  return `item_msg_optimistic_${requestId}`;
}

/**
 * The id of the stop record the view shows for a request the person stopped,
 * until the server's own stop record for it arrives.
 */
function abortItemIdOf(requestId: string): string {
  return `item_status_aborted_${requestId}`;
}

/**
 * Ask the server to stop `requestId`, and say whether it refused because the
 * request already finished. A 409 can also mean the request was resumed before
 * the stop reached it, which needs the stop sent again; a second 409 is a
 * finished request. Other failures are best-effort: the server treats the
 * disconnect that follows as "interrupted".
 */
async function serverRefusedStop(
  flow: Pick<FlowHandle, "request">,
  requestId: string
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await flow.request(requestId).abort();
      return false;
    } catch (cause) {
      if (!(cause instanceof ClientHttpError && cause.status === 409)) return false;
    }
  }
  return true;
}

/** Whether `item` is a record that `requestId` was stopped: the server's or the view's own. */
function isStopRecordOf(item: OutputItem, requestId: string): boolean {
  return item.requestId === requestId && isRequestStoppedItem(item);
}

/**
 * The key the view holds an item under: request and item id together, since
 * two requests can keep the same id (a keyed item's id comes from its key).
 */
function itemKey(requestId: string, itemId: string): string {
  return `${requestId}\u0000${itemId}`;
}

function keyOfItem(item: OutputItem): string {
  return itemKey(item.requestId, item.id);
}

/**
 * Whether a copy of an item is finished. The request stream, the live follow and
 * snapshots can deliver one item in any order; once the view holds a finished copy,
 * an unfinished one is older.
 */
function isFinished(item: OutputItem | undefined): boolean {
  return item !== undefined && item.status !== "in_progress";
}

/** How many content parts a message or reasoning item holds. */
function partCount(item: OutputItem): number {
  if (item.type === "message") return (item as MessageItem).content?.length ?? 0;
  if (item.type === "reasoning") return (item as ReasoningItem).summary?.length ?? 0;
  return 0;
}

/** Which items `useSession` keeps in `items`. `false` keeps none; transient items are left out by default. */
export type SessionItemsOptions =
  | boolean
  | {
      includeTransient?: boolean;
      itemTypes?: string[];
    };

/** Background-work list configuration for `useSession`. */
export type SessionChildSessionsOptions = {
  /**
   * Rows each read asks for, newest first. Omitted, the server applies its own page size.
   *
   * The list is all-time history, and anything past one page is not reachable from the
   * hook. The server rejects a value above its cap (`maxChildSessionListLimit`, default
   * 100) with a 400, which surfaces as `childSessionsStale`.
   */
  limit?: number;
};

/** Options for `useSession`. */
export type UseSessionHookOptions = {
  flowKind?: string;
  userId?: string;
  baseUrl?: string;
  items?: SessionItemsOptions;
  childSessions?: SessionChildSessionsOptions;
  /**
   * On mount, re-attach to the stream of the session's in-progress request, if it has
   * one. Default: false.
   */
  autoResume?: boolean;
  /**
   * Also hear requests this view didn't send: another tab, another person, an agent
   * answering in the same session. Each finished item joins `items` about a second later
   * (a few seconds on a host without push), in the order a reload shows. `childSessions`
   * is re-read as runs start and finish. Changes other sessions make to the scopes the
   * view reads (its session's resources, its user's and organization's state and
   * resources) are re-read too.
   *
   * Each announced change costs one short read, so leave it off for a view only one
   * person writes to. A server that refuses the first read leaves the view as it is
   * without `live`, with no error; losing the follow later keeps the rows and raises
   * `childSessionsStale`. Default: false.
   */
  live?: boolean;
  /**
   * Milliseconds without an SSE event or heartbeat before the in-flight request reads as
   * stuck. Keep it at least twice the server's wire heartbeat, or a long pause trips it.
   * Default: 30000.
   */
  stuckThresholdMs?: number;
};

/** A mid-stream resource change, for a hook such as `useResourceCollection` to check against its ref. */
export type ResourceChangeNotice = {
  readonly resourcePath: string;
  readonly changeType: "created" | "updated" | "deleted";
  readonly seq: number;
};

/** Reactive session view returned by `useSession`. */
export type SessionView = {
  readonly flowKind: string;
  readonly sessionId?: string;
  readonly userId: string;
  /** Org the session is bound to, once the session record has loaded. `undefined` for an unbound session. */
  readonly orgId?: string;
  /** True while this session's snapshot is being read, from the first paint when a session id is given. */
  readonly isLoading: boolean;
  readonly isStreaming: boolean;
  /** True when the main execution chain has completed but background work tasks are still running. */
  readonly isFinishing: boolean;
  /**
   * True when the SSE stream has been silent for longer than `stuckThresholdMs` while a
   * request is (or was) in flight. Cleared on the next terminal status, a successful
   * dismiss, or a new `sendAction`.
   */
  readonly isStuck: boolean;
  /** True when the session can accept a new sendAction call (not blocked by an in-flight request). */
  readonly canSendAction: boolean;
  /**
   * The last value passed to `ctx.emit.status()` during the in-flight request. `""` when
   * none was, and after the request ends.
   */
  readonly statusMessage: string;
  readonly error: Error | null;
  readonly detail: SessionDetail | null;
  readonly snapshot: SessionStateSnapshotResponse | null;
  /**
   * Most recent request on this session, whatever its status. `null` until the first list
   * fetch resolves or when the session has none. Re-read on mount and when a stream ends.
   */
  readonly latestRequest: SessionRequestSummary | null;
  /**
   * The request the newest item in `items` belongs to, so a request that adds no items,
   * such as a steered line, doesn't take its place. `null` until `items` holds one, and
   * always with `items: false`. `status` comes from the stream while it runs, and from the
   * request's record after that.
   */
  readonly followedRequest: FollowedRequest | null;
  readonly items: OutputItem[];
  /**
   * Mid-stream resource changes, in arrival order. Reported whatever `items` filters, so
   * a subscriber doesn't need `includeTransient: true`.
   */
  readonly resourceChanges: ReadonlyArray<ResourceChangeNotice>;
  /**
   * Background work running under this session, newest first: one entry per body of work,
   * not per attempt, with finished work still listed. None of it appears in `items`. One
   * page, sized by the server unless `childSessions: { limit }` names one.
   *
   * Re-read on mount, at the start of every action and on `refresh()`; with `live: true`
   * also as runs start and finish, and an unfinished run older than the page stays listed.
   *
   * `status` is absent until the work has run anything. `"active"` means only *not finished*:
   * render it as "working" only with `live: true`, and even then a paused or stopped run
   * reads the same.
   */
  readonly childSessions: ReadonlyArray<ChildSessionSummary>;
  /**
   * True when the last attempt to re-read `childSessions` failed; the rows already read
   * are kept. Cleared by the next successful read. With `live: true`, also true once the
   * follow has named the runs and then lost the session, until the follow reads again. A
   * follow that is refused or whose session is gone never does, and `refresh()` won't clear it.
   */
  readonly childSessionsStale: boolean;
  /** Returns items owned by a container scope (items where `ownedBy === blockInstanceId`). */
  getOwnedItems: (ownedBy: string) => OutputItem[];
  /** Returns items stamped with the given `agentName`. Useful for rendering per-agent panels. */
  getItemsByAgent: (agentName: string) => OutputItem[];
  /** Returns items matching the given visibility predicate. */
  getItemsByVisibility: (predicate: Partial<ItemVisibility>) => OutputItem[];
  /**
   * Send an action on this session. `userMessage` shows the person's line before the
   * server's copy arrives. `attachments` are the message's files, as `upload` returned
   * them, shown after the text.
   */
  sendAction: (
    action: string,
    input: unknown,
    options?: { metadata?: Record<string, unknown>; userMessage?: string; attachments?: FileContent[] }
  ) => Promise<ExecuteActionResponse>;
  /** Abort the currently in-flight request. No-op if nothing is in flight. */
  abortRequest: () => Promise<void>;
  /**
   * Stop a stuck request without a live SSE connection: abort it on the server, close the
   * local stream, show a stop record and re-read the snapshot. Without an id it picks the
   * request whose stream last errored, then the active stream's, then `latestRequest`.
   * Warns and does nothing when there is none.
   */
  dismissRequest: (requestId?: string) => Promise<void>;
  /**
   * Re-dispatch the most recent request under a new id and attach to its stream. No-op
   * unless its status is one the server retries (`interrupted` or `failed`).
   */
  resumeLatestRequest: () => Promise<void>;
  /**
   * Answer a pending stop (approve, reject, submit or skip) and stream the continuation
   * into this session's `items`, under the same request id. Who answered is the signed-in
   * caller, set by the server.
   *
   * The reason is read off the suspension item in `items`: a user's stop
   * (`ctx.suspendForUser`, or a raw `user_approval` / `user_input`) goes through the
   * client's `answer`, a custom reason through `resume`. A stop not in `items` is answered
   * as a user's.
   */
  answerSuspension: (args: {
    suspensionId: string;
    requestId: string;
    action: ResumeAction;
    data?: unknown;
  }) => Promise<void>;
  /**
   * Continue a crash-interrupted request under its own id and stream its items into this
   * session's `items`. Unlike `resumeLatestRequest`, the caller names the request.
   */
  continueRequest: (requestId: string) => Promise<void>;
  /**
   * Follow a request of this session that was sent without the hook: stream its items into
   * `items` from the start, and make it the one `abortRequest` stops. The stream followed
   * now is closed. Followed again after a drop, it resumes after the last event the view
   * had. Sends nothing. Returns `false` and follows nothing for a request the person
   * stopped or dismissed, even while the server still lists it as running.
   */
  followRequest: (requestId: string) => boolean;
  /**
   * Re-read the view: the snapshot with its whole item history, and the background work.
   * `refresh({ items: false })` leaves the items as they are; use it when only state
   * changed. A state read never rewinds state a newer read already set.
   */
  refresh: (options?: SessionRefreshOptions) => Promise<void>;
  /**
   * Subscribe to streaming TTS audio chunks; returns the unsubscribe function. Chunks are
   * live-only: what stays in `items` is the final `OutputAudioContent`.
   */
  subscribeAudioDelta: (handler: (event: ContentAudioDeltaEvent) => void) => () => void;
};

function normalizeFlowKind(flowKind: string): string {
  const trimmed = flowKind.trim();
  if (trimmed.length === 0) {
    throw new Error("useSession requires non-empty flow kind");
  }

  return trimmed;
}

function resolveItemsConfig(
  options: SessionItemsOptions | undefined
): {
  enabled: boolean;
  includeTransient: boolean;
  itemTypes?: string[];
} {
  if (options === false) {
    return {
      enabled: false,
      includeTransient: false
    };
  }

  if (typeof options === "object") {
    return {
      enabled: true,
      includeTransient: options.includeTransient === true,
      itemTypes: options.itemTypes
    };
  }

  return {
    enabled: true,
    includeTransient: false
  };
}

/** The server already strips non-client items, so this handles only transience and types. */
function passesItemFilter(
  item: OutputItem,
  filter: {
    includeTransient: boolean;
    itemTypes?: string[];
  }
): boolean {
  if (!filter.includeTransient && item.transient === true) {
    return false;
  }

  if (filter.itemTypes !== undefined && filter.itemTypes.length > 0) {
    return filter.itemTypes.includes(item.type);
  }

  return true;
}

export function useSession(
  sessionId: string | undefined,
  options?: UseSessionHookOptions
): SessionView {
  const context = useFlowContext();
  const resolvedFlowKind = normalizeFlowKind(options?.flowKind ?? context.flowKind ?? "");
  const userId = options?.userId ?? context.userId ?? "devuser";
  const baseUrl = options?.baseUrl ?? context.baseUrl;
  const autoResume = options?.autoResume === true;
  const live = options?.live === true;
  const stuckThresholdMs = options?.stuckThresholdMs ?? 30_000;

  // Stable primitives, so an inline object literal doesn't rebuild the config every render.
  const itemsOption = options?.items;
  const itemsEnabled = itemsOption !== false;
  const itemsIncludeTransient =
    typeof itemsOption === "object" && itemsOption !== null && !Array.isArray(itemsOption)
      ? (itemsOption as Exclude<SessionItemsOptions, boolean>).includeTransient === true
      : false;
  const itemsTypesKey =
    typeof itemsOption === "object" && itemsOption !== null && !Array.isArray(itemsOption)
      ? (itemsOption as Exclude<SessionItemsOptions, boolean>).itemTypes?.join(",")
      : undefined;

  const itemConfig = useMemo(
    () => resolveItemsConfig(options?.items),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stable primitives, not object ref
    [itemsEnabled, itemsIncludeTransient, itemsTypesKey]
  );

  // A primitive, not the options object: an inline literal would re-fire the mount read on
  // every render.
  const childSessionLimit = options?.childSessions?.limit;

  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [snapshot, setSnapshot] = useState<SessionStateSnapshotResponse | null>(null);
  const [latestRequest, setLatestRequest] = useState<SessionRequestSummary | null>(null);
  // The last latest-request read failed, so the shown request reads its own status.
  const [latestRequestFailed, setLatestRequestFailed] = useState(false);
  // The status the stream of the request the view follows last reported.
  const [streamStatus, setStreamStatus] = useState<{ id: string; status: RequestStatus } | null>(null);
  // The record of a shown request that isn't the newest, from a status read.
  const [readFollowed, setReadFollowed] = useState<FollowedRequest | null>(null);
  // The shown request whose record was last read for `followedRequest`.
  const followedReadRef = useRef<string | null>(null);
  const [items, setItems] = useState<OutputItem[]>([]);
  // Resource-change items are transient, so `items` filters them out by default.
  const [resourceChanges, setResourceChanges] = useState<ResourceChangeNotice[]>([]);
  const resourceChangeSeqRef = useRef(0);
  // `live: true` only. Requests whose changes this view's own stream still delivers, so
  // their notices are skipped: sends whose POST is out, and the request the open stream
  // follows. Once that stream closes its notices are heard again, because a write after
  // the terminal status (`requestFinished`, `actionErrored`) reaches no stream.
  const pendingOwnRef = useRef(new Set<string>());
  const streamRequestIdRef = useRef<string | null>(null);
  // Read from the server, never derived from `items`: a ChildSession is a separate session.
  const [childSessions, setChildSessions] = useState<ChildSessionSummary[]>([]);
  const [childSessionsStale, setChildSessionsStale] = useState(false);
  // `live: true` only. The unfinished runs the live follow last named, kept
  // past the page `childSessions` reads; null until a read has named any.
  const [liveRuns, setLiveRuns] = useState<SessionRun[] | null>(null);
  // `live: true` only. The follow had named the runs, then lost the session: the rows stay
  // and read as stale until a read names the runs again.
  const [liveLapsed, setLiveLapsed] = useState(false);
  // The session whose first snapshot has been applied: the live follow starts
  // only after it, so its first read covers the gap the snapshot left.
  const [snapshotAppliedFor, setSnapshotAppliedFor] = useState<string | undefined>(undefined);
  // Every live copy the view took, by key, with its place in arrival order, until a
  // snapshot whose read began after it arrived settles it.
  const liveItemsRef = useRef(new Map<string, number>());
  const liveArrivalsRef = useRef(0);
  // Server time the applied snapshot's read began. The live follow reads from it, so
  // nothing kept after that read is missed.
  const snapshotAtRef = useRef<number | undefined>(undefined);
  // Snapshot reads overlap. One lands only if no read requested after it has landed: an
  // older read can lack an item a newer one settled, and no stream sends it again.
  const snapshotSequenceRef = useRef(0);
  const snapshotAppliedSequenceRef = useRef(0);
  // The state half of a snapshot is guarded apart from its items, because state-only reads
  // apply it too: a late state read never rewinds state, and a full read that lands after
  // a newer state read still loads its items.
  const stateSequenceRef = useRef(0);
  const stateAppliedSequenceRef = useRef(0);
  // A state-only read merges into a landed full snapshot; before one, the mount read
  // brings state anyway.
  const snapshotLandedRef = useRef(false);
  // Live state and resource changes the request stream merged, numbered in arrival order.
  // A state read that was out when one arrived may lack it, so it is put back on top.
  const liveChangesRef = useRef<Array<{ n: number; item: StateChangeItem | ResourceChangeItem }>>([]);
  const liveChangeCountRef = useRef(0);
  // Number of the newest live change dropped from the kept window: a read requested before
  // it can't be checked against what it missed.
  const liveChangesDroppedThroughRef = useRef(0);
  // A state-only read that landed before the first full snapshot. It is newer than the
  // mount read's state, so the mount read loads it instead.
  const heldStateRef = useRef<{
    state: Pick<SessionStateSnapshotResponse, "clientData" | "resources">;
    detail: SessionDetail;
    changesAt: number;
  } | null>(null);
  // Only the last status read requested lands; a session change retires all in flight.
  const followedReadSequenceRef = useRef(0);
  // Bumped on every session change. A stop or dismissal checks it after awaiting the
  // server, so its reads don't land on the next session.
  const sessionGenerationRef = useRef(0);
  // The error a failed snapshot read left, with that read's place in order. Only a read
  // requested after it clears it.
  const snapshotFailureRef = useRef<{ error: Error; sequence: number } | null>(null);
  // The generation drops a response for a session or client no longer being read. The
  // sequence orders responses that share one: the mount, action-start and `refresh()`
  // reads can be in flight together.
  const childSessionGenerationRef = useRef(0);
  const childSessionSequenceRef = useRef(0);
  const childSessionAppliedSequenceRef = useRef(0);
  const [isLoading, setIsLoading] = useState(sessionId !== undefined);
  const [loadingSessionId, setLoadingSessionId] = useState(sessionId);
  if (sessionId !== loadingSessionId) {
    setLoadingSessionId(sessionId);
    setIsLoading(sessionId !== undefined);
  }
  const [isStreaming, setIsStreaming] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [isStuck, setIsStuck] = useState(false);
  // Tracked even when status items are filtered from `items`.
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [error, setError] = useState<Error | null>(null);

  const streamHandleRef = useRef<RequestStreamHandle | null>(null);
  /** The requestId of the currently in-flight request, used for abort. */
  const activeRequestIdRef = useRef<string | null>(null);
  /**
   * The request whose stream last errored, kept for `dismissRequest` once
   * `activeRequestIdRef` is cleared; `latestRequest` may not have caught up.
   */
  const latestRequestIdAfterDropRef = useRef<string | null>(null);
  /** The last event a request stream delivered, for `followRequest` to resume after. */
  const lastStreamEventRef = useRef<{ requestId: string; sequence: number } | null>(null);
  /**
   * Requests the person stopped whose stop no snapshot has shown yet. The view keeps its
   * own stop record for each until one holds the server's: a read taken before the engine
   * wrote it would erase the stop. Also read when a POST answers after the stop.
   */
  const stoppedRequestsRef = useRef(new Set<string>());
  /** Requests the person stopped or dismissed: `followRequest` does not pick them back up. */
  const letGoRef = useRef(new Set<string>());
  /** Time of the most recent SSE event or heartbeat, for the stuck watchdog. */
  const lastEventAtRef = useRef<number>(Date.now());
  /** Mirrors `isStuck`, so callbacks can read it without taking it as a dependency. */
  const isStuckRef = useRef(false);
  /** Mirrors `latestRequest`, for the same reason. */
  const latestRequestRef = useRef<SessionRequestSummary | null>(null);
  const storeRef = useRef(createRequestStreamStore({ keyOf: keyOfItem }));
  // Items the filter rejected this stream. The store buffers deltas for items it doesn't
  // hold, so a rejected item's deltas are dropped on arrival or they would buffer forever.
  const rejectedItemIdsRef = useRef<Set<string>>(new Set());
  /**
   * `state_change` items received before the first snapshot lands, when there is nothing to
   * merge them into. Drained in `applySnapshot`.
   */
  const pendingStateChangesRef = useRef<StateChangeItem[]>([]);
  /** The same buffer for live `resource_change` items. */
  const pendingResourceChangesRef = useRef<ResourceChangeItem[]>([]);
  const flushHandleRef = useRef<number | null>(null);
  /** Whether resource changes occurred during streaming. */
  const resourceChangedDuringStreamRef = useRef(false);
  /**
   * Listeners added through `subscribeAudioDelta`, called synchronously from the SSE
   * callback so the audio player gets a chunk before React batches state updates.
   */
  const audioDeltaListenersRef = useRef<Set<(event: ContentAudioDeltaEvent) => void>>(
    new Set()
  );


  useEffect(() => {
    isStuckRef.current = isStuck;
  }, [isStuck]);
  useEffect(() => {
    latestRequestRef.current = latestRequest;
  }, [latestRequest]);

  const cancelScheduledFlush = useCallback(() => {
    if (flushHandleRef.current === null) {
      return;
    }

    if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(flushHandleRef.current);
    } else {
      clearTimeout(flushHandleRef.current);
    }

    flushHandleRef.current = null;
  }, []);

  // One client for every call and stream this view makes, memoized so a
  // re-render keeps its streams open.
  const fsd = useClient({ userId, baseUrl });
  const sessionsApi = fsd.sessions;
  const flow = useMemo(() => fsd.flow(resolvedFlowKind), [fsd, resolvedFlowKind]);

  /**
   * Fetch this session's most recent request. Returns the record as well as storing it, so
   * the mount effect can compare it with the snapshot without waiting a render.
   */
  const refreshLatestRequest = useCallback(async (): Promise<SessionRequestSummary | null> => {
    if (sessionId === undefined) {
      setLatestRequest(null);
      return null;
    }
    const generation = sessionGenerationRef.current;
    try {
      const list = await sessionsApi.requests(sessionId, { limit: 1 });
      // The session changed while the read was out: it describes the last one.
      if (generation !== sessionGenerationRef.current) return null;
      const latest = list[0] ?? null;
      setLatestRequest(latest);
      setLatestRequestFailed(false);
      return latest;
    } catch {
      if (generation === sessionGenerationRef.current) setLatestRequestFailed(true);
      // Best effort: consumers keep the previous value.
      return null;
    }
  }, [sessionId, sessionsApi]);

  /**
   * Re-read this session's background work. A failed read keeps the rows on screen and
   * raises `childSessionsStale`; clearing them would claim the work went away.
   */
  const refreshChildSessions = useCallback(async () => {
    if (sessionId === undefined) {
      setChildSessions([]);
      setChildSessionsStale(false);
      return;
    }

    const generation = childSessionGenerationRef.current;
    const sequence = ++childSessionSequenceRef.current;

    try {
      const rows = await sessionsApi.children(
        sessionId,
        // The hook can't see the server's page cap, so it sends no guessed default.
        childSessionLimit === undefined ? undefined : { limit: childSessionLimit }
      );

      if (generation !== childSessionGenerationRef.current) return;
      // A newer read already landed; this one could turn a finished row back into an
      // unfinished one.
      if (sequence <= childSessionAppliedSequenceRef.current) return;

      childSessionAppliedSequenceRef.current = sequence;
      setChildSessions(rows);
      setChildSessionsStale(false);
    } catch {
      if (generation !== childSessionGenerationRef.current) return;
      // A failure is ordered like a success. Otherwise a slow rejection would flag newer rows
      // as stale, and an older read could still land after it.
      if (sequence <= childSessionAppliedSequenceRef.current) return;

      childSessionAppliedSequenceRef.current = sequence;
      setChildSessionsStale(true);
    }
  }, [sessionId, sessionsApi, childSessionLimit]);

  const flushContentDeltas = useCallback(() => {
    flushHandleRef.current = null;
    if (storeRef.current.flushDeltas()) {
      setItems(storeRef.current.getSorted());
    }
  }, []);

  const scheduleContentFlush = useCallback(() => {
    if (flushHandleRef.current !== null) {
      return;
    }

    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      flushHandleRef.current = window.requestAnimationFrame(() => {
        flushContentDeltas();
      });
      return;
    }

    flushHandleRef.current = setTimeout(() => {
      flushContentDeltas();
    }, 0) as unknown as number;
  }, [flushContentDeltas]);

  /**
   * Take one copy of an item from the view's own request stream (`own`) or the live session
   * follow (`session`), and return whether the view changed.
   *
   * - The server's user message for a request replaces the optimistic one.
   * - A finished copy stands against an unfinished one and against a finished copy stamped
   *   earlier. A session copy stamped the same doesn't replace it either: the view's own
   *   can hold a part added since the session's read.
   * - The copy is remembered in arrival order, so a snapshot whose read began before it
   *   arrived doesn't take it away.
   */
  const takeLiveItem = useCallback((item: OutputItem, from: "own" | "session"): boolean => {
    const store = storeRef.current;
    const replacedOptimistic =
      item.type === "message" &&
      (item as MessageItem).role === "user" &&
      store.deleteById(itemKey(item.requestId, optimisticIdOf(item.requestId)));

    const key = keyOfItem(item);
    const held = store.getById(key);
    const repeat = held !== undefined && isFinished(held) && compareItemOrder(item, held) === 0;
    if (!mayReplaceItem(held, item) || (from === "session" && repeat)) return replacedOptimistic;

    if (isFinished(item)) store.discardDeltas(key);
    liveArrivalsRef.current += 1;
    liveItemsRef.current.set(key, liveArrivalsRef.current);
    store.upsert(item);
    return true;
  }, []);

  /** Take a state read's place in order, as it is requested. */
  const beginStateRead = useCallback(
    (): StateRead => ({ sequence: ++stateSequenceRef.current, changesBefore: liveChangeCountRef.current }),
    []
  );

  /** Take a snapshot read's place in order, as it is requested. */
  const beginSnapshotRead = useCallback(
    (): SnapshotRead => ({
      arrivalsBefore: liveArrivalsRef.current,
      sequence: ++snapshotSequenceRef.current,
      state: beginStateRead()
    }),
    [beginStateRead]
  );

  /**
   * State, with the live changes numbered after `after` put back on top. A read doesn't say
   * which of them it holds, so only those after the last non-repeatable one are put back:
   * otherwise one could land over an `increment`, `push`, `atomic` or updater patch the read
   * already holds. The next read brings the rest. `null` when changes in the window were
   * dropped from the kept list; the view then keeps its state until that read.
   */
  const withLiveChanges = useCallback(
    (
      next: SessionStateSnapshotResponse,
      after: number,
      heldThrough = false
    ): Pick<SessionStateSnapshotResponse, "clientData" | "resources"> | null => {
      if (after < liveChangesDroppedThroughRef.current) return null;
      const since = liveChangesRef.current.filter(({ n }) => n > after);
      // `heldThrough`: `next` is known to hold no change after `after`, so all are put back.
      let from = 0;
      if (!heldThrough) {
        since.forEach(({ item }, index) => {
          if (!isRepeatable(item)) from = index + 1;
        });
      }
      let merged: SessionStateSnapshotResponse = next;
      for (const { item } of since.slice(from)) {
        const changed =
          item.type === "state_change"
            ? mergeStateChangeIntoSnapshot(merged, item as StateChangeItem)
            : mergeResourceChangeIntoSnapshot(merged, item as ResourceChangeItem);
        if (changed !== null) merged = changed;
      }
      return { clientData: merged.clientData, resources: merged.resources };
    },
    []
  );

  /**
   * The state half of a read, or `null` when a state read requested later has already
   * landed or the live changes since can't be put back.
   */
  const takeState = useCallback(
    (
      next: SessionStateSnapshotResponse,
      read: StateRead
    ): Pick<SessionStateSnapshotResponse, "clientData" | "resources"> | null => {
      if (read.sequence <= stateAppliedSequenceRef.current) return null;
      stateAppliedSequenceRef.current = read.sequence;
      return withLiveChanges(next, read.changesBefore);
    },
    [withLiveChanges]
  );

  /** Keep a live state or resource change the stream merged, for reads in flight to put back. */
  const keepLiveChange = useCallback((item: StateChangeItem | ResourceChangeItem): void => {
    const kept = liveChangesRef.current;
    kept.push({ n: ++liveChangeCountRef.current, item });
    if (kept.length > KEPT_LIVE_CHANGES) {
      const dropped = kept.splice(0, kept.length - KEPT_LIVE_CHANGES);
      liveChangesDroppedThroughRef.current = dropped[dropped.length - 1]!.n;
    }
  }, []);

  /**
   * Load a snapshot over the view, unless a read requested later has already landed;
   * returns whether it did. It settles only live copies that arrived before its read was
   * requested.
   */
  const applySnapshot = useCallback(
    (nextSnapshot: SessionStateSnapshotResponse, read: SnapshotRead, nextDetail?: SessionDetail): boolean => {
      if (read.sequence <= snapshotAppliedSequenceRef.current) return false;
      snapshotAppliedSequenceRef.current = read.sequence;
      // The view is current again, so an older read's failure no longer describes it.
      const failure = snapshotFailureRef.current;
      if (failure !== null && read.sequence > failure.sequence) {
        snapshotFailureRef.current = null;
        setError((current) => (current === failure.error ? null : current));
      }
      const { arrivalsBefore } = read;
      snapshotAtRef.current = nextSnapshot.at;
      // Replay the state changes that arrived while there was no snapshot to merge them into.
      const pending = pendingStateChangesRef.current;
      pendingStateChangesRef.current = [];
      let merged: SessionStateSnapshotResponse = nextSnapshot;
      for (const sc of pending) {
        const next = mergeStateChangeIntoSnapshot(merged, sc);
        if (next !== null) {
          merged = next;
        }
      }
      // And the buffered resource changes.
      const pendingResources = pendingResourceChangesRef.current;
      pendingResourceChangesRef.current = [];
      for (const resourceChange of pendingResources) {
        const next = mergeResourceChangeIntoSnapshot(merged, resourceChange);
        if (next !== null) {
          merged = next;
        }
      }
      // The state half, unless a newer read of state has landed. The detail was read with the
      // state, so it goes with it.
      const heldState = heldStateRef.current;
      heldStateRef.current = null;
      const superseded = read.state.sequence <= stateAppliedSequenceRef.current;
      const state =
        takeState(merged, read.state) ??
        (heldState !== null ? withLiveChanges({ ...merged, ...heldState.state }, heldState.changesAt, true) : null);
      if (!superseded) {
        if (nextDetail !== undefined) setDetail(nextDetail);
      } else if (heldState !== null) {
        setDetail(heldState.detail);
      }
      snapshotLandedRef.current = true;
      setSnapshot((prev) =>
        state !== null ? { ...merged, ...state } : prev === null ? merged : { ...merged, clientData: prev.clientData, resources: prev.resources }
      );

      if (!itemConfig.enabled) {
        storeRef.current.clear();
        setItems([]);
        return true;
      }

      const filtered = [...(nextSnapshot.items ?? [])]
        .filter((item) =>
          passesItemFilter(item, {
            includeTransient: itemConfig.includeTransient,
            itemTypes: itemConfig.itemTypes
          })
        )
        .sort(compareItemOrder);

      // Put back what the snapshot must not take from the view: a live copy that arrived after
      // the read was requested, and a copy newer than the one the read saw (finished, or a
      // later emission of a keyed item). A live copy that arrived earlier is settled here,
      // because what the live follow reads is already kept. The view's own stream can run a
      // moment ahead of that; its request's closing snapshot settles those.
      const held = storeRef.current.getRaw();
      storeRef.current.loadSnapshot(filtered);
      const live = liveItemsRef.current;
      for (const kept of held) {
        const key = keyOfItem(kept);
        const loaded = storeRef.current.getById(key);
        const arrival = live.get(key);
        if (arrival !== undefined && arrival > arrivalsBefore) {
          if (mayReplaceItem(loaded, kept)) storeRef.current.upsert(kept);
        } else {
          live.delete(key);
          if (loaded !== undefined && !mayReplaceItem(kept, loaded)) storeRef.current.upsert(kept);
        }
      }
      // Put back the view's own stop records until a snapshot holds the server's.
      const stopped = stoppedRequestsRef.current;
      for (const requestId of [...stopped]) {
        if ((nextSnapshot.items ?? []).some((item) => isStopRecordOf(item, requestId))) {
          stopped.delete(requestId);
          continue;
        }
        const shown = held.find((item) => item.requestId === requestId && item.id === abortItemIdOf(requestId));
        if (shown !== undefined) storeRef.current.upsert(shown);
      }
      setItems(storeRef.current.getSorted());
      return true;
    },
    [itemConfig.enabled, itemConfig.includeTransient, itemConfig.itemTypes, takeState, withLiveChanges]
  );

  /** Show the error a snapshot read met, unless a read requested later has already landed. */
  const failSnapshotRead = useCallback((read: SnapshotRead, cause: unknown): void => {
    if (read.sequence <= snapshotAppliedSequenceRef.current) return;
    const error = cause instanceof Error ? cause : new Error(String(cause));
    snapshotFailureRef.current = { error, sequence: read.sequence };
    setError(error);
  }, []);

  const fetchSessionSnapshot = useCallback(async (): Promise<SessionStateSnapshotResponse | null> => {
    if (sessionId === undefined) {
      return null;
    }

    if (!itemConfig.enabled) {
      return sessionsApi.state(sessionId, {
        includeItems: false
      });
    }

    // Starts over when the history moves under it, and fails rather than return part of it.
    return readSessionHistory(sessionsApi, sessionId, { itemTypes: itemConfig.itemTypes });
  }, [sessionId, sessionsApi, itemConfig.enabled, itemConfig.itemTypes]);

  const refreshSnapshot = useCallback(async () => {
    if (sessionId === undefined) {
      return;
    }

    const read = beginSnapshotRead();
    try {
      const [nextDetail, nextSnapshot] = await Promise.all([
        sessionsApi.get(sessionId),
        fetchSessionSnapshot()
      ]);

      if (nextSnapshot !== null) applySnapshot(nextSnapshot, read, nextDetail);
    } catch (cause) {
      failSnapshotRead(read, cause);
    }
  }, [sessionId, sessionsApi, fetchSessionSnapshot, applySnapshot, beginSnapshotRead, failSnapshotRead]);

  /**
   * Read one request's record for `followedRequest`, when the latest-request read doesn't
   * cover it. On failure the stream's status stands.
   */
  const readFollowedStatus = useCallback(
    (requestId: string): void => {
      const sequence = ++followedReadSequenceRef.current;
      flow
        .request(requestId)
        .status()
        .then(
          (record) =>
            sequence === followedReadSequenceRef.current &&
            setReadFollowed({
              id: record.id,
              status: record.status,
              startedAtMs: record.startedAtMs,
              ...(record.completedAtMs !== undefined ? { completedAtMs: record.completedAtMs } : {})
            }),
          () => undefined
        );
    },
    [flow]
  );

  /**
   * Read the record of a request whose stream no longer reports on it: the latest-request
   * read, or the request's own status when a newer request exists.
   */
  const readRecordOf = useCallback(
    (requestId: string): void => {
      // Take the place in order now, not when the latest read answers: a status read requested
      // meanwhile is newer.
      const sequence = followedReadSequenceRef.current;
      void refreshLatestRequest().then((latest) => {
        if (sequence !== followedReadSequenceRef.current) return;
        if (latest?.id !== requestId) readFollowedStatus(requestId);
      });
    },
    [refreshLatestRequest, readFollowedStatus]
  );

  /** Re-read the session's state and detail, without items. Rejects when the read fails, leaving state as it was. */
  const readState = useCallback(async () => {
    if (sessionId === undefined) return;
    const read = beginStateRead();
    // Counted when the state response answers, not when the detail read does too.
    let changesAt = 0;
    const [nextDetail, next] = await Promise.all([
      sessionsApi.get(sessionId),
      sessionsApi.state(sessionId, { includeItems: false }).then((response) => {
        changesAt = liveChangeCountRef.current;
        return response;
      })
    ]);
    const superseded = read.sequence <= stateAppliedSequenceRef.current;
    const state = takeState(next, read);
    if (!superseded && snapshotLandedRef.current) setDetail(nextDetail);
    if (state === null) return;
    if (!snapshotLandedRef.current) {
      // The mount read is still out and holds older state: it loads this.
      heldStateRef.current = { state, detail: nextDetail, changesAt };
      return;
    }
    setSnapshot((prev) => (prev === null ? prev : { ...prev, ...state }));
  }, [sessionId, sessionsApi, beginStateRead, takeState]);

  /** {@link readState}, best effort: a failed read leaves state as it was. */
  const refreshState = useCallback(async () => {
    try {
      await readState();
    } catch {
      // The next read brings state current.
    }
  }, [readState]);

  /**
   * Attach to a request's stream, optionally resuming from a cursor. With `inlineResponse`,
   * events are read from the POST response body instead of a separate GET, which on
   * serverless may reach a different instance.
   */
  const attachToStream = useCallback(
    (requestId: string, startingAfter?: string, inlineResponse?: Response) => {
      if (streamHandleRef.current !== null) {
        streamHandleRef.current.close();
        streamHandleRef.current = null;
      }

      setIsStreaming(true);
      setStreamStatus({ id: requestId, status: "in_progress" });
      // A resumed stream skips a status already sent, so keep what the view had. From the
      // start, only this stream's events may set where a resume picks up.
      if (startingAfter === undefined) {
        setIsFinishing(false);
        lastStreamEventRef.current = null;
      }
      setIsStuck(false);
      latestRequestIdAfterDropRef.current = null;
      rejectedItemIdsRef.current.clear();
      // Baseline the watchdog so it doesn't fire on a slow first response.
      lastEventAtRef.current = Date.now();
      setStatusMessage("");

      const filter = {
        includeTransient: itemConfig.includeTransient,
        itemTypes: itemConfig.itemTypes
      };

      const sseCallbacks: RequestSSECallbacks = {
        onEvent: (event) => {
          lastEventAtRef.current = Date.now();
          lastStreamEventRef.current = { requestId, sequence: event.sequence_number };
        },
        onHeartbeat: () => {
          lastEventAtRef.current = Date.now();
        },
        onItemAdded: (event) => {
          if (event.item.type === "status") {
            const statusItem = event.item as OutputItem & {
              blocked?: boolean;
              message?: string;
            };
            if (statusItem.blocked === false) {
              setIsFinishing(true);
            }
            // The item carries the whole status slot, so always track the latest.
            if (typeof statusItem.message === "string") {
              setStatusMessage(statusItem.message);
            }
          }

          // A live resource change carries an inline `delta`, merged into the snapshot with no
          // refetch. Without one the change is a notice: resources have their own content
          // endpoints, and the snapshot is re-read once when the request ends.
          if (event.item.type === "resource_change") {
            const rc = event.item as ResourceChangeItem;
            if (isReducibleResourceChange(rc)) {
              // A create or delete also changes `count` and list pages, which the merge doesn't
              // cover; the read at the request's end reconciles them.
              if (rc.changeType === "created" || rc.changeType === "deleted") {
                resourceChangedDuringStreamRef.current = true;
              }
              keepLiveChange(rc);
              setSnapshot((prev) => {
                if (prev === null) {
                  pendingResourceChangesRef.current.push(rc);
                  return prev;
                }
                return mergeResourceChangeIntoSnapshot(prev, rc);
              });
            } else {
              resourceChangedDuringStreamRef.current = true;
              resourceChangeSeqRef.current++;
              const notice: ResourceChangeNotice = {
                resourcePath: rc.resourcePath,
                changeType: rc.changeType,
                seq: resourceChangeSeqRef.current
              };
              setResourceChanges((prev) => [...prev, notice]);
            }
          }

          // Merge state changes into the snapshot so `useClientData` reflects them mid-stream.
          // The stream can open before the first snapshot lands; buffer until it does.
          if (isReducibleStateChange(event.item)) {
            const sc = event.item as StateChangeItem;
            keepLiveChange(sc);
            setSnapshot((prev) => {
              if (prev === null) {
                pendingStateChangesRef.current.push(sc);
                return prev;
              }
              return mergeStateChangeIntoSnapshot(prev, sc);
            });
          }

          if (!passesItemFilter(event.item, filter)) {
            // It never enters the store: drop its deltas, buffered and future.
            rejectedItemIdsRef.current.add(event.item.id);
            storeRef.current.discardDeltas(keyOfItem(event.item));
            return;
          }

          if (takeLiveItem(event.item, "own")) setItems(storeRef.current.getSorted());
        },
        onItemDone: (event) => {
          if (!passesItemFilter(event.item, filter)) {
            rejectedItemIdsRef.current.add(event.item.id);
            storeRef.current.discardDeltas(keyOfItem(event.item));
            return;
          }

          if (takeLiveItem(event.item, "own")) setItems(storeRef.current.getSorted());
        },
        onItemUpdated: (event) => {
          // Every patch comes before its item finishes, so it is older than a finished copy
          // (a resumed stream replays from the start).
          const key = itemKey(event.requestId, event.itemId);
          const held = storeRef.current.getById(key);
          if (held === undefined || isFinished(held)) return;
          if (!storeRef.current.applyItemPatch(key, event.patch)) return;
          // The patched copy is live, like any copy `takeLiveItem` takes.
          liveArrivalsRef.current += 1;
          liveItemsRef.current.set(key, liveArrivalsRef.current);
          setItems(storeRef.current.getSorted());
        },
        onContentAdded: (event) => {
          const key = itemKey(event.requestId, event.itemId);
          // On a finished copy, a part it already has is older. One added after the item
          // finished (synthesized audio, say) is new.
          const held = storeRef.current.getById(key);
          if (held !== undefined && isFinished(held) && event.contentIndex < partCount(held)) return;
          if (storeRef.current.applyContentAdded(key, event.contentIndex, event.content)) {
            setItems(storeRef.current.getSorted());
          }
        },
        onContentDelta: (event) => {
          if (rejectedItemIdsRef.current.has(event.itemId)) return;
          const key = itemKey(event.requestId, event.itemId);
          // Every text delta comes before its item finishes.
          if (isFinished(storeRef.current.getById(key))) return;
          storeRef.current.accumulateDelta(key, event.contentIndex, event.delta);

          scheduleContentFlush();
        },
        onContentDone: (event) => {
          // Settle the slot to its final content, dropping any queued delta for it.
          const key = itemKey(event.requestId, event.itemId);
          if (storeRef.current.applyContentDone(key, event.contentIndex, event.content)) {
            setItems(storeRef.current.getSorted());
          }
        },
        onContentAudioDelta: (event) => {
          // One failing listener must not block delivery to the rest.
          for (const listener of audioDeltaListenersRef.current) {
            try {
              listener(event);
            } catch {
              // The listener's owner reports it.
            }
          }
        },
        onSessionMetadataChanged: (event: SessionMetadataChangedEvent) => {
          setDetail((prev) => {
            if (prev === null) {
              return prev;
            }

            return {
              ...prev,
              ...(event.title !== undefined ? { title: event.title } : {}),
              ...(event.description !== undefined ? { description: event.description } : {}),
              ...(event.tags !== undefined ? { tags: event.tags } : {}),
              ...(event.metadata !== undefined
                ? { metadata: { ...prev.metadata, ...event.metadata } }
                : {})
            };
          });
        },
        onRequestStatus: (event) => {
          // A suspension closes the stream with the request not ended, so its record, not the
          // stream's status, says where it goes next.
          setStreamStatus(event.status === "suspended" ? (current) => (current?.id === requestId ? null : current) : { id: requestId, status: event.status });
          if (hasEnded(event.status) || event.status === "suspended") {
            flushContentDeltas();
            setIsStreaming(false);
            setIsFinishing(false);
            setIsStuck(false);
            latestRequestIdAfterDropRef.current = null;
            setStatusMessage("");
            activeRequestIdRef.current = null;
            streamHandleRef.current?.close();
            streamHandleRef.current = null;

            // A completed request reads the whole snapshot: the view's own stream can run a moment
            // ahead of what is kept, and this read settles those items. Any other end re-reads
            // state only, since what the request wrote as it ended may follow the stream's last event.
            resourceChangedDuringStreamRef.current = false;
            if (event.status === "completed") {
              void refreshSnapshot();
            } else {
              void refreshState();
            }

            readRecordOf(requestId);
          }
        },
        onClose: () => {
          // The inline stream ended with no terminal event: the server cut off a slow reader, or
          // the connection ended early. The request runs on, so follow it on its own stream from
          // the last event applied. A stream the view closed never gets here.
          if (streamHandleRef.current !== handle || !followingInline) return;
          followingInline = false;
          const last = lastStreamEventRef.current;
          handle = follow(last?.requestId === requestId ? last.sequence : startAfter);
          streamHandleRef.current = handle;
        },
        onError: () => {
          // Capture the id before clearing it: the watchdog and `dismissRequest` still need it.
          if (activeRequestIdRef.current !== null) {
            latestRequestIdAfterDropRef.current = activeRequestIdRef.current;
            activeRequestIdRef.current = null;
          }
          flushContentDeltas();
          setIsStreaming(false);
          setStatusMessage("");
          streamHandleRef.current?.close();
          streamHandleRef.current = null;
          // A dropped stream no longer reports on the request; its record does.
          setStreamStatus((current) => (current?.id === requestId ? null : current));
          readRecordOf(requestId);
        }
      };

      const startAfter = startingAfter !== undefined ? Number(startingAfter) : undefined;
      const follow = (after: number | undefined): RequestStreamHandle =>
        flow.request(requestId).stream({ startingAfter: after, ...sseCallbacks });
      let followingInline = inlineResponse !== undefined;
      let handle: RequestStreamHandle = inlineResponse !== undefined
        ? createSSEClientFromResponse({ response: inlineResponse, ...sseCallbacks })
        : follow(startAfter);

      streamHandleRef.current = handle;
      streamRequestIdRef.current = requestId;
      pendingOwnRef.current.delete(requestId);
    },
    [
      itemConfig.includeTransient,
      itemConfig.itemTypes,
      flow,
      refreshSnapshot,
      refreshState,
      readRecordOf,
      keepLiveChange,
      scheduleContentFlush,
      flushContentDeltas,
      takeLiveItem
    ]
  );

  // Retire every background-work read in flight when the session or client changes.
  // Declared before the read below, so the generation advances before its first read.
  useEffect(() => {
    childSessionGenerationRef.current += 1;
    childSessionAppliedSequenceRef.current = 0;
    setChildSessions([]);
    setChildSessionsStale(false);
  }, [sessionId, sessionsApi]);

  // The mount read covers arriving at a conversation that already has background work.
  useEffect(() => {
    void refreshChildSessions();
  }, [refreshChildSessions]);

  useEffect(() => {
    // Reads in flight were for another session or item filter; none may land now.
    snapshotAppliedSequenceRef.current = snapshotSequenceRef.current;
    stateAppliedSequenceRef.current = stateSequenceRef.current;
    snapshotLandedRef.current = false;
    liveChangesRef.current = [];
    liveChangesDroppedThroughRef.current = liveChangeCountRef.current;
    heldStateRef.current = null;
    followedReadRef.current = null;
    followedReadSequenceRef.current += 1;
    sessionGenerationRef.current += 1;
    setStreamStatus(null);
    setReadFollowed(null);
    setLatestRequestFailed(false);

    if (sessionId === undefined) {
      resourceChangedDuringStreamRef.current = false;
      resourceChangeSeqRef.current = 0;
      storeRef.current.clear();
      liveItemsRef.current.clear();
      pendingStateChangesRef.current = [];
      pendingResourceChangesRef.current = [];
      cancelScheduledFlush();
      setDetail(null);
      setSnapshot(null);
      setLatestRequest(null);
      setItems([]);
      setResourceChanges([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setError(null);
    setSnapshotAppliedFor(undefined);

    void (async () => {
      // The snapshot read in flight, so a failure while it is out is recorded as its own.
      let reading: SnapshotRead | undefined;
      try {
        // Read the status before the snapshot, not beside it: only then does a terminal status
        // prove the snapshot is current, and the catch-up below depends on that.
        const latestBeforeSnapshot = autoResume ? await refreshLatestRequest() : null;

        if (cancelled) {
          return;
        }

        const read = beginSnapshotRead();
        reading = read;
        const [nextDetail, nextSnapshot] = await Promise.all([
          sessionsApi.get(sessionId),
          fetchSessionSnapshot(),
          autoResume
            ? Promise.resolve(latestBeforeSnapshot)
            : refreshLatestRequest()
        ]);
        reading = undefined;

        if (cancelled) {
          return;
        }

        if (nextSnapshot !== null) {
          // Not landing means a read requested later has landed.
          applySnapshot(nextSnapshot, read, nextDetail);
          setSnapshotAppliedFor(sessionId);
        }

        if (
          autoResume &&
          itemConfig.enabled &&
          nextDetail?.latestRequestId !== undefined &&
          streamHandleRef.current === null
        ) {
          // More than one row, because it also answers whether the request that ran before the
          // snapshot still runs; under `allow` concurrency that can be an older one.
          const requests = await sessionsApi.requests(sessionId, {
            status: "in_progress",
            limit: IN_PROGRESS_LOOKUP_LIMIT
          });

          if (cancelled) return;

          const activeRequest = requests.find(
            (r) => r.id === nextDetail.latestRequestId
          );

          // Catch up only when the request running before the snapshot has since finished: the
          // snapshot may predate its final items, and a stream attached to a newer request never
          // replays them. Its absence from the in-progress list is the evidence.
          const olderStillRunning = requests.some(
            (r) => r.id === latestBeforeSnapshot?.id
          );

          if (latestBeforeSnapshot?.status === "in_progress" && !olderStillRunning) {
            // Before the attach below: a snapshot loaded after a stream opened would drop what
            // that stream had delivered.
            const catchUpRead = beginSnapshotRead();
            reading = catchUpRead;
            const catchUpSnapshot = await fetchSessionSnapshot();
            reading = undefined;

            if (cancelled) return;

            if (catchUpSnapshot !== null) {
              applySnapshot(catchUpSnapshot, catchUpRead);
            }

            // `latestRequest` still holds the in-progress record read before the snapshot, and
            // with no stream to attach to nothing else corrects it.
            await refreshLatestRequest();

            if (cancelled) return;
          }

          if (activeRequest !== undefined) {
            activeRequestIdRef.current = activeRequest.id;
            attachToStream(activeRequest.id);
          }
        }
      } catch (cause) {
        if (!cancelled) {
          if (reading !== undefined) failSnapshotRead(reading, cause);
          else setError(cause instanceof Error ? cause : new Error(String(cause)));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sessionId, sessionsApi, fetchSessionSnapshot, applySnapshot, beginSnapshotRead, failSnapshotRead, autoResume, itemConfig.enabled, attachToStream, refreshLatestRequest]);

  // On a session change, close the old stream and reset request-scoped state and refs, so
  // the next session isn't blocked or falsely stuck.
  useEffect(() => {
    return () => {
      if (streamHandleRef.current !== null) {
        streamHandleRef.current.close();
        streamHandleRef.current = null;
      }

      setIsStreaming(false);
      setIsFinishing(false);
      setIsStuck(false);
      activeRequestIdRef.current = null;
      latestRequestIdAfterDropRef.current = null;
      stoppedRequestsRef.current.clear();
      letGoRef.current.clear();
      lastEventAtRef.current = Date.now();
      cancelScheduledFlush();
    };
  }, [sessionId, cancelScheduledFlush]);

  // `live: true`: follow the whole session. Read through a ref so a new identity doesn't
  // restart the follow.
  const refreshChildSessionsRef = useRef(refreshChildSessions);
  refreshChildSessionsRef.current = refreshChildSessions;
  // A snapshot from another session under the same id (deleted and created again) restarts
  // the follow on that one.
  const followedSessionCreatedAt = snapshot?.sessionCreatedAt;

  useEffect(() => {
    if (!live || sessionId === undefined || snapshotAppliedFor !== sessionId) return;

    const filter = {
      includeTransient: itemConfig.includeTransient,
      itemTypes: itemConfig.itemTypes
    };
    // Held unfinished: this view's own stream dropped or is behind, so the finished copy
    // replaces it.
    const acceptItem = (item: OutputItem): void => {
      if (!itemConfig.enabled || !passesItemFilter(item, filter)) return;
      if (takeLiveItem(item, "session")) setItems(storeRef.current.getSorted());
    };

    // Until a read has named the runs, a refused follow leaves the view as it would be
    // without `live`.
    const follow = followSession({
      sessionId,
      client: fsd,
      after: { at: snapshotAtRef.current, sessionCreatedAt: followedSessionCreatedAt },
      itemTypes: itemConfig.itemTypes,
      onItem: acceptItem,
      onRuns: (runs) => {
        setLiveRuns([...runs]);
        setLiveLapsed(false);
        void refreshChildSessionsRef.current();
      },
      // A read landed again: the rows are current, though runs are named only when they change.
      onConnection: (state) => {
        if (state === "live" || state === "reconnecting") setLiveLapsed(false);
      },
      // Nothing may say when the runs finish now, so no row may read as working.
      onLapsed: () => setLiveLapsed(true)
    });

    return () => {
      follow.close();
      setLiveRuns(null);
      setLiveLapsed(false);
    };
  }, [
    live,
    sessionId,
    snapshotAppliedFor,
    followedSessionCreatedAt,
    fsd,
    takeLiveItem,
    itemConfig.enabled,
    itemConfig.includeTransient,
    itemConfig.itemTypes
  ]);

  // The page, plus any unfinished run the follow named that the page lacks.
  const visibleChildSessions = useMemo((): ChildSessionSummary[] => {
    if (liveRuns === null) return childSessions;
    const listed = new Set(childSessions.map((row) => row.id));
    const missing = liveRuns
      .filter((run) => !listed.has(run.id))
      .map((run): ChildSessionSummary => ({ ...run, status: "active" }));
    return missing.length === 0 ? childSessions : [...childSessions, ...missing];
  }, [childSessions, liveRuns]);

  // `live: true`: one subscription to the session's, user's and org's topics, for changes
  // other sessions make to the scopes this view reads. It acts on `state` and `resource`
  // only; items and runs are the live follow's.
  const readStateRef = useRef(readState);
  readStateRef.current = readState;
  const snapshotNowRef = useRef(snapshot);
  snapshotNowRef.current = snapshot;

  useEffect(() => {
    if (!live || sessionId === undefined || snapshotAppliedFor !== sessionId) return;

    /** Hand resource changes to the resource hooks, as the view's own stream does. */
    const announce = (paths: readonly string[]): void => {
      if (paths.length === 0) return;
      const notices = paths.map((resourcePath): ResourceChangeNotice => {
        resourceChangeSeqRef.current++;
        return { resourcePath, changeType: "updated", seq: resourceChangeSeqRef.current };
      });
      setResourceChanges((prev) => [...prev, ...notices]);
    };

    /** Every resource the snapshot holds, for a read of everything. */
    const everyResource = (): string[] => {
      const resources = snapshotNowRef.current?.resources;
      if (resources === undefined) return [];
      return (["session", "user", "org"] as const).flatMap((scope) => Object.keys(resources[scope] ?? {}));
    };

    /**
     * Whether a resource change may move the scope's state read: the snapshot holds a
     * resource it may belong to. The view doesn't know its resources' storage paths
     * (`roster` stores under `workforce/workers/…`), so any held resource counts.
     */
    const stateCarries = (scope: "session" | "user" | "org", path: string): boolean => {
      const held = snapshotNowRef.current?.resources?.[scope] ?? {};
      return Object.keys(held).some((ref) => mayHold(path, storageRootsOf(undefined, ref)));
    };

    /** Whether this view's own stream will still deliver the change `requestId` made. */
    const carriedByOwnStream = (requestId: string): boolean =>
      pendingOwnRef.current.has(requestId) ||
      (streamHandleRef.current !== null && streamRequestIdRef.current === requestId);

    /** A state or resource change this view's own stream won't carry. */
    const fromElsewhere = (notice: WireNotice): boolean =>
      (notice.kind === "state" || notice.kind === "resource") &&
      !(notice.origin !== undefined && carriedByOwnStream(notice.origin.requestId));

    /**
     * Hand each change to the resource hooks as it arrives, before the live read merges it.
     * A connect, reconnect, tick or `resync` hands them every resource the view holds.
     */
    const handOn = (notice: WireNotice | null): void => {
      if (notice === null || notice.kind === "resync") return announce(everyResource());
      if (notice.kind !== "resource" || !fromElsewhere(notice)) return;
      const path = notice.topic.resource;
      announce(path === undefined ? everyResource() : [path]);
    };

    const stateReads = liveRead(
      (topics, options) =>
        fsd.subscribe(topics, {
          ...options,
          onChange: (notice) => {
            handOn(notice);
            options.onChange(notice);
          }
        }),
      [topic.session(sessionId), topic.user(), topic.org()],
      {
        read: () => readStateRef.current(),
        readNow: false,
        hear: (notice) => {
          if (!fromElsewhere(notice)) return false;
          const path = notice.topic.resource;
          return notice.kind === "state" || path === undefined || stateCarries(notice.topic.scope, path);
        }
      }
    );

    return () => stateReads.close();
  }, [live, sessionId, snapshotAppliedFor, fsd]);

  // Stuck watchdog: sets `isStuck` when no event or heartbeat arrives within
  // `stuckThresholdMs` while a request is, or just was, in flight.
  useEffect(() => {
    if (!Number.isFinite(stuckThresholdMs) || stuckThresholdMs <= 0) {
      return;
    }
    const tickMs = Math.max(1000, Math.floor(stuckThresholdMs / 4));
    const timer = setInterval(() => {
      const inFlight =
        activeRequestIdRef.current !== null ||
        latestRequestIdAfterDropRef.current !== null;
      if (!inFlight) return;
      const gap = Date.now() - lastEventAtRef.current;
      if (gap > stuckThresholdMs) {
        setIsStuck(true);
      }
    }, tickMs);
    return () => {
      clearInterval(timer);
    };
  }, [stuckThresholdMs]);

  /** Show a stop record for `requestId` in the items. The id derives from the request, so a repeat overwrites. */
  const injectSyntheticAbortItem = useCallback(
    (requestId: string) => {
      if (!itemConfig.enabled) return;
      const abortItem: OutputItem = {
        id: abortItemIdOf(requestId),
        type: "status",
        status: "completed",
        requestId,
        itemIndex: storeRef.current.size(),
        provenance: { blockName: "runtime", blockInstanceId: "runtime", phase: "main" },
        ts: Date.now(),
        message: "Request was stopped.",
        detail: { code: REQUEST_STOPPED_CODE }
      } as OutputItem;

      storeRef.current.upsert(abortItem);
      setItems(storeRef.current.getSorted());
    },
    [itemConfig.enabled]
  );

  const dismissRequest = useCallback(
    async (requestId?: string) => {
      const targetId =
        requestId ??
        latestRequestIdAfterDropRef.current ??
        activeRequestIdRef.current ??
        latestRequestRef.current?.id ??
        null;

      if (targetId === null) {
        console.warn(
          "[flow-state] dismissRequest: no in-flight or recent request to dismiss"
        );
        return;
      }
      letGoRef.current.add(targetId);

      const generation = sessionGenerationRef.current;
      try {
        await flow.request(targetId).abort();
      } catch {
        // A network failure or a 409 for a finished request: the cleanup below still runs.
      }
      // The session changed while the stop was out: the view belongs to the next one now.
      if (generation !== sessionGenerationRef.current) return;

      streamHandleRef.current?.close();
      streamHandleRef.current = null;
      activeRequestIdRef.current = null;
      latestRequestIdAfterDropRef.current = null;

      flushContentDeltas();
      setIsStreaming(false);
      setIsFinishing(false);
      setIsStuck(false);

      injectSyntheticAbortItem(targetId);
      // The stream closed without an end; the record says how it ended.
      setStreamStatus((current) => (current?.id === targetId ? null : current));

      void refreshSnapshot();
      readRecordOf(targetId);
    },
    [
      flow,
      flushContentDeltas,
      injectSyntheticAbortItem,
      refreshSnapshot,
      readRecordOf
    ]
  );

  const sendAction = useCallback(
    async (
      action: string,
      input: unknown,
      actionOptions?: { metadata?: Record<string, unknown>; userMessage?: string; attachments?: FileContent[] }
    ): Promise<ExecuteActionResponse> => {
      if (sessionId === undefined) {
        throw new Error("useSession.sendAction requires a sessionId");
      }

      // Read at the start of every action, not only when background work is already known, or
      // a just-launched job would never be discovered.
      void refreshChildSessions();

      // Dismiss a stuck request first; its stop record keeps the attempt visible. Read through
      // refs so this callback's identity stays stable.
      if (
        isStuckRef.current &&
        (latestRequestIdAfterDropRef.current !== null ||
          activeRequestIdRef.current !== null ||
          latestRequestRef.current !== null)
      ) {
        await dismissRequest();
      }

      if (streamHandleRef.current !== null) {
        streamHandleRef.current.close();
        streamHandleRef.current = null;
      }

      setError(null);
      setIsFinishing(false);
      setIsStuck(false);
      latestRequestIdAfterDropRef.current = null;

      const requestId = `req_${Date.now()}_${Math.random().toString(16).slice(2)}`;
      activeRequestIdRef.current = requestId;
      // Added before the POST, so a notice the run publishes before its stream opens is skipped
      // too. Without items the view follows no stream, so nothing else carries the change.
      if (itemConfig.enabled) pendingOwnRef.current.add(requestId);

      // Show the person's message now; the server's copy replaces it (`takeLiveItem`).
      if (actionOptions?.userMessage !== undefined && itemConfig.enabled) {
        const optimisticItem: OutputItem = {
          id: optimisticIdOf(requestId),
          type: "message",
          role: "user",
          status: "completed",
          transient: false,
          requestId,
          itemIndex: -1,
          provenance: { blockName: "runtime", blockInstanceId: "runtime", phase: "main" },
          ts: Date.now(),
          content: [{ type: "output_text", text: actionOptions.userMessage }, ...(actionOptions.attachments ?? [])]
        } as OutputItem;

        storeRef.current.upsert(optimisticItem);
        setItems(storeRef.current.getSorted());
      }

      try {
        // On serverless the inline SSE response keeps execution and delivery on one instance.
        // Servers without inline streaming answer 202 JSON, and the view opens a GET stream.
        const postResponse = await flow.send(action, input, {
          sessionId,
          requestId,
          metadata: actionOptions?.metadata,
          attachments: actionOptions?.attachments,
          stream: true
        });

        const accepted: ExecuteActionResponse = {
          status: "in_progress",
          request: {
            id: requestId,
            flowKind: resolvedFlowKind,
            actionName: action,
            status: "in_progress"
          }
        };

        // Stopped while the POST was out. That stop may have arrived before the server had the
        // request, so send it again and don't pick the turn back up.
        if (stoppedRequestsRef.current.has(requestId)) {
          postResponse.body?.cancel().catch(() => {});
          if (await serverRefusedStop(flow, requestId)) {
            // The turn finished first: drop the view's stop record and read the finished turn.
            stoppedRequestsRef.current.delete(requestId);
            storeRef.current.deleteById(abortItemIdOf(requestId));
            await refreshSnapshot();
          }
          return accepted;
        }

        const contentType = postResponse.headers.get("content-type") ?? "";

        if (contentType.includes("text/event-stream")) {
          if (itemConfig.enabled) {
            attachToStream(requestId, undefined, postResponse);
          } else {
            // Release the unconsumed SSE body.
            postResponse.body?.cancel().catch(() => {});
          }
          return accepted;
        }

        const response = (await postResponse.json()) as ExecuteActionResponse;

        if (itemConfig.enabled) {
          attachToStream(response.request.id);
        }

        if (!itemConfig.enabled && response.status === "completed") {
          await refreshSnapshot();
        }

        return response;
      } catch (cause) {
        const normalized = cause instanceof Error ? cause : new Error(String(cause));
        setError(normalized);
        setIsStreaming(false);
        throw normalized;
      } finally {
        pendingOwnRef.current.delete(requestId);
      }
    },
    [
      sessionId,
      resolvedFlowKind,
      flow,
      itemConfig.enabled,
      attachToStream,
      refreshSnapshot,
      refreshChildSessions,
      dismissRequest
    ]
  );

  const getOwnedItems = useCallback((ownedBy: string): OutputItem[] => {
    return storeRef.current.getOwnedBy(ownedBy);
  }, []);

  const getItemsByAgent = useCallback(
    (agentName: string): OutputItem[] =>
      items.filter((item) => item.agentName === agentName),
    [items]
  );

  const getItemsByVisibility = useCallback(
    (predicate: Partial<ItemVisibility>): OutputItem[] =>
      items.filter((item) => {
        const resolved = resolveItemVisibility(item);
        if (predicate.client !== undefined && resolved.client !== predicate.client) return false;
        if (predicate.history !== undefined && resolved.history !== predicate.history) return false;
        return true;
      }),
    [items]
  );

  const abortRequest = useCallback(async () => {
    const requestId = activeRequestIdRef.current;
    if (requestId === null) return;
    stoppedRequestsRef.current.add(requestId);
    letGoRef.current.add(requestId);

    // The stored abort flag lets the server tell a stop from a dropped connection. A refused
    // stop means the request finished first, so the view stops claiming a stop.
    const generation = sessionGenerationRef.current;
    const refused = await serverRefusedStop(flow, requestId);
    if (refused) stoppedRequestsRef.current.delete(requestId);
    if (generation !== sessionGenerationRef.current) return;

    // The view may have moved to another request while the stop was out; that one keeps its
    // stream.
    const following = activeRequestIdRef.current;
    if (following === null || following === requestId) {
      streamHandleRef.current?.close();
      streamHandleRef.current = null;
      activeRequestIdRef.current = null;
      latestRequestIdAfterDropRef.current = null;

      flushContentDeltas();
      setIsStreaming(false);
      setIsFinishing(false);
      setIsStuck(false);
    }

    if (!refused) {
      injectSyntheticAbortItem(requestId);
      // The stream closed, so it reports no end: the stop is the end.
      setStreamStatus((current) => (current?.id === requestId ? { id: requestId, status: "aborted" } : current));
    } else {
      // The request ended first; its record, not the closed stream, says how.
      setStreamStatus((current) => (current?.id === requestId ? null : current));
      readRecordOf(requestId);
    }
    // What the request wrote to state as it stopped never reaches the view by the stream.
    void refreshState();
  }, [flow, flushContentDeltas, injectSyntheticAbortItem, refreshState, readRecordOf]);

  const followRequest = useCallback(
    (requestId: string) => {
      // Resume only the stream that dropped; anything since clears the drop.
      if (letGoRef.current.has(requestId)) return false;
      const last = lastStreamEventRef.current;
      const resume = latestRequestIdAfterDropRef.current === requestId && last?.requestId === requestId;
      activeRequestIdRef.current = requestId;
      attachToStream(requestId, resume ? String(last.sequence) : undefined);
      return true;
    },
    [attachToStream]
  );

  const refresh = useCallback(
    async (refreshOptions?: SessionRefreshOptions) => {
      const readState = refreshOptions?.items === false ? refreshState : refreshSnapshot;
      await Promise.all([readState(), refreshChildSessions()]);
    },
    [refreshSnapshot, refreshState, refreshChildSessions]
  );

  // The request the view shows last: the one its newest item belongs to.
  const shownRequestId = items.at(-1)?.requestId ?? null;

  // A shown request the view hasn't followed and the latest-request read doesn't name:
  // read its record once. One the view follows is read when its stream ends.
  const shownStreamStatus = streamStatus?.id === shownRequestId ? streamStatus.status : null;
  const unfollowedShownId =
    shownRequestId !== null &&
    (latestRequest !== null ? latestRequest.id !== shownRequestId : latestRequestFailed) &&
    shownStreamStatus === null
      ? shownRequestId
      : null;
  useEffect(() => {
    if (unfollowedShownId === null || followedReadRef.current === unfollowedShownId) return;
    followedReadRef.current = unfollowedShownId;
    readFollowedStatus(unfollowedShownId);
  }, [unfollowedShownId, readFollowedStatus]);

  // In live mode, a shown request no stream follows is re-read until its record says it
  // ended: the session follow carries its items but not its end.
  const [runningRereads, setRunningRereads] = useState<{ id: string | null; count: number }>({ id: null, count: 0 });
  const shownIsLatest = shownRequestId !== null && latestRequest?.id === shownRequestId;
  const shownRecordStatus = shownIsLatest
    ? latestRequest.status
    : readFollowed !== null && readFollowed.id === shownRequestId
      ? readFollowed.status
      : null;
  // No record yet (its first read failed, say) counts as not yet ended.
  const runningReadId =
    live &&
    shownStreamStatus === null &&
    (shownIsLatest || unfollowedShownId !== null) &&
    (shownRecordStatus === null || !hasEnded(shownRecordStatus))
      ? shownRequestId
      : null;
  const runningRereadCount = runningRereads.id === runningReadId ? runningRereads.count : 0;
  useEffect(() => {
    if (runningReadId === null) return;
    // 1 s, doubling, at most 30 s: the client's reconnect backoff.
    const wait = backoffDelay(runningRereadCount);
    const timer = setTimeout(() => {
      setRunningRereads({ id: runningReadId, count: runningRereadCount + 1 });
      if (shownIsLatest) void refreshLatestRequest();
      else readFollowedStatus(runningReadId);
    }, wait);
    return () => clearTimeout(timer);
  }, [runningReadId, runningRereadCount, shownIsLatest, refreshLatestRequest, readFollowedStatus]);

  const followedRequest = useMemo((): FollowedRequest | null => {
    if (shownRequestId === null) return null;
    const record: FollowedRequest | null =
      latestRequest?.id === shownRequestId
        ? {
            id: latestRequest.id,
            status: latestRequest.status,
            ...(latestRequest.startedAtMs !== undefined ? { startedAtMs: latestRequest.startedAtMs } : {}),
            ...(latestRequest.completedAtMs !== undefined ? { completedAtMs: latestRequest.completedAtMs } : {}),
            ...(latestRequest.failedAtMs !== undefined ? { failedAtMs: latestRequest.failedAtMs } : {})
          }
        : readFollowed?.id === shownRequestId
          ? readFollowed
          : null;
    // A running stream is newer than any record; an ended one is settled by
    // the record once it says so too.
    if (shownStreamStatus === null) return record;
    if (!hasEnded(shownStreamStatus) || record === null || !hasEnded(record.status)) {
      return { ...record, id: shownRequestId, status: shownStreamStatus };
    }
    return record;
  }, [shownRequestId, latestRequest, readFollowed, shownStreamStatus]);

  const resumeLatestRequest = useCallback(async () => {
    if (sessionId === undefined) return;

    // This path bypasses `sendAction` and `performInlineReentry`, so it needs its own read.
    void refreshChildSessions();

    const target = latestRequest;
    if (target === null) return;
    if (target.status !== "interrupted" && target.status !== "failed") {
      // The server retries only these, and answers others with a 409.
      return;
    }
    if (streamHandleRef.current !== null) {
      streamHandleRef.current.close();
      streamHandleRef.current = null;
    }
    setError(null);

    try {
      // Retry through the flow instance that ran it: for a collection the stored kind names no
      // instance.
      const retried = await fsd.flow(target.flowId ?? resolvedFlowKind).request(target.id).retry();
      const newRequestId = retried.id;

      activeRequestIdRef.current = newRequestId;
      attachToStream(newRequestId);
      // Update anything gated on the old request's status.
      void refreshLatestRequest();
    } catch (cause) {
      const normalized = cause instanceof Error ? cause : new Error(String(cause));
      setError(normalized);
      throw normalized;
    }
  }, [
    sessionId,
    latestRequest,
    fsd,
    resolvedFlowKind,
    attachToStream,
    refreshLatestRequest,
    refreshChildSessions
  ]);

  // Re-enter a request under its own id with one inline-streaming POST. Never a second POST:
  // the server has already accepted the first, so another would 409. On a 202, reconnect
  // by GET.
  const performInlineReentry = useCallback(
    async (requestId: string, post: () => Promise<Response>): Promise<void> => {
      // A parent can launch background work after an approval, and this path bypasses
      // `sendAction`.
      void refreshChildSessions();

      if (streamHandleRef.current !== null) {
        streamHandleRef.current.close();
        streamHandleRef.current = null;
      }
      setError(null);
      setIsFinishing(false);
      setIsStuck(false);
      latestRequestIdAfterDropRef.current = null;
      activeRequestIdRef.current = requestId;

      try {
        const postResponse = await post();

        const contentType = postResponse.headers.get("content-type") ?? "";
        if (contentType.includes("text/event-stream")) {
          if (itemConfig.enabled) {
            attachToStream(requestId, undefined, postResponse);
          } else {
            postResponse.body?.cancel().catch(() => {});
            void refreshSnapshot();
            void refreshLatestRequest();
          }
          return;
        }

        // 202 JSON (no inline streaming): re-attach by GET and read the snapshot.
        postResponse.body?.cancel().catch(() => {});
        if (itemConfig.enabled) {
          attachToStream(requestId);
        }
        void refreshSnapshot();
        void refreshLatestRequest();
      } catch (cause) {
        const normalized = cause instanceof Error ? cause : new Error(String(cause));
        activeRequestIdRef.current = null;
        setError(normalized);
        throw normalized;
      }
    },
    [
      itemConfig.enabled,
      attachToStream,
      refreshSnapshot,
      refreshLatestRequest,
      refreshChildSessions
    ]
  );

  // Read at call time, so the callback keeps one identity while items stream in.
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const answerSuspension = useCallback(
    async (args: {
      suspensionId: string;
      requestId: string;
      action: ResumeAction;
      data?: unknown;
    }): Promise<void> => {
      // A suspension id is unique within its request only, so match both.
      const stop = itemsRef.current.find(
        (item): item is SuspensionItem =>
          item.type === "suspension" &&
          item.requestId === args.requestId &&
          (item as SuspensionItem).suspensionId === args.suspensionId
      );
      await performInlineReentry(args.requestId, () =>
        answerStop(
          flow.request(args.requestId),
          stop?.reason,
          { suspensionId: args.suspensionId, action: args.action, data: args.data },
          { stream: true }
        )
      );
    },
    [flow, performInlineReentry]
  );

  const continueRequest = useCallback(
    async (requestId: string): Promise<void> => {
      if (sessionId === undefined) return;

      await performInlineReentry(requestId, () =>
        flow.request(requestId).continue({ stream: true })
      );
    },
    [sessionId, flow, performInlineReentry]
  );

  const subscribeAudioDelta = useCallback(
    (handler: (event: ContentAudioDeltaEvent) => void) => {
      audioDeltaListenersRef.current.add(handler);
      return () => {
        audioDeltaListenersRef.current.delete(handler);
      };
    },
    []
  );

  return {
    flowKind: resolvedFlowKind,
    sessionId,
    userId,
    orgId: detail?.orgId,
    isLoading,
    isStreaming,
    isFinishing,
    isStuck,
    canSendAction: !isStreaming || isFinishing,
    statusMessage,
    error,
    detail,
    snapshot,
    latestRequest,
    items,
    resourceChanges,
    childSessions: visibleChildSessions,
    childSessionsStale: childSessionsStale || liveLapsed,
    getOwnedItems,
    getItemsByAgent,
    getItemsByVisibility,
    sendAction,
    abortRequest,
    dismissRequest,
    resumeLatestRequest,
    answerSuspension,
    continueRequest,
    followRequest,
    refresh,
    followedRequest,
    subscribeAudioDelta
  };
}
