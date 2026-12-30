/**
 * Streaming event encoding utilities for SSE transport.
 */
import type { StreamEvent } from "@flow-state-dev/core/items";
import { serializeSSEFrame } from "./sse";
import { createStreamEnvelope } from "./types";

/**
 * Builds a stable stream event id for request-scoped events.
 */
export function createRequestEventId(
  requestId: string,
  sequenceNumber: number
): string {
  return `${requestId}:${sequenceNumber}`;
}

/**
 * Encodes a stream event as a single SSE frame.
 */
export function encodeStreamEvent(event: StreamEvent): string {
  const envelope = createStreamEnvelope(event, createRequestEventId(event.requestId, event.sequence_number));

  return serializeSSEFrame({
    id: envelope.id,
    event: envelope.event.type,
    data: envelope.event
  });
}
