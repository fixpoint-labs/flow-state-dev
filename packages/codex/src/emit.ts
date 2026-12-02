/**
 * Emission: drives `ctx.response.emit` from {@link CodexTranslatedEvent}s.
 *
 * Each translated event becomes canonical FSD item lifecycle emissions, with
 * base fields derived from `_blockIdentity` and a fresh `itemIndex` per item —
 * the shape `claude-code/sdk/emit.ts` established and the item contract in
 * `docs/architecture/items.md` describes.
 *
 * Thinner than the Claude Code emitter by three whole concerns, and the reason
 * is the wire rather than a scope cut: Codex streams WHOLE items, so there are
 * no content deltas to coalesce; it spawns no sub-agents, so there are no
 * containers to nest; and it reports no partial messages, so there is no open
 * streaming item to close at a turn boundary. What remains is the open/settle
 * pair for tool calls, which is the only correlation Codex's stream has.
 */
import {
  closeHarnessToolItems,
  emitHarnessError,
  HARNESS_ITEM_VISIBILITY,
  harnessItemBase,
  harnessItemProvenance,
  openHarnessToolItem,
  settleHarnessToolItem,
  type HarnessOpenTool,
} from "@flow-state-dev/core/harness";
import type { ItemProvenance } from "@flow-state-dev/core/items";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { CodexTranslatedEvent } from "./types";

/**
 * Emission bookkeeping for one run: the `tool_output` items opened by a call
 * and awaiting their result, and the run's last assistant text.
 *
 * Deliberately NOT tracking the distinct tool names a run used, as the Claude
 * Code emitter does. That sibling puts them on its handle, but nothing in this
 * repository reads the field, and nothing in the neutral contract does — a
 * manager settles a run on `status`, `outcome`, `sessionId`, `usage` and `cost`.
 * Accumulating it here to match the sibling would mean either a list nobody
 * reads, or inventing a consumer to justify writing it.
 */
export interface EmitState {
  /**
   * An open tool keeps the `itemIndex` it was added with. `getItemCount()`
   * counts items by id, and settling an item the stream already has does not
   * grow it — so re-reading the count on completion would hand the settled
   * item the index the NEXT item is about to get, and two items would share
   * one.
   */
  readonly openTools: Map<string, HarnessOpenTool>;
  /** The last completed assistant message — the run's `finalMessage`. */
  finalMessage: string | null;
}

/** Create a fresh {@link EmitState} for one run. */
export function createEmitState(): EmitState {
  return { openTools: new Map(), finalMessage: null };
}

/**
 * Apply one {@link CodexTranslatedEvent} to the response stream, mutating `state`.
 *
 * The events that carry data to the HANDLE rather than to the stream —
 * `thread_started`, `turn_completed`, `turn_failed` — are no-ops here; the
 * block reads them off the same translated event.
 */
export async function emitTranslatedEvent(
  event: CodexTranslatedEvent,
  ctx: BlockContext,
  state: EmitState,
  blockName: string,
): Promise<void> {
  const provenance = harnessItemProvenance(ctx, blockName);
  switch (event.kind) {
    case "message":
      return emitText(event.text, "message", ctx, state, provenance);
    case "reasoning":
      return emitText(event.text, "reasoning", ctx, state, provenance);
    case "tool_call":
      return openHarnessToolItem(ctx, state.openTools, {
        provenance,
        blockName,
        callId: event.callId,
        name: event.name,
        arguments: event.arguments,
      });
    case "tool_result":
      return settleHarnessToolItem(ctx, state.openTools, {
        provenance,
        blockName,
        callId: event.callId,
        output: event.output,
        ...(event.isError ? { error: stringifyOutput(event.output) } : {}),
        orphan: { name: event.name, arguments: event.arguments },
      });
    case "status":
    case "stream_error":
      ctx.emit.status(event.message);
      return;
    case "notice":
      // Kept in the request record, as a status note rather than an error item.
      ctx.emit.status(event.message, { transient: false });
      return;
    case "error":
      return emitHarnessError(ctx, provenance, event);
    case "thread_started":
    case "turn_completed":
    case "turn_failed":
    case "plan_list":
      return;
  }
}

/**
 * Emit a complete message or reasoning item: added(in_progress) → content.added
 * → content.done → item.done(completed). Codex carries whole items, so there is
 * never a partially-accumulated one to reconcile with.
 */
async function emitText(
  text: string,
  kind: "message" | "reasoning",
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
): Promise<void> {
  const base = harnessItemBase(ctx, provenance, kind === "message" ? "msg" : "reason");
  const partType = kind === "message" ? ("output_text" as const) : ("reasoning_text" as const);
  const body = (partText: string) =>
    kind === "message"
      ? { role: "assistant" as const, content: [{ type: partType, text: partText }] }
      : { summary: [{ type: partType, text: partText }] };
  const inProgress = {
    ...base,
    type: kind,
    status: "in_progress" as const,
    itemVisibility: HARNESS_ITEM_VISIBILITY,
    ...body(""),
  };
  await ctx.response.emit({ type: "item.added", item: inProgress });
  await ctx.response.emit({
    type: "content.added",
    itemId: base.id,
    contentIndex: 0,
    content: { type: partType, text: "" },
  });
  await ctx.response.emit({
    type: "content.done",
    itemId: base.id,
    contentIndex: 0,
    content: { type: partType, text },
  });
  await ctx.response.emit({
    type: "item.done",
    item: { ...inProgress, status: "completed", ...body(text) },
  });
  if (kind === "message") state.finalMessage = text;
}

/**
 * Close anything still open when the stream ends — a tool call whose result
 * never arrived because the turn failed, the deadline fired, or the CLI died.
 * Left open, it would render as a call still running long after the run ended.
 */
export async function finalizeOpenItems(
  ctx: BlockContext,
  state: EmitState,
  blockName: string,
): Promise<void> {
  await closeHarnessToolItems(ctx, state.openTools, blockName);
}

/** A tool result's payload as a message string, without throwing on a cycle. */
function stringifyOutput(output: unknown): string {
  if (typeof output === "string") return output;
  try {
    return JSON.stringify(output) ?? String(output);
  } catch {
    return String(output);
  }
}
