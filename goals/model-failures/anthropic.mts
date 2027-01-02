/**
 * The model-failures goals' Anthropic stream, spoken on `lib/scripted-model.mts`'s
 * server through its raw SSE events: what `@ai-sdk/anthropic` reads from
 * `/v1/messages`. A reply ends one of three ways, as a provider ends it: whole
 * (`message_stop` after a `stop_reason`), stopped short (`max_tokens`, or
 * `refusal` for the content filter), or cut, where the response closes after
 * a text delta with no stop event and no error.
 */
import type { Say } from "../lib/scripted-model.mts";

/** How a reply ends: a provider's `stop_reason`, or `cut` for a closed stream. */
export type Ending = "end_turn" | "max_tokens" | "refusal" | "tool_use" | "cut";

/** One Anthropic message, its text in pieces, then its ending. A tool call goes before the ending. */
export async function anthropicReply(
  say: Say,
  model: string,
  pieces: string[],
  ending: Ending,
  tool?: { id: string; name: string; input: string }
): Promise<void> {
  say.raw({
    type: "message_start",
    message: { id: "msg_goal", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } },
  });
  let index = 0;
  if (pieces.length > 0) {
    say.raw({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
    for (const text of pieces) {
      say.raw({ type: "content_block_delta", index, delta: { type: "text_delta", text } });
      await say.wait(40);
    }
    if (ending === "cut") return say.end();
    say.raw({ type: "content_block_stop", index });
    index += 1;
  }
  if (tool !== undefined) {
    say.raw({ type: "content_block_start", index, content_block: { type: "tool_use", id: tool.id, name: tool.name, input: {} } });
    say.raw({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: tool.input } });
    say.raw({ type: "content_block_stop", index });
  }
  if (ending === "cut") return say.end();
  say.raw({ type: "message_delta", delta: { stop_reason: ending, stop_sequence: null }, usage: { output_tokens: 1 } });
  say.raw({ type: "message_stop" });
  say.end();
}
