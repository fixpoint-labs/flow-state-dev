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
 * Not seen: a file a command saved and the run reads later, a command left
 * running in the background or watched with `Monitor`, and a script that
 * reaches outside without naming `gh`, `curl` or `wget`.
 */
import { readFile } from "node:fs/promises";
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
  if (tool.startsWith("mcp__") || tool.startsWith("ReadMcpResource")) return tool;
  if (tool === "Bash" && typeof input?.command === "string" && utility.commandReadsOutside(input.command)) return input.command;
  return undefined;
}

/** What a web search found: its answer also repeats the run's query and the call's id, which aren't from outside. */
function foundBy(answer: unknown): unknown {
  const results = (answer as { results?: unknown } | null)?.results;
  return Array.isArray(results) ? results.map((one) => (one as { content?: unknown } | null)?.content ?? one) : answer;
}

/**
 * The rest of a long command output. Claude Code hands a callback the start of
 * it, and the run the start and a file holding all of it. `undefined` when
 * nothing was cut, `null` when the file can't be read.
 */
async function wholeOutput(answer: unknown): Promise<string | null | undefined> {
  const path = (answer as { persistedOutputPath?: unknown } | null)?.persistedOutputPath;
  return typeof path === "string" ? readFile(path, "utf8").catch(() => null) : undefined;
}

/** The SDK callbacks that check what a run's tools read from outside. */
export function outsideTextHooks(outsideText: utility.OutsideTextCheck, ctx: BlockContext): NonNullable<ClaudeCodeQueryOptions["hooks"]> {
  const check = async (fired: ToolInput): Promise<Record<string, unknown>> => {
    const source = sourceOf(fired.tool_name ?? "", fired.tool_input);
    if (source === undefined) return {};
    const answer = fired.hook_event_name === "PostToolUseFailure" ? fired.error : fired.tool_response;
    const from = { source: source.slice(0, 200) };
    // Only a shell's answer is Claude Code's own; an MCP server could name a clean file.
    const whole = fired.tool_name === "Bash" ? await wholeOutput(answer) : undefined;
    let line: string | undefined;
    if (whole === null) {
      const mark = { verdict: "flagged", reason: "too-long" } as const;
      utility.noteOutsideText(ctx, from, mark);
      line = utility.outsideTextLine(mark);
    } else {
      line = await outsideText.warn({ ...from, text: whole ?? utility.wordsOf(fired.tool_name === "WebSearch" ? foundBy(answer) : answer) }, ctx);
    }
    if (line === undefined) return {};
    // The calls of one step share their added context, so the line names its own.
    const about = source === fired.tool_name ? "" : ` for ${JSON.stringify(from.source)}`;
    return { hookSpecificOutput: { hookEventName: fired.hook_event_name, additionalContext: `About what ${fired.tool_name} just returned${about}. ${line}` } };
  };
  const matcher = [{ timeout: CHECK_TIMEOUT_S, hooks: [check] }];
  return { PostToolUse: matcher, PostToolUseFailure: matcher };
}
