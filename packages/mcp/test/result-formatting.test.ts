/**
 * How a finished action becomes the text of an MCP tool result: the action's
 * own output first, then the newest message or block output, then "".
 */
import { describe, it, expect } from "vitest";
import type { ExecutionResult } from "@flow-state-dev/engine/host";
import { FlowError } from "@flow-state-dev/core";
import { toolResultFromExecution } from "../src";

type Item = ExecutionResult["items"][number];

function result(items: Item[], output?: unknown): ExecutionResult {
  return { output, items, durationMs: 0 };
}

const message = (text: string): Item =>
  ({
    id: "msg-1",
    type: "message",
    role: "assistant",
    status: "completed",
    content: [
      { type: "output_text", text: `${text} ` },
      { type: "reasoning_text", text: "hidden" },
      { type: "output_text", text: "done." },
    ],
  }) as Item;

describe("a tool result's text", () => {
  // An action that answers in a message and returns nothing must still hand the calling model that answer.
  it("is the last message's text when the action returned no output", () => {
    expect(toolResultFromExecution(result([message("The answer is 42.")])).content[0]!.text).toBe(
      "The answer is 42. done.",
    );
  });

  it("passes over a message with no text to an older block's output", () => {
    const trace = { id: "t-1", type: "block_trace", status: "completed", output: { total: 3 } } as unknown as Item;
    const silent = { ...(message("x") as object), content: [] } as unknown as Item;
    expect(toolResultFromExecution(result([trace, silent])).content[0]!.text).toBe('{"total":3}');
  });

  it("is the action's output when it returned one", () => {
    expect(toolResultFromExecution(result([message("ignored")], { ok: true })).content[0]!.text).toBe('{"ok":true}');
  });

  it("is empty when nothing renders", () => {
    expect(toolResultFromExecution(result([])).content[0]!.text).toBe("");
  });

  // The calling model reads the failure as text, and `isError` tells it the call failed rather than answered.
  it("is the error's message, marked as an error, when the action failed", () => {
    const failed = { ...result([message("ignored")], { ok: true }), error: new FlowError("Lookup failed: no such order") };
    expect(toolResultFromExecution(failed)).toEqual({
      content: [{ type: "text", text: "Lookup failed: no such order" }],
      isError: true,
    });
  });
});
