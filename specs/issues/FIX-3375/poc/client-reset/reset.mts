// Throwaway POC for FIX-3375: can an existing event withdraw streamed text in the client?
// Run: cd packages/client && npx tsx ../../specs/issues/FIX-3375/poc/client-reset/reset.mts
// Replays the events a withdrawn attempt would produce into the client's request store:
// a message streams "partial ", then `content.added` re-places part 0 with the text kept
// (""), then the retried attempt streams "Final answer.". Deltas are buffered and flushed
// the way a frame-batched reader does, in two timings.
import { createRequestStreamStore } from "../../../../../packages/client/src/stream-client/request-stream-store.ts";

const item = { id: "m1", type: "message", role: "assistant", status: "in_progress", itemIndex: 0,
  requestId: "r", provenance: {}, ts: 1, content: [{ type: "output_text", text: "" }] } as any;
const text = (s: any) => s.getSorted()[0].content[0].text;

// 1. Flush after every event (no batching).
{
  const s = createRequestStreamStore(); s.upsert(item);
  s.accumulateDelta("m1", 0, "partial "); s.flushDeltas();
  s.applyContentAdded("m1", 0, { type: "output_text", text: "" } as any);
  s.accumulateDelta("m1", 0, "Final answer."); s.flushDeltas();
  console.log("flush per event:     ", JSON.stringify(text(s)));
}
// 2. The partial delta and the reset land in the same frame: the delta is still queued
//    when content.added arrives, and the frame's flush runs after both.
{
  const s = createRequestStreamStore(); s.upsert(item);
  s.accumulateDelta("m1", 0, "partial ");
  s.applyContentAdded("m1", 0, { type: "output_text", text: "" } as any);
  s.flushDeltas();
  s.accumulateDelta("m1", 0, "Final answer."); s.flushDeltas();
  console.log("same frame (today):  ", JSON.stringify(text(s)), "  <- stale 'partial' comes back if content.added keeps queued deltas");
}
