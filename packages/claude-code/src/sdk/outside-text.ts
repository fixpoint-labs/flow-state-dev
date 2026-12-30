// FIX-3452.
/**
 * `outsideText` on a Claude Code run: what its own tools read from outside is
 * checked, and the check's line goes back as the callback's added context,
 * which Claude Code puts beside the tool's output.
 *
 * Both callbacks are needed: a tool that failed fires only the second, and a
 * command can print a text and then fail. A callback runs with the host's
 * hooks off and on every access level.
 *
 * Not seen: a file a command saved and the run reads later, and a script that
 * reaches outside without naming `gh`, `curl` or `wget`.
 */
import { utility } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { ClaudeCodeQueryOptions } from "./types";

type ToolInput = {
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: { command?: unknown; url?: unknown; query?: unknown } | null;
  tool_response?: unknown;
  error?: unknown;
};

/** How long Claude Code waits for a check, in seconds: past it the text would be read with no line. */
const CHECK_TIMEOUT_S = 600;

/** Where a tool's output came from, when it came from outside; `undefined` for one the check leaves alone. */
function sourceOf(tool: string, input: ToolInput["tool_input"]): string | undefined {
  if (tool === "WebFetch") return typeof input?.url === "string" ? input.url : tool;
  if (tool === "WebSearch") return typeof input?.query === "string" ? `${tool}: ${input.query}` : tool;
  if (tool.startsWith("mcp__") || tool === "ReadMcpResourceTool") return tool;
  if (tool === "Bash" && typeof input?.command === "string" && utility.commandReadsOutside(input.command)) return input.command;
  return undefined;
}

/** What a tool answered, as text: a picture or a recording is left out. */
function textOf(answer: unknown): string {
  if (typeof answer === "string") return answer;
  const media = (value: unknown) => ["image", "audio"].includes((value as { type?: string } | null)?.type ?? "");
  return JSON.stringify(answer, (_key, value: unknown) => (media(value) ? undefined : value)) ?? "";
}

/** The SDK callbacks that check what a run's tools read from outside. */
export function outsideTextHooks(outsideText: utility.OutsideTextCheck, ctx: BlockContext): NonNullable<ClaudeCodeQueryOptions["hooks"]> {
  const check = async (fired: ToolInput): Promise<Record<string, unknown>> => {
    const source = sourceOf(fired.tool_name ?? "", fired.tool_input);
    if (source === undefined) return {};
    const text = textOf(fired.hook_event_name === "PostToolUseFailure" ? fired.error : fired.tool_response);
    const line = await outsideText.warn({ source: source.slice(0, 200), text }, ctx);
    if (line === undefined) return {};
    return { hookSpecificOutput: { hookEventName: fired.hook_event_name, additionalContext: `About what ${fired.tool_name} just returned. ${line}` } };
  };
  const matcher = [{ timeout: CHECK_TIMEOUT_S, hooks: [check] }];
  return { PostToolUse: matcher, PostToolUseFailure: matcher };
}
