// FIX-3453.
/**
 * Text a coding agent's own tool brought from outside: which tools count, and
 * the line that goes beside it. Claude Code's callbacks and the hook Codex and
 * Cursor start both take the two from here, so the three can't differ on what
 * is checked or on how it is said. Each still finds its own tools' output.
 */
import type { BlockContext } from "../types/block";
import { commandReadsOutside, noteOutsideText, outsideTextLine, type OutsideTextCheck } from "./outside-text-check";

/** The longest source a line or a notice names. */
const SOURCE_CHARS = 200;

/** What nothing checks when an agent's reads aren't checked at all. */
export const ALL_OWN_READS: readonly string[] = ["the web", "MCP tools", "`gh`"];

/** Where a tool's output came from, when the shared rule says it came from outside: an MCP tool, or a command that reaches out. */
export function outsideSourceOf(tool: string, call: { mcp?: boolean; command?: unknown }): string | undefined {
  if (call.mcp === true) return tool;
  return typeof call.command === "string" && commandReadsOutside(call.command) ? call.command : undefined;
}

/**
 * Check what `tool` returned, tell the user when it is flagged or couldn't be
 * checked, and return the text to add beside it; `undefined` for a clear one.
 * A `text` of `null` couldn't be read whole; `withheld` says why there is none
 * to check, when the agent's own hook wasn't given it.
 */
export async function warnBesideTool(
  outsideText: OutsideTextCheck,
  returned: { tool: string; source: string; text: string | null; withheld?: string },
  ctx: BlockContext
): Promise<string | undefined> {
  const from = { source: returned.source.slice(0, SOURCE_CHARS) };
  let line: string | undefined;
  if (returned.withheld !== undefined || returned.text === null) {
    const mark = returned.withheld !== undefined ? ({ verdict: "unchecked", error: returned.withheld } as const) : ({ verdict: "flagged", reason: "too-long" } as const);
    noteOutsideText(ctx, from, mark);
    line = outsideTextLine(mark);
  } else {
    line = await outsideText.warn({ ...from, text: returned.text }, ctx);
  }
  if (line === undefined) return undefined;
  // The calls of one step share their added text, so the line names its own.
  const about = returned.source === returned.tool ? "" : ` for ${JSON.stringify(from.source)}`;
  return `About what ${returned.tool} just returned${about}. ${line}`;
}

/** The line an agent gets at the start of its task about what nothing checks. */
export function uncheckedReadsLine(reads: readonly string[]): string {
  return `Nothing checks what these bring you from outside for attempts to misuse you: ${reads.join(", ")}. ${outsideTextLine()}`;
}
