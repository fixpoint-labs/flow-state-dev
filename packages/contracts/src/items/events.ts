import type { Content } from "./content";
import type { OutputItem } from "./types";
import type { RequestStatus } from "../types/request-status";

export type { RequestStatus };

export type RequestEventBase = {
  stream: "request";
  requestId: string;
  sequence_number: number;
  ts: number;
};

export type EventBase = RequestEventBase;

export type RequestCreatedEvent = RequestEventBase & {
  type: "request.created";
  status: "in_progress";
};

export type RequestStatusEvent = RequestEventBase & {
  type: `request.${RequestStatus}`;
  status: RequestStatus;
};

export type ItemAddedEvent = RequestEventBase & {
  type: "item.added";
  item: OutputItem;
};

export type ItemDoneEvent = RequestEventBase & {
  type: "item.done";
  item: OutputItem;
};

/**
 * Identity-invariant keys that must not be replaced by an `item.updated`
 * patch. Producers should not include them; consumers must strip them
 * defensively before merging.
 */
export const ITEM_UPDATE_INVARIANT_KEYS = [
  "id",
  "type",
  "provenance",
  "itemVisibility",
  "transient"
] as const satisfies ReadonlyArray<keyof OutputItem>;

/**
 * Shallow top-level merge update for a previously-emitted item. Each
 * top-level key in `patch` replaces the existing value at that key on
 * the consumer's tracked item. Nested updates require re-supplying the
 * full nested object as the new top-level value.
 *
 * Identity-invariant keys (see `ITEM_UPDATE_INVARIANT_KEYS`) are stripped
 * both server-side and client-side before the patch is applied.
 */
export type ItemUpdatedEvent = RequestEventBase & {
  type: "item.updated";
  itemId: string;
  patch: Record<string, unknown>;
};

export type ContentPartAddedEvent = RequestEventBase & {
  type: "content.added";
  itemId: string;
  contentIndex: number;
  content: Content;
};

export type ContentPartDeltaEvent = RequestEventBase & {
  type: "content.delta";
  itemId: string;
  contentIndex: number;
  delta: string;
};

export type ContentPartDoneEvent = RequestEventBase & {
  type: "content.done";
  itemId: string;
  contentIndex: number;
  content: Content;
};

/**
 * A chunk of synthesized audio for an OutputAudioContent part that is being
 * streamed. Live-only — not replayed on `Last-Event-ID` resume; the durable
 * snapshot is the eventual `OutputAudioContent` delivered via
 * `content.added` / `content.done`. Chunks do not carry `mediaType` because
 * it is stable across the stream and declared on the parent content part.
 *
 * Set `isLast: true` on the final chunk so clients can flush their decode
 * pipeline without waiting for `content.done`.
 */
export type ContentAudioDeltaEvent = RequestEventBase & {
  type: "content.audio.delta";
  itemId: string;
  contentIndex: number;
  /** Base64-encoded audio chunk bytes. */
  audio: string;
  isLast?: boolean;
};

export type RequestResourceChangedEvent = RequestEventBase & {
  type: "resource.changed";
  scope: "request";
  resourcePath: string;
  changeType: "created" | "updated" | "deleted";
};

export type ResourceChangedEvent = RequestResourceChangedEvent;

export type SessionMetadataChangedEvent = RequestEventBase & {
  type: "session.metadata.changed";
  sessionId: string;
  title?: string;
  description?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
};

export type RequestDebugEvent = RequestEventBase & {
  type: "debug";
  name: string;
  data: unknown;
};

export type DebugEvent = RequestDebugEvent;

export type RequestPingEvent = RequestEventBase & {
  type: "ping";
};

export type PingEvent = RequestPingEvent;

export type RequestStreamEvent =
  | RequestCreatedEvent
  | RequestStatusEvent
  | ItemAddedEvent
  | ItemDoneEvent
  | ItemUpdatedEvent
  | ContentPartAddedEvent
  | ContentPartDeltaEvent
  | ContentPartDoneEvent
  | ContentAudioDeltaEvent
  | RequestResourceChangedEvent
  | SessionMetadataChangedEvent
  | RequestDebugEvent
  | RequestPingEvent;

/** Every event a request stream sends. */
export type StreamEvent = RequestStreamEvent;

// FIX-3078.
/**
 * One unfinished run under a session, as a session changes read names it.
 * The same fields a background-work listing row carries, less `status`: every
 * run named here has not finished.
 */
export type SessionRun = {
  /** The run's own session id. */
  id: string;
  /** The session the run hangs off: the one that was read. */
  parentSessionId: string;
  createdAt: number;
  updatedAt: number;
  /** The flow instance the run belongs to, when the run records one. */
  flowId?: string;
  /** The key the run was derived from, when the dispatch recorded one. */
  topic?: string;
  /** The entry the run was dispatched for, as `<type>:<target>`, when recorded. */
  coordinate?: string;
};

/**
 * The most runs one session changes read reads of each kind: listed under the
 * session, and read by id from the list the caller hands back. A caller that
 * holds more unfinished runs than this hands back none, and the read pages
 * through the session's runs instead, one page per request
 * ({@link SessionChanges.cursor}).
 */
export const SESSION_RUNS_PAGE = 50;

/**
 * The answer to a session changes read (`GET /sessions/:sessionId/changes`):
 * what the session kept since a time, and its unfinished runs.
 *
 * A notice on the session's topic says *that* the session changed; this read
 * says *what*. It reads a little before `since`, so an item can come again:
 * tell copies apart by `requestId` and `id`, and keep the one that sorts later
 * by `compareItemOrder`.
 */
export type SessionChanges = {
  /**
   * Server time (epoch ms) when this read began: hand it back as `since` on
   * the next read, and nothing kept after it is missed.
   */
  at: number;
  /** When the session that was read was created. Hand it back, and a read of another session under the id is refused. */
  sessionCreatedAt: number;
  /** The finished items the session kept since `since`, from any request. None on a read that follows a cursor. */
  items: OutputItem[];
  /**
   * Unfinished runs. Without `cursor`, every unfinished run under the session.
   * With it, this page's: keep them and read again with the cursor at once,
   * for the rest. The set is whole only once an answer comes without one.
   */
  runs: SessionRun[];
  /** More runs to read: pass it back as `cursor`. Absent once the runs are whole. */
  cursor?: string;
  /**
   * The cursor handed in could not be used (expired, from another session, or
   * the runs moved under it): this answer starts the runs again from the
   * first page, so drop the pages read so far.
   */
  restarted?: true;
};
