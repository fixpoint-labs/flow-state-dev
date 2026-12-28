/**
 * `fsdev run`'s NDJSON line for `content.added` (FIX-3375). A model step
 * that starts again re-places its part, so a reader that joins
 * `content_delta` lines must be able to start that part over.
 */
import { describe, expect, it } from "vitest";
import type { RequestStreamEventWithId } from "@flow-state-dev/engine/host";
import { mapStreamEventToNdjson } from "../src/commands/run";

describe("fsdev run — content_added line", () => {
  it("maps content.added to a content_added line carrying the part", () => {
    const event = {
      type: "content.added",
      itemId: "msg_1",
      contentIndex: 0,
      content: { type: "output_text", text: "One." }
    } as unknown as RequestStreamEventWithId;
    expect(mapStreamEventToNdjson(event)).toEqual({
      type: "content_added",
      itemId: "msg_1",
      contentIndex: 0,
      content: { type: "output_text", text: "One." }
    });
  });

  it("lets a reader that joins content_delta lines show only the new answer", () => {
    const events = [
      { type: "content.added", itemId: "m", contentIndex: 0, content: { type: "output_text", text: "" } },
      { type: "content.delta", itemId: "m", contentIndex: 0, delta: "half an" },
      { type: "content.added", itemId: "m", contentIndex: 0, content: { type: "output_text", text: "" } },
      { type: "content.delta", itemId: "m", contentIndex: 0, delta: "Final answer." }
    ] as unknown as RequestStreamEventWithId[];
    let text = "";
    for (const line of events.map(mapStreamEventToNdjson)) {
      if (line?.type === "content_added") text = (line.content as { text?: string }).text ?? "";
      else if (line?.type === "content_delta") text += line.delta;
    }
    expect(text).toBe("Final answer.");
  });
});
