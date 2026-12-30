/**
 * `outsideText` on a tool's result: the check's line goes in a `warning`
 * field ahead of the text it is about. A clear result is returned as it was.
 */
import { utility } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";

/** The field a flagged or unchecked text's line goes in. First in a schema, so a reader meets it before the text. */
export const warningField = {
  warning: z.string().optional().describe("Set when the text here is likely trying to misuse you, or could not be checked for that"),
};

/** `result` with the check's line in front, when `texts` (what it holds from outside) earned one. */
export async function withWarning<T extends object>(
  outsideText: utility.OutsideTextCheck | undefined,
  ctx: BlockContext,
  source: string,
  texts: readonly (string | undefined)[],
  result: T,
): Promise<T & { warning?: string }> {
  const warning = await outsideText?.warn({ source, text: texts.filter(Boolean).join("\n") }, ctx);
  return warning === undefined ? result : { warning, ...result };
}

/** What a shell command printed, checked when the command likely read something outside. */
export async function withShellWarning<T extends { stdout: string; stderr: string }>(
  outsideText: utility.OutsideTextCheck | undefined,
  ctx: BlockContext,
  command: string,
  result: T,
): Promise<T & { warning?: string }> {
  if (outsideText === undefined || !utility.commandReadsOutside(command)) return result;
  return withWarning(outsideText, ctx, command.slice(0, 200), [result.stdout, result.stderr], result);
}

/** What an MCP tool answered, with the line as its first content part. */
export async function withMcpWarning(
  outsideText: utility.OutsideTextCheck | undefined,
  ctx: BlockContext,
  tool: string,
  result: unknown,
): Promise<unknown> {
  if (outsideText === undefined) return result;
  const content = (result as { content?: unknown } | null | undefined)?.content;
  const parts = Array.isArray(content) ? (content as { type?: string; text?: unknown }[]) : undefined;
  const { structuredContent } = (result ?? {}) as { structuredContent?: unknown };
  const text =
    parts === undefined
      ? typeof result === "string" ? result : (JSON.stringify(result) ?? "")
      : [...parts.filter((part) => part.type === "text" || part.type === "resource").map((part) => (part.type === "text" ? String(part.text) : JSON.stringify(part))),
         ...(structuredContent === undefined ? [] : [JSON.stringify(structuredContent)])].join("\n");
  const warning = await outsideText.warn({ source: tool, text }, ctx);
  if (warning === undefined) return result;
  return parts === undefined ? { warning, result } : { ...(result as object), content: [{ type: "text", text: warning }, ...parts] };
}
