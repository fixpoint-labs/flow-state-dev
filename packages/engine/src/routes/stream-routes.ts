// FIX-569.
/**
 * SSE streaming and transcription route handlers.
 *
 * Live tail is store-driven: `store.request.subscribeToEvents`
 * yields catch-up + live events for in-flight requests, regardless of which
 * instance is hosting the runner. The completed-request flat-string replay
 * branch is unchanged.
 */
import type { VoiceErrorKind, VoiceProvider } from "@flow-state-dev/core/types";
import { canTranscribe, VoiceError } from "@flow-state-dev/core/types";
import type { RequestStreamEvent } from "@flow-state-dev/core/items";
import type { RuntimeItem } from "@flow-state-dev/core/internal";
import type { FlowRegistry } from "../registry/flow-registry";
import { ownsRecord } from "../context/record-owner";
import type { RequestRecord, StoreRegistry } from "../stores/types";
import { terminalAtMs } from "../stores/request-ended-at";
import { resolveRequestIncarnation, resolveSessionStorageKey } from "../stores/scope-keys";
import {
  createClientEventFilter,
  filterClientEvents
} from "../streaming/client-filter";
import { encodeStreamEvent } from "../streaming/encode-event";
import {
  resolveRequestReplayCursor,
  replayRequestEvents
} from "../streaming/resume";
import { createSSEStream } from "../streaming/sse-stream";
import {
  isTerminalRequestStatus,
  isTerminalRequestStreamEvent
} from "../stores/subscribe-helpers";
import {
  buildReplayEvents,
  getString,
  jsonResponse,
  parseJsonBody,
  SSE_HEADERS,
  traceRequestAllowed,
  unattributedRequestResponse,
  unknownRequestStreamResponse
} from "./route-utils";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import { resolveLiveTailLivenessMs } from "../streaming/live-tail-liveness";

/**
 * Whether the record under `requestId` is still the request whose incarnation
 * the route authorized. A request id is the caller's to choose, so once the
 * route has checked who owns the record, any read it makes after an await may
 * find the request deleted and the id taken by another owner. Incarnations
 * are never reused, so a match proves the id has not changed hands since.
 */
async function stillHoldsIncarnation(
  stores: StoreRegistry,
  requestId: string,
  incarnation: string
): Promise<boolean> {
  const current = await stores.request.get(requestId);
  return current !== undefined && resolveRequestIncarnation(current) === incarnation;
}

type StreamRouteContext = {
  registry: FlowRegistry;
  stores: StoreRegistry;
  voiceProvider?: VoiceProvider;
  /**
   * Default SSE wire heartbeat interval in milliseconds. Applied to GET
   * attach streams when the per-flow `request.sseHeartbeatMs` is unset.
   */
  defaultSseHeartbeatMs?: number;
  /**
   * The request record the route guard checked the caller against, when it
   * read one. The stream serves only that record's incarnation: if the id
   * changed hands between the check and this route's own read, it answers as
   * for an unknown request.
   */
  checkedRequest?: RequestRecord;
};

/**
 * Whether an event should reach the SSE wire. Drops internal-only types
 * (`ping`, `debug`). Trace-channel filtering is applied via the optional
 * `shouldForward` predicate (`?include=trace` keeps it undefined, retaining
 * trace events).
 */
function shouldEmitToWire(
  event: { type: string },
  shouldForward: ((event: { type: string }) => boolean) | undefined
): boolean {
  if (event.type === "ping" || event.type === "debug") return false;
  if (shouldForward && !shouldForward(event)) return false;
  return true;
}


export async function handleRequestStream(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "request_stream" }>,
  ctx: StreamRouteContext
): Promise<Response> {
  const flow = ctx.registry.get(route.flowKind);
  if (flow === undefined) {
    return jsonResponse(404, {
      error: `Unknown flow "${route.flowKind}"`
    });
  }

  const url = new URL(request.url);
  const includeTrace = url.searchParams.get("include") === "trace" && traceRequestAllowed();

  // Per-flow heartbeat override wins over the host-level default.
  const flowHeartbeatMs = flow.request?.sseHeartbeatMs;
  const sseHeartbeatMs =
    flowHeartbeatMs !== undefined ? flowHeartbeatMs : ctx.defaultSseHeartbeatMs;

  let requestRecord = await ctx.stores.request.get(route.requestId);

  // On serverless platforms the POST (action execution) and GET (stream) may
  // land on different instances. The request record might not be persisted yet
  // if createExecutionContext is still running. Check the active_requests
  // registry (written earlier in the runAction lifecycle) and wait briefly.
  if (requestRecord === undefined) {
    const active = await ctx.stores.activeRequests.get(route.requestId);
    if (active !== undefined) {
      // Request is in-flight — wait for the record to appear.
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((r) => setTimeout(r, 500));
        requestRecord = await ctx.stores.request.get(route.requestId);
        if (requestRecord !== undefined) break;
      }
    }
  }

  // The guard checked the caller against one incarnation of this id. If the
  // request was deleted and the id taken since, what was read above is
  // someone else's; nothing here has authorized it.
  if (
    ctx.checkedRequest !== undefined &&
    (requestRecord === undefined ||
      resolveRequestIncarnation(requestRecord) !==
        resolveRequestIncarnation(ctx.checkedRequest))
  ) {
    return unknownRequestStreamResponse(request, route, ctx.registry);
  }
  // A record from before organizations replays to nobody, here too where
  // nothing authenticates and the guard checked nothing.
  if (requestRecord !== undefined) {
    const unattributed = unattributedRequestResponse(requestRecord);
    if (unattributed !== undefined) return unattributed;
  }

  // A held continuation lease means a same-request continuation (resume /
  // crash-recovery `continue`) is in flight under this id (FIX-811). A
  // `suspended` record with an active lease must therefore be live-tailed and
  // followed THROUGH the run-1 suspension to the continuation's real terminal,
  // not one-shot replayed as a settled pause. Without a lease, `suspended` is a
  // genuine pause and falls through to the terminal-replay branch below.
  const lease = await ctx.stores.leases.get(route.requestId);
  const leaseHeld = lease !== null;

  // Live-tail branch: a known-in-flight request — or a suspended one with an
  // active continuation, or a terminal one whose run is still writing its
  // terminal event (FIX-2077: held until its request-end hooks have run) —
  // streams via subscribeToEvents.
  if (
    requestRecord !== undefined &&
    (!isTerminalRequestStatus(requestRecord.status) ||
      (requestRecord.status === "suspended" && leaseHeld) ||
      (await terminalEventStillComing(ctx.stores, requestRecord)))
  ) {
    // The addressed instance must own the record — a same-kind peer's request
    // is as unknown here as another flow's.
    if (!ownsRecord(flow, requestRecord)) {
      return jsonResponse(404, {
        error: `Unknown request "${route.requestId}"`
      });
    }

    const cursor = resolveRequestReplayCursor({
      requestId: route.requestId,
      lastEventId: request.headers.get("last-event-id"),
      startingAfter: url.searchParams.get("starting_after")
    });

    const fromSequence = cursor.sequenceNumber ?? 0;
    const authorizedIncarnation = resolveRequestIncarnation(requestRecord);
    const shouldForward = includeTrace ? undefined : createClientEventFilter(requestRecord.items);
    const handle = createSSEStream({
      pingIntervalMs: sseHeartbeatMs,
      signal: request.signal
    });

    const subscription = ctx.stores.request.subscribeToEvents(
      route.requestId,
      {
        fromSequence,
        signal: request.signal,
        livenessTimeoutMs: resolveLiveTailLivenessMs(),
        // While a continuation lease is held, follow through `request.suspended`
        // (the run-1 suspension being continued past) instead of ending there.
        followThroughSuspend: leaseHeld,
        // Every batch the store reads after an await is yielded only while the
        // id still holds the request authorized above; otherwise the stream
        // ends as for a request that is gone.
        isStillAuthorized: () =>
          stillHoldsIncarnation(ctx.stores, route.requestId, authorizedIncarnation)
      }
    );

    void pumpSubscription(subscription, handle, shouldForward, {
      request,
      followThroughSuspend: leaseHeld,
      // On a `request.suspended` while following a continuation, end the stream
      // only once the lease has been released — i.e. the continuation reached a
      // terminal or RE-suspended (a fresh pause). A still-held lease means this
      // is the run-1 suspension we're continuing past; keep following.
      isLeaseHeld: async () =>
        (await ctx.stores.leases.get(route.requestId)) !== null
    });

    return new Response(handle.readable, {
      status: 200,
      headers: SSE_HEADERS
    });
  }

  // No record AND no events: 404. The completed-request branch below covers
  // the case where a record was GC'd but events survive.
  if (requestRecord === undefined) {
    const cursor = resolveRequestReplayCursor({
      requestId: route.requestId,
      lastEventId: request.headers.get("last-event-id"),
      startingAfter: url.searchParams.get("starting_after")
    });
    // With no record to name the client-visible items, a resumed stream
    // reads the whole log and learns them from its item events: content can
    // follow an item's `item.done` (a batch TTS snapshot), with no later item
    // event to re-announce it. Only what follows the cursor is sent.
    const log = await ctx.stores.request.getEvents(route.requestId);
    const events =
      cursor.sequenceNumber === undefined
        ? log
        : log.filter((event) => event.sequence_number > cursor.sequenceNumber!);
    if (events.length === 0) {
      return unknownRequestStreamResponse(request, route, ctx.registry);
    }
    // No record was found before this read. If one exists now, a request
    // took the id meanwhile and these may be its events, which nothing here
    // has authorized; answer as for an unknown request.
    if ((await ctx.stores.request.get(route.requestId)) !== undefined) {
      return unknownRequestStreamResponse(request, route, ctx.registry);
    }
    let replay = replayRequestEvents({
      requestId: route.requestId,
      events,
      lastEventId: request.headers.get("last-event-id"),
      startingAfter: url.searchParams.get("starting_after")
    });
    if (!includeTrace) replay = filterClientEvents(replay, itemsInEvents(log));
    const payload = replay.map((event) => encodeStreamEvent(event)).join("");
    return new Response(payload, { status: 200, headers: SSE_HEADERS });
  }

  if (!ownsRecord(flow, requestRecord)) {
    return jsonResponse(404, {
      error: `Unknown request "${route.requestId}"`
    });
  }

  // Terminal request: completed-request flat-string replay. The request record
  // keeps a bare sessionId + tenantId (FIX-682); namespace the lookup from the
  // record itself so no request header is needed on the attach path.
  const session =
    requestRecord.sessionId !== undefined
      ? await ctx.stores.session.get(
          resolveSessionStorageKey(requestRecord.sessionId, requestRecord.tenantId)
        )
      : undefined;

  const cursor = resolveRequestReplayCursor({
    requestId: route.requestId,
    lastEventId: request.headers.get("last-event-id"),
    startingAfter: url.searchParams.get("starting_after")
  });

  // Prefer persisted canonical event history for cursor-accurate replay,
  // reading only events past the resume cursor. Fall back to item-based
  // reconstruction only when the *unfiltered* log is empty (no cursor and no
  // persisted events). A cursor that filters every event means the client
  // already has the whole stream, so deliver nothing new — never reconstruct.
  let replaySource = await ctx.stores.request.getEvents(
    route.requestId,
    cursor.sequenceNumber
  );
  // The ownership check above read one record; the events were read after
  // it. Retention can delete that request in between and another caller can
  // take the id, so these may be the new request's events. Replay only if
  // the record under the id is still the one that was checked; otherwise
  // answer as for a request that is gone.
  if (
    !(await stillHoldsIncarnation(
      ctx.stores,
      route.requestId,
      resolveRequestIncarnation(requestRecord)
    ))
  ) {
    return unknownRequestStreamResponse(request, route, ctx.registry);
  }
  if (replaySource.length === 0 && cursor.sequenceNumber === undefined) {
    replaySource = buildReplayEvents(requestRecord, session);
  } else {
    // A log its run left with no terminal event (it died, or stopped, before
    // writing it) still ends: once, with the record's status (FIX-2077).
    const terminal = await missingTerminalEvent(ctx.stores, requestRecord, replaySource, cursor.sequenceNumber);
    if (terminal !== undefined) replaySource = [...replaySource, terminal];
  }

  let replay = replayRequestEvents({
    requestId: route.requestId,
    events: replaySource,
    lastEventId: request.headers.get("last-event-id"),
    startingAfter: url.searchParams.get("starting_after")
  });
  if (!includeTrace) replay = filterClientEvents(replay, requestRecord.items);
  const payload = replay.map((event) => encodeStreamEvent(event)).join("");

  return new Response(payload, {
    status: 200,
    headers: SSE_HEADERS
  });
}

/** The items a request's event log announces, for a filter with no record to read them from. */
function itemsInEvents(events: readonly RequestStreamEvent[]): RuntimeItem[] {
  return events.flatMap((event) =>
    event.type === "item.added" || event.type === "item.done" ? [event.item as RuntimeItem] : []
  );
}

/**
 * Drains the store subscription onto the SSE handle. Errors thrown from the
 * iterator (e.g. `StoreSubscriptionError`) close the wire after a best-effort
 * encoded error frame. Terminal events (including the synthetic
 * `request.interrupted` from the liveness timeout) close the wire after
 * yielding.
 */
async function pumpSubscription(
  subscription: AsyncIterableIterator<RequestStreamEvent>,
  handle: ReturnType<typeof createSSEStream>,
  shouldForward: ((event: { type: string }) => boolean) | undefined,
  followOptions?: {
    /**
     * The caller's request, held until the loop ends. Its signal is how a host
     * says the caller left, and on Node that signal hears the abort of the one
     * the request was built with only while the request itself is alive: the
     * link between them is a weak reference. Holding the signal alone, the
     * subscription could keep reading after the caller left.
     */
    request?: Request;
    followThroughSuspend?: boolean;
    isLeaseHeld?: () => Promise<boolean>;
  }
): Promise<void> {
  const request = followOptions?.request;
  try {
    for await (const event of subscription) {
      if (handle.closed || request?.signal.aborted === true) break;
      if (shouldEmitToWire(event, shouldForward)) {
        handle.writeRaw(encodeStreamEvent(event));
      }
      if (isTerminalRequestStreamEvent(event)) {
        // FIX-811: while following a continuation, `request.suspended` is a
        // checkpoint, not the end — keep following while the lease is held; end
        // only once it's released (continuation reached terminal or re-suspended).
        if (
          event.type === "request.suspended" &&
          followOptions?.followThroughSuspend === true
        ) {
          const stillRunning = followOptions.isLeaseHeld
            ? await followOptions.isLeaseHeld()
            : false;
          if (stillRunning) continue;
        }
        break;
      }
    }
  } catch {
    // Swallow — the SSE consumer's `last-event-id` reconnect path is the
    // intended recovery channel. Logging here would leak internals to the
    // operator log without giving the client anything actionable.
  } finally {
    handle.close();
  }
}

export async function handleTranscribe(
  request: Request,
  _route: Extract<ParsedFlowRoute, { kind: "transcribe" }>,
  ctx: StreamRouteContext
): Promise<Response> {
  if (ctx.voiceProvider === undefined) {
    return jsonResponse(501, { error: "transcription_not_configured" });
  }
  if (!canTranscribe(ctx.voiceProvider)) {
    return jsonResponse(501, {
      error: "provider_does_not_support_transcription"
    });
  }
  const provider = ctx.voiceProvider;

  const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

  const contentType = request.headers.get("content-type") ?? "";
  let audioData: Uint8Array;
  let mediaType: string;
  let language: string | undefined;
  let requestModel: string | undefined;

  if (contentType.includes("application/json")) {
    const body = await parseJsonBody(request);
    const userId = getString(body.userId as string | undefined);
    if (userId === undefined) {
      return jsonResponse(400, {
        error: "Transcription requires non-empty userId"
      });
    }
    requestModel = getString(body.model as string | undefined);
    const audioBase64 = getString(body.audio as string | undefined);
    if (audioBase64 === undefined) {
      return jsonResponse(400, {
        error: "Transcription requires audio data (base64 in 'audio' field)"
      });
    }
    audioData = new Uint8Array(Buffer.from(audioBase64, "base64"));
    if (audioData.byteLength === 0) {
      return jsonResponse(400, {
        error: "Transcription requires non-empty audio data"
      });
    }
    if (audioData.byteLength > MAX_AUDIO_BYTES) {
      return jsonResponse(413, {
        error: `Audio payload exceeds maximum size of ${MAX_AUDIO_BYTES} bytes`
      });
    }
    mediaType = getString(body.mediaType as string | undefined) ?? "audio/webm";
    language = getString(body.language as string | undefined);
  } else {
    const url = new URL(request.url);
    const userId = getString(url.searchParams.get("userId"));
    if (userId === undefined) {
      return jsonResponse(400, {
        error: "Transcription requires non-empty userId query parameter"
      });
    }

    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
      const size = parseInt(contentLength, 10);
      if (!Number.isNaN(size) && size > MAX_AUDIO_BYTES) {
        return jsonResponse(413, {
          error: `Audio payload exceeds maximum size of ${MAX_AUDIO_BYTES} bytes`
        });
      }
    }

    const buffer = await request.arrayBuffer();
    if (buffer.byteLength === 0) {
      return jsonResponse(400, {
        error: "Transcription requires audio data in request body"
      });
    }
    if (buffer.byteLength > MAX_AUDIO_BYTES) {
      return jsonResponse(413, {
        error: `Audio payload exceeds maximum size of ${MAX_AUDIO_BYTES} bytes`
      });
    }
    audioData = new Uint8Array(buffer);
    mediaType = contentType.split(";")[0].trim() || "audio/webm";
    language = getString(url.searchParams.get("language"));
    requestModel = getString(url.searchParams.get("model"));
  }

  // Resolve the model: per-request `model` wins, then the provider's default.
  // An empty string is treated as falsy. No framework-level default literal.
  const model = requestModel || provider.defaultModels?.transcribe;
  if (!model) {
    return jsonResponse(400, {
      error: "no_model",
      message:
        "Request did not specify a model and the provider has no defaultModels.transcribe."
    });
  }

  try {
    const result = await provider.transcribe({
      audio: audioData,
      mediaType,
      language,
      model,
      signal: request.signal
    });
    return jsonResponse(200, {
      text: result.text,
      language: result.language
    });
  } catch (error) {
    if (error instanceof VoiceError) {
      return jsonResponse(voiceErrorToHttpStatus(error.kind), {
        error: error.kind,
        message: error.message
      });
    }
    throw error;
  }
}

/**
 * Maps a {@link VoiceErrorKind} to the HTTP status returned by the transcribe
 * endpoint. `aborted` uses nginx's 499 ("client closed request") convention.
 */
export function voiceErrorToHttpStatus(kind: VoiceErrorKind): number {
  switch (kind) {
    case "auth":
      return 401;
    case "rate_limit":
      return 429;
    case "not_found":
      return 404;
    case "invalid_input":
      return 400;
    case "format_unsupported":
      return 415;
    case "provider_unavailable":
      return 503;
    case "network":
      return 502;
    case "aborted":
      return 499;
    case "unknown":
      return 500;
  }
}

/** A record status a request ends in for good: terminal, and not a suspension (which a resume continues). */
const endsForGood = (status: RequestRecord["status"]): boolean => status !== "suspended" && isTerminalRequestStatus(status);

// FIX-2077.
/**
 * Whether a terminal record's run may still write its terminal event:
 * a request that owed request-end hooks settles its record
 * (`completed`, `incomplete`, or `failed` on a hook's verdict) first, emits
 * its terminal status once they have run, and then stamps `finalizedAtMs`.
 * While that stamp is unset (`null`; absent on records from before it
 * existed) and its log has no terminal event, a reader tails it live, because
 * the event that comes may say something else than the record does now. A run
 * that died then ends the tail through the live tail's liveness timeout, or,
 * once the stale sweep stamps it, a replay ends with
 * {@link missingTerminalEvent}.
 *
 * An `interrupted` or `aborted` record is not tailed. A run's own path for
 * those also writes the record before its event, so a reader in that gap gets
 * a synthetic at the log's last sequence number plus one, and then the real
 * event lands at that same number with the same type: it says the same thing.
 * Without a run (the stale sweep or the stop of a parked request wrote it),
 * nothing else comes, except a same-id continuation of an `interrupted` one,
 * which starts past that number (`continueRequest`).
 */
async function terminalEventStillComing(stores: StoreRegistry, record: RequestRecord): Promise<boolean> {
  const held = record.status === "completed" || record.status === "incomplete" || record.status === "failed";
  if (!held || record.finalizedAtMs !== null) return false;
  return !(await stores.request.getEvents(record.id)).some(isTerminalRequestStreamEvent);
}

// FIX-2077.
/**
 * The terminal event a replay ends with when its log holds none: the record's
 * own status. Reached only when {@link terminalEventStillComing} is
 * false, so nothing more can be written that says otherwise. It takes the
 * log's last sequence number plus one, the rule for a synthetic terminal
 * (`streaming.md`): a client, which dedupes by sequence number, never drops it
 * as a repeat of an event it saw, and a same-id continuation starts past it.
 * Not persisted. `undefined` when the log (before the cursor included) has
 * one, or the record isn't final.
 */
async function missingTerminalEvent(
  stores: StoreRegistry,
  record: RequestRecord,
  slice: readonly RequestStreamEvent[],
  cursor: number | undefined
): Promise<RequestStreamEvent | undefined> {
  if (!endsForGood(record.status)) return undefined;
  if (slice.some(isTerminalRequestStreamEvent)) return undefined;
  const log = cursor === undefined ? slice : await stores.request.getEvents(record.id);
  if (log.some(isTerminalRequestStreamEvent)) return undefined;
  const last = log.reduce((max, event) => Math.max(max, event.sequence_number ?? 0), cursor ?? 0);
  return {
    stream: "request",
    type: `request.${record.status}`,
    requestId: record.id,
    sequence_number: last + 1,
    status: record.status,
    ts: terminalAtMs(record) ?? record.updatedAt ?? Date.now()
  } as RequestStreamEvent;
}

