import { describe, expect, it } from "vitest";
import { createPlainTextRenderer } from "../src/chat/render";
import type { RequestStreamEventWithId } from "@flow-state-dev/engine/host";
import type { FlowActionTarget } from "../src/chat/targets";

/** Collects everything written, so assertions run against the full transcript. */
function sink() {
  let buf = "";
  const stream = { write: (chunk: string) => ((buf += chunk), true) } as unknown as NodeJS.WritableStream;
  return { stream, text: () => buf };
}

const target: FlowActionTarget = { flowKind: "hello-chat", actionName: "chat" };

// Minimal event builders — only the fields the renderer reads.
const added = (item: unknown): RequestStreamEventWithId => ({ type: "item.added", item } as any);
const done = (item: unknown): RequestStreamEventWithId => ({ type: "item.done", item } as any);
const delta = (itemId: string, text: string): RequestStreamEventWithId =>
  ({ type: "content.delta", itemId, contentIndex: 0, delta: text } as any);

describe("createPlainTextRenderer", () => {
  it("streams assistant message text verbatim from content.delta", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onTurnStart(target);
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(delta("m1", "Hello, "));
    r.onEvent(delta("m1", "Ada."));
    r.onTurnEnd({ success: true, durationMs: 5, aborted: false });
    expect(text()).toBe("Hello, Ada.\n");
  });

  // FIX-3375: a model step that starts again takes its text back with a
  // second content.added. A terminal can't take printed text back, so the
  // half line ends, a note says why, and the new answer starts on its own line.
  it("ends the half line and notes the retry when a streamed part is re-placed", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    const reset = { type: "content.added", itemId: "m1", contentIndex: 0, content: { type: "output_text", text: "" } } as any;
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(reset);
    r.onEvent(delta("m1", "half an"));
    r.onEvent(reset);
    r.onEvent(delta("m1", "Final answer."));
    r.onTurnEnd({ success: true, durationMs: 5, aborted: false });
    expect(text()).toBe("half an\n· retrying: the model's answer restarted\nFinal answer.\n");
  });

  it("does not stream reasoning content", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "r1", type: "reasoning", content: [] }));
    r.onEvent(delta("r1", "thinking hard"));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("");
  });

  it("suppresses the user-message echo", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "u1", type: "message", role: "user", content: [] }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("");
  });

  it("prints a one-liner for a tool call and closes any streamed line first", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(delta("m1", "let me search"));
    r.onEvent(added({ id: "t1", type: "tool_output", blockName: "search", toolCall: { callId: "c1", name: "search-web" }, output: null }));
    r.onTurnEnd({ success: true, durationMs: 9, aborted: false });
    expect(text()).toBe("let me search\n· tool call: search-web\n");
  });

  it("prints a persistent (non-transient) status as its own line", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "s1", type: "status", message: "Request was stopped." }));
    r.onTurnEnd({ success: false, durationMs: 3, aborted: true });
    expect(text()).toBe("· status: Request was stopped.\n(interrupted)\n");
  });

  it("never prints a blank-message status, transient or not", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream, { isTTY: true });
    r.onEvent(added({ id: "s1", type: "status", message: "", transient: true }));
    r.onEvent(added({ id: "s2", type: "status", message: "", transient: false }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("");
  });

  it("suppresses transient in-flight status pings entirely outside a TTY", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream); // isTTY defaults to false
    r.onEvent(added({ id: "s1", type: "status", message: "Running search-web...", transient: true }));
    r.onEvent(added({ id: "s2", type: "status", message: "Synthesizing findings...", transient: true }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("");
  });

  it("redraws a single live status line for transient pings in a TTY, never accumulating", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream, { isTTY: true });
    r.onEvent(added({ id: "s1", type: "status", message: "Running search-web...", transient: true }));
    r.onEvent(added({ id: "s2", type: "status", message: "Synthesizing findings...", transient: true }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    // Second ping clears the first (\r + spaces the width of the first + \r) before
    // writing itself; turn end clears the second the same way. No line ever prints.
    expect(text()).toBe(
      "Running search-web..." +
      `\r${" ".repeat("Running search-web...".length)}\r` +
      "Synthesizing findings..." +
      `\r${" ".repeat("Synthesizing findings...".length)}\r`
    );
    expect(text()).not.toContain("· status:");
  });

  it("clears a live status line before real content prints, so they never interleave", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream, { isTTY: true });
    r.onEvent(added({ id: "s1", type: "status", message: "Thinking...", transient: true }));
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(delta("m1", "Hi!"));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe(
      "Thinking..." + `\r${" ".repeat("Thinking...".length)}\r` + "Hi!\n"
    );
  });

  it("prints system lines on their own line, closing a mid-stream line", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(delta("m1", "partial"));
    r.onSystem("No default target — pick one with /use <flow>.");
    expect(text()).toBe("partial\nNo default target — pick one with /use <flow>.\n");
  });

  it("does not re-print streamed assistant text when item.done arrives", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(delta("m1", "reply 0"));
    // Final item.done carries the full content; must not double-print it.
    r.onEvent(done({ id: "m1", type: "message", role: "assistant", content: [{ type: "output_text", text: "reply 0" }] }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("reply 0\n");
  });

  it("prints assistant text from item.done when a non-streaming provider sends no deltas", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onEvent(done({ id: "m1", type: "message", role: "assistant", content: [{ type: "output_text", text: "whole reply" }] }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("whole reply\n");
  });

  it("clears item tracking between turns so a stale id does not stream", () => {
    const { stream, text } = sink();
    const r = createPlainTextRenderer(stream);
    r.onEvent(added({ id: "m1", type: "message", role: "assistant", content: [] }));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    // Same id, new turn, but item.added not replayed → not treated as a message.
    r.onEvent(delta("m1", "leak?"));
    r.onTurnEnd({ success: true, durationMs: 1, aborted: false });
    expect(text()).toBe("");
  });
});
