/**
 * SSE stream readers for request streams.
 *
 * The openers here take their URL and the fetcher of the client that
 * opens them: `createClient` is their only caller, so every stream goes
 * through the one transport a client holds. `createSSEClientFromResponse` is
 * the pure reader for a stream a POST already returned (inline streaming).
 */
import { toError } from "@flow-state-dev/contracts/helpers";
import { ENDED_REQUEST_STATUSES, type RequestStatus } from "@flow-state-dev/contracts/types/request-status";
import type { RequestStreamEvent } from "@flow-state-dev/core/items";
import type {
  ClientFetch,
  RequestSSECallbacks,
  RequestStreamHandle
} from "../types";
import { ClientHttpError } from "../types";
import { backoffDelay } from "../internal/backoff";
import { parseBody } from "../internal/http";

/** Resume options a request or user stream takes. */
export type StreamResumeOptions = {
  /** Resume after this event id (sent as `Last-Event-ID`). Ignored when `startingAfter` is set. */
  lastEventId?: string;
  /** Resume after this sequence number. */
  startingAfter?: number;
  /** How many recent event keys are remembered to drop a duplicate. Default 1000. */
  dedupWindowSize?: number;
};

type Frame = {
  id?: string;
  event?: string;
  data?: string;
  /** True when the frame contained only SSE comment lines (`: ...`). */
  comment?: boolean;
};

const DEFAULT_DEDUP_WINDOW_SIZE = 1000;

function createSlidingEventDeduper(windowSize: number): {
  seen: (key: string) => boolean;
  clear: () => void;
} {
  const boundedWindow = Number.isFinite(windowSize)
    ? Math.max(1, Math.floor(windowSize))
    : DEFAULT_DEDUP_WINDOW_SIZE;
  const order: string[] = [];
  const values = new Set<string>();

  return {
    seen: (key: string): boolean => {
      if (values.has(key)) {
        return true;
      }

      values.add(key);
      order.push(key);

      while (order.length > boundedWindow) {
        const oldest = order.shift();
        if (oldest !== undefined) {
          values.delete(oldest);
        }
      }

      return false;
    },
    clear: (): void => {
      order.length = 0;
      values.clear();
    }
  };
}

/**
 * Options for creating an SSE client from a pre-fetched Response (inline streaming).
 * Used when the POST action response itself is the SSE stream.
 */
export type CreateSSEClientFromResponseOptions = RequestSSECallbacks & {
  response: Response;
  dedupWindowSize?: number;
};

/**
 * Creates a request-stream SSE client from an existing Response object.
 * Used for inline streaming where the POST action response returns SSE directly
 * instead of a 202 JSON response. This eliminates the need for a separate GET
 * stream connection — essential on serverless platforms where POST and GET may
 * hit different instances.
 */
export function createSSEClientFromResponse(
  options: CreateSSEClientFromResponseOptions
): RequestStreamHandle {
  const controller = new AbortController();
  const deduper = createSlidingEventDeduper(
    options.dedupWindowSize ?? DEFAULT_DEDUP_WINDOW_SIZE
  );
  let closed = false;
  let errored = false;
  let lastEventId: string | undefined;

  if (!options.response.ok) {
    const error = new ClientHttpError(
      `SSE response failed (${options.response.status}) ${options.response.statusText || ""}`.trim(),
      { status: options.response.status, body: undefined }
    );
    queueMicrotask(() => options.onError?.(error));
    return {
      close: () => {},
      get lastEventId() { return undefined; }
    };
  }

  void consumeSSEResponse({
    response: options.response,
    signal: controller.signal,
    onFrame: (frame) => {
      if (closed) return;
      if (frame.comment === true) {
        options.onHeartbeat?.();
        return;
      }
      if (frame.id !== undefined) lastEventId = frame.id;
      if (frame.data === undefined) return;
      try {
        const parsed = JSON.parse(frame.data) as RequestStreamEvent;
        const key = requestEventKey(parsed);
        if (deduper.seen(key)) return;
        dispatchRequestEvent(parsed, options);
      } catch (error) {
        errored = true;
        options.onError?.(toError(error, "Unknown SSE client error"));
      }
    },
    onError: (error) => {
      if (closed) return;
      errored = true;
      options.onError?.(error);
    }
  }).then(() => {
    // The body ended without an abort (local close()) or an error — e.g. the
    // server closed the connection after a pre-transition failure with no
    // terminal request-status event. A caller relying solely on
    // onRequestStatus/onError to know the stream is done would otherwise
    // never find out.
    if (!closed && !errored) options.onClose?.();
  });

  return {
    close: () => {
      if (closed) return;
      closed = true;
      deduper.clear();
      controller.abort();
    },
    get lastEventId() {
      return lastEventId;
    }
  };
}

/**
 * Connections in a row that deliver no event before a request stream gives up.
 * Each waits the client's backoff after the one before.
 */
const REQUEST_STREAM_MAX_EMPTY_CONNECTIONS = 5;

/** Answers that say the request is not there for this caller: a reconnecting stream ends on them. */
const STREAM_GONE: ReadonlySet<number> = new Set([401, 403, 404]);

/** A request status after which the server sends nothing more on the stream. */
function endsRequestStream(event: RequestStreamEvent): boolean {
  if (!event.type.startsWith("request.")) return false;
  const status = event.type.slice("request.".length) as RequestStatus;
  return ENDED_REQUEST_STATUSES.has(status) || status === "suspended";
}

/**
 * Opens a request stream: parses frames and dispatches typed callbacks.
 * Internal; `request.stream()` is the public way in.
 *
 * The server can end the stream before the request ends, with no terminal
 * status: it cuts off a reader that falls too far behind, and a host can end
 * a long response. The stream then resumes after the last event it delivered:
 * at once after a connection that delivered something or carried a heartbeat
 * (the request was alive), otherwise after the client's backoff, and it gives
 * up with `onError` after {@link REQUEST_STREAM_MAX_EMPTY_CONNECTIONS}
 * connections in a row that delivered nothing and carried no heartbeat. An error answer (a 404 for a request that is not there,
 * say) or a failed connection is reported with `onError` and not retried.
 *
 * With `reconnect: true` a failed connection opens again too, without limit,
 * after the client's backoff (1 s, doubling, at most 30 s; reset once a
 * connection delivers), resuming after the last event, with nothing reported.
 * The give-up after empty answers still holds, so a request that already
 * ended is not followed forever. A 401, 403 or 404 still ends the stream with
 * `onError`, and `close()` ends it, a pending reconnect included.
 */
export function openRequestStream(
  target: {
    fetcher: ClientFetch;
    /** The stream's URL for one connection, resuming after `startingAfter` when given. */
    url: (startingAfter: number | undefined) => string;
  },
  options: RequestSSECallbacks & StreamResumeOptions & { reconnect?: boolean }
): RequestStreamHandle {
  const { fetcher } = target;
  const controller = new AbortController();
  const deduper = createSlidingEventDeduper(
    options.dedupWindowSize ?? DEFAULT_DEDUP_WINDOW_SIZE
  );
  let closed = false;
  let lastEventId = options.lastEventId;
  let startingAfter = options.startingAfter;
  let ended = false;
  let emptyConnections = 0;
  /** Connections in a row that delivered nothing, empty or failed: what the backoff waits on. */
  let quietConnections = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connect = async (): Promise<void> => {
    let delivered = false;
    // A heartbeat means the server was following a live request on this
    // connection: a host that caps response length ending it is not an empty
    // answer, so it does not use up the give-up budget.
    let alive = false;
    // A failure the stream opens again after, under `reconnect`, rather than one it reports and stops on.
    let retrying = false;
    const failed = await consumeSSE({
      fetcher,
      url: target.url(startingAfter),
      signal: controller.signal,
      headers:
        lastEventId === undefined || startingAfter !== undefined
          ? undefined
          : {
              "last-event-id": lastEventId
            },
      onFrame: (frame) => {
        if (closed) {
          return;
        }

        if (frame.comment === true) {
          alive = true;
          options.onHeartbeat?.();
          return;
        }

        if (frame.id !== undefined) {
          lastEventId = frame.id;
        }

        if (frame.data === undefined) {
          return;
        }

        try {
          const parsed = JSON.parse(frame.data) as RequestStreamEvent;
          const key = requestEventKey(parsed);
          if (deduper.seen(key)) {
            return;
          }

          // Only an event past the cursor is progress: a connection that
          // replays what was already delivered counts as delivering nothing.
          if (startingAfter === undefined || parsed.sequence_number > startingAfter) {
            delivered = true;
            startingAfter = parsed.sequence_number;
          }
          if (endsRequestStream(parsed)) {
            ended = true;
          } else if (
            parsed.type.startsWith("request.") &&
            (parsed as { status?: string }).status === "in_progress"
          ) {
            // Running again: a continuation's stream replays the earlier
            // suspension before it, so that status no longer ends the stream.
            ended = false;
          }
          dispatchRequestEvent(parsed, options);
        } catch (error) {
          options.onError?.(toError(error, "Unknown SSE client error"));
        }
      },
      onError: (error) => {
        if (closed) return;
        if (options.reconnect === true && !STREAM_GONE.has((error as { status?: number }).status ?? 0)) {
          retrying = true;
          return;
        }
        options.onError?.(error);
      }
    });

    if (closed || ended || (failed && !retrying)) return;
    if (delivered || alive) {
      emptyConnections = 0;
      quietConnections = 0;
      if (!failed) {
        void connect();
        return;
      }
    }
    // Every connection that brought nothing sets the backoff; only an empty answer counts toward giving
    // up, under `reconnect` too: a settled request resumed past its end answers empty, every time.
    quietConnections += 1;
    if (!failed) emptyConnections += 1;
    if (!failed && emptyConnections >= REQUEST_STREAM_MAX_EMPTY_CONNECTIONS) {
      options.onError?.(
        new Error(
          `Request stream ended ${emptyConnections} times in a row with no event before the request ended`
        )
      );
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      void connect();
    }, backoffDelay(quietConnections - 1));
  };

  void connect();

  return {
    close: () => {
      if (closed) {
        return;
      }

      closed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      deduper.clear();
      controller.abort();
    },
    get lastEventId() {
      return lastEventId;
    }
  };
}


/**
 * Reads SSE frames from a Response body. Shared by both the GET SSE client
 * and the inline streaming (POST response) client.
 */
async function readSSEBody(options: {
  response: Response;
  signal: AbortSignal;
  onFrame: (frame: Frame) => void;
}): Promise<void> {
  if (options.response.body === null) {
    const text = await options.response.text();
    for (const frame of parseFrames(text)) {
      options.onFrame(frame);
    }
    return;
  }

  const reader = options.response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  // Abort listener to cancel the reader when the handle is closed.
  const onAbort = () => { reader.cancel().catch(() => {}); };
  options.signal.addEventListener("abort", onAbort, { once: true });

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;

      buffer += decoder.decode(result.value, { stream: true });
      const split = splitCompleteFrames(buffer);
      buffer = split.remainder;

      for (const frameText of split.frames) {
        for (const frame of parseFrames(frameText)) {
          options.onFrame(frame);
        }
      }
    }

    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      for (const frame of parseFrames(buffer)) {
        options.onFrame(frame);
      }
    }
  } finally {
    options.signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Consumes SSE from a pre-fetched Response (inline streaming from POST).
 */
async function consumeSSEResponse(options: {
  response: Response;
  signal: AbortSignal;
  onFrame: (frame: Frame) => void;
  onError: (error: Error) => void;
}): Promise<void> {
  try {
    await readSSEBody(options);
  } catch (error) {
    if (isAbortError(error)) return;
    options.onError(toError(error, "Unknown SSE client error"));
  }
}

/** Reads one GET connection. Resolves `true` when it failed or was aborted, `false` when the body ended. */
async function consumeSSE(options: {
  fetcher: ClientFetch;
  url: string;
  signal: AbortSignal;
  headers?: Record<string, string>;
  onFrame: (frame: Frame) => void;
  onError: (error: Error) => void;
}): Promise<boolean> {
  try {
    const response = await options.fetcher(options.url, {
      method: "GET",
      headers: {
        accept: "text/event-stream",
        ...(options.headers ?? {})
      },
      signal: options.signal
    });

    if (!response.ok) {
      throw new ClientHttpError(
        `SSE request failed (${response.status}) ${response.statusText || ""}`.trim(),
        { status: response.status, body: parseBody(await response.text().catch(() => "")) }
      );
    }

    await readSSEBody({
      response,
      signal: options.signal,
      onFrame: options.onFrame
    });
    return false;
  } catch (error) {
    if (isAbortError(error)) {
      return true;
    }

    options.onError(toError(error, "Unknown SSE client error"));
    return true;
  }
}

function splitCompleteFrames(value: string): {
  frames: string[];
  remainder: string;
} {
  const normalized = value.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  if (parts.length === 0) {
    return {
      frames: [],
      remainder: normalized
    };
  }

  return {
    frames: parts.slice(0, -1),
    remainder: parts[parts.length - 1]
  };
}

function parseFrames(value: string): Frame[] {
  const normalized = value.replace(/\r\n/g, "\n").trim();
  if (normalized.length === 0) {
    return [];
  }

  const blocks = normalized.split(/\n\n+/g);
  const frames: Frame[] = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    const frame: Frame = {};
    const dataLines: string[] = [];
    let sawComment = false;
    let sawNonComment = false;

    for (const line of lines) {
      if (line.startsWith(":")) {
        sawComment = true;
        continue;
      }

      const separatorIndex = line.indexOf(":");
      const key = separatorIndex < 0 ? line : line.slice(0, separatorIndex);
      const rawValue = separatorIndex < 0 ? "" : line.slice(separatorIndex + 1);
      const valuePart = rawValue.startsWith(" ")
        ? rawValue.slice(1)
        : rawValue;

      if (key === "id") {
        frame.id = valuePart;
        sawNonComment = true;
      } else if (key === "event") {
        frame.event = valuePart;
        sawNonComment = true;
      } else if (key === "data") {
        dataLines.push(valuePart);
        sawNonComment = true;
      }
    }

    if (dataLines.length > 0) {
      frame.data = dataLines.join("\n");
    }

    if (frame.id !== undefined || frame.event !== undefined || frame.data !== undefined) {
      frames.push(frame);
    } else if (sawComment && !sawNonComment) {
      // Comment-only frame (SSE heartbeat: `: ping\n\n`).
      frames.push({ comment: true });
    }
  }

  return frames;
}

function requestEventKey(event: RequestStreamEvent): string {
  return `${event.stream}:${event.requestId}:${event.sequence_number}`;
}

function dispatchRequestEvent(
  event: RequestStreamEvent,
  callbacks: RequestSSECallbacks
): void {
  callbacks.onEvent?.(event);

  if (event.type === "request.created") {
    callbacks.onRequestCreated?.(event);
    return;
  }

  if (
    event.type === "request.in_progress" ||
    event.type === "request.completed" ||
    event.type === "request.incomplete" ||
    event.type === "request.failed" ||
    event.type === "request.suspended" ||
    event.type === "request.interrupted" ||
    event.type === "request.aborted"
  ) {
    callbacks.onRequestStatus?.(event);
    return;
  }

  if (event.type === "item.added") {
    callbacks.onItemAdded?.(event);
    return;
  }

  if (event.type === "item.done") {
    callbacks.onItemDone?.(event);
    return;
  }

  if (event.type === "item.updated") {
    callbacks.onItemUpdated?.(event);
    return;
  }

  if (event.type === "content.added") {
    callbacks.onContentAdded?.(event);
    return;
  }

  if (event.type === "content.delta") {
    callbacks.onContentDelta?.(event);
    return;
  }

  if (event.type === "content.audio.delta") {
    callbacks.onContentAudioDelta?.(event);
    return;
  }

  if (event.type === "content.done") {
    callbacks.onContentDone?.(event);
    return;
  }

  if (event.type === "resource.changed") {
    callbacks.onResourceChanged?.(event);
    return;
  }

  if (event.type === "session.metadata.changed") {
    callbacks.onSessionMetadataChanged?.(event);
    return;
  }

  if (event.type === "debug") {
    callbacks.onDebug?.(event);
  }
}

function isAbortError(value: unknown): boolean {
  return (
    value instanceof DOMException && value.name === "AbortError"
  ) || (value instanceof Error && value.name === "AbortError");
}
