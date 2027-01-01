/**
 * Emission layer: drives `ctx.response.emit` from {@link TranslatedEvent}s.
 *
 * Each translated event becomes canonical item lifecycle emissions built with
 * core's harness item helpers; `translate.ts` holds the pure interpretation.
 * Sub-agents surface as containers whose items nest via `ownedBy`; tools
 * surface as `tool_output` items correlated by SDK tool-use id.
 */
import {
  appendHarnessText,
  closeHarnessTextItem,
  closeHarnessToolItems,
  emitHarnessError,
  harnessItemBase,
  harnessItemFields,
  harnessItemProvenance,
  harnessToolErrorText,
  openHarnessTextItem,
  openHarnessToolItem,
  settleHarnessToolItem,
  type HarnessOpenText,
  type HarnessOpenTool,
} from "@flow-state-dev/core/harness";
import type { ItemProvenance } from "@flow-state-dev/core/items";
import { itemScope, type BlockContext } from "@flow-state-dev/core/types";
import type { TranslatedEvent } from "./types";

/**
 * Streaming bookkeeping for the emit pass: the item being accumulated from
 * deltas, and the open tool and sub-agent items.
 */
export interface EmitState {
  /** The in-progress streamed message and its text so far, if any; its close keeps the index and owner it opened with. */
  message: HarnessOpenText | null;
  /** The in-progress streamed reasoning and its text so far, if any; its close keeps the index and owner it opened with. */
  reasoning: HarnessOpenText | null;
  /** Open tool_output items keyed by SDK tool-use callId. */
  readonly openTools: Map<string, HarnessOpenTool>;
  /**
   * Open sub-agent containers keyed by sub-agent callId, with the synthetic
   * `blockInstanceId` inner items set `ownedBy` to, and the fields the close
   * must preserve.
   */
  readonly openSubagents: Map<
    string,
    { itemId: string; itemIndex: number; instanceId: string; name: string; label: string; startedAt: number }
  >;
  /** Distinct SDK tool names observed, in first-seen order. */
  readonly toolsObserved: string[];
  /** Last completed assistant message text (whole or coalesced delta). */
  finalMessage: string | null;
}

/** Create a fresh {@link EmitState} for one run. */
export function createEmitState(): EmitState {
  return {
    message: null,
    reasoning: null,
    openTools: new Map<string, HarnessOpenTool>(),
    openSubagents: new Map<
      string,
      { itemId: string; itemIndex: number; instanceId: string; name: string; label: string; startedAt: number }
    >(),
    toolsObserved: [],
    finalMessage: null,
  };
}

/**
 * Resolve an item's `ownedBy`: the open sub-agent container for
 * `parentCallId`, else the container this run sits in
 * (`docs/architecture/streaming.md` → "Container Ownership").
 */
function resolveOwnedBy(
  ctx: BlockContext,
  state: EmitState,
  parentCallId: string | undefined,
): string | undefined {
  const subAgentOwner =
    parentCallId === undefined ? undefined : state.openSubagents.get(parentCallId)?.instanceId;
  return subAgentOwner ?? itemScope(ctx).ownedBy;
}

/** Apply one {@link TranslatedEvent} to the response stream, mutating `state`. */
export async function emitTranslatedEvent(
  event: TranslatedEvent,
  ctx: BlockContext,
  state: EmitState,
  blockName: string,
): Promise<void> {
  const provenance = harnessItemProvenance(ctx, blockName);
  switch (event.kind) {
    case "message_delta":
      return emitMessageDelta(event.text, ctx, state, provenance, event.parentCallId);
    case "message_complete":
      return emitTextComplete("message", event.text, ctx, state, provenance, event.parentCallId);
    case "reasoning_delta":
      return emitReasoningDelta(event.text, ctx, state, provenance, event.parentCallId);
    case "reasoning_complete":
      return emitTextComplete("reasoning", event.text, ctx, state, provenance, event.parentCallId);
    case "tool_call":
      return emitToolCall(event, ctx, state, provenance, blockName);
    case "tool_result":
      return emitToolResult(event, ctx, state, provenance, blockName);
    case "subagent_open":
      return emitSubagentOpen(event, ctx, state, provenance);
    case "subagent_close":
      return emitSubagentClose(event, ctx, state, blockName);
    case "status":
      ctx.emit.status(event.message);
      return;
    case "error":
      return emitHarnessError(ctx, provenance, event);
    case "result":
      // Mutates the handle, not the stream; the agent block handles it.
      return;
    case "declined":
      // A durable line, so the stream never leaves Claude Code's "the user doesn't want" as the only word.
      ctx.emit.status(`Declined ${event.name}: ${event.by}.`, { transient: false });
      return;
    case "file_op_observed":
    case "plan_item_observed":
    case "work_gap_observed":
      // For the work recorder; the tool activity is already on the stream.
      return;
  }
}

/** Open (lazily) the streamed message item and push one text delta. */
async function emitMessageDelta(
  text: string,
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
  parentCallId: string | undefined,
): Promise<void> {
  if (state.message === null) {
    // A reasoning item streaming before the first text closes here.
    await closeStreamingReasoning(ctx, state);
    state.message = await openHarnessTextItem(ctx, provenance, "message", resolveOwnedBy(ctx, state, parentCallId));
  }
  await appendHarnessText(ctx, state.message, text);
}

/**
 * Close any open streaming message/reasoning items. With partials on, the whole
 * `assistant` message is the turn boundary; without this a later turn's deltas
 * would append to the prior turn's item.
 */
export async function closeStreamingItems(
  ctx: BlockContext,
  state: EmitState,
): Promise<void> {
  await closeStreamingMessage(ctx, state);
  await closeStreamingReasoning(ctx, state);
}

/** Finalize the streamed message item (called at end of an assistant turn). */
async function closeStreamingMessage(ctx: BlockContext, state: EmitState): Promise<void> {
  const open = state.message;
  if (open === null) return;
  await closeHarnessTextItem(ctx, open);
  state.finalMessage = open.text;
  state.message = null;
}

/**
 * Emit a complete message or reasoning item in the whole-message (non-partial)
 * path: added(in_progress) → content.added → content.done → item.done(completed).
 * A message is also recorded as the run's final message.
 */
async function emitTextComplete(
  kind: "message" | "reasoning",
  text: string,
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
  parentCallId: string | undefined,
): Promise<void> {
  const open = await openHarnessTextItem(ctx, provenance, kind, resolveOwnedBy(ctx, state, parentCallId));
  await closeHarnessTextItem(ctx, { ...open, text });
  if (kind === "message") state.finalMessage = text;
}

/** Open (lazily) the streamed reasoning item and push one text delta. */
async function emitReasoningDelta(
  text: string,
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
  parentCallId: string | undefined,
): Promise<void> {
  state.reasoning ??= await openHarnessTextItem(ctx, provenance, "reasoning", resolveOwnedBy(ctx, state, parentCallId));
  await appendHarnessText(ctx, state.reasoning, text);
}

/** Finalize the streamed reasoning item, if one is open. */
async function closeStreamingReasoning(ctx: BlockContext, state: EmitState): Promise<void> {
  if (state.reasoning === null) return;
  await closeHarnessTextItem(ctx, state.reasoning);
  state.reasoning = null;
}

/** Open a `tool_output` item (in_progress) on a tool call, under the sub-agent it came from. */
async function emitToolCall(
  event: Extract<TranslatedEvent, { kind: "tool_call" }>,
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
  blockName: string,
): Promise<void> {
  // A message streaming before a tool call closes here so order is correct.
  await closeStreamingMessage(ctx, state);
  await closeStreamingReasoning(ctx, state);
  if (!state.toolsObserved.includes(event.name)) state.toolsObserved.push(event.name);
  const ownedBy = resolveOwnedBy(ctx, state, event.parentCallId);
  await openHarnessToolItem(ctx, state.openTools, {
    provenance,
    blockName,
    callId: event.callId,
    name: event.name,
    arguments: event.arguments,
    ...(ownedBy !== undefined ? { ownedBy } : {}),
  });
}

/**
 * Complete the open `tool_output` item when its result arrives. A result whose
 * call was never seen (e.g. partial-message gaps) is a self-contained item
 * named for this block, rather than a dropped result.
 */
async function emitToolResult(
  event: Extract<TranslatedEvent, { kind: "tool_result" }>,
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
  blockName: string,
): Promise<void> {
  const ownedBy = resolveOwnedBy(ctx, state, event.parentCallId);
  await settleHarnessToolItem(ctx, state.openTools, {
    provenance,
    blockName,
    callId: event.callId,
    output: event.output,
    isError: event.isError,
    ...(ownedBy !== undefined ? { ownedBy } : {}),
    orphan: { name: blockName, arguments: "{}" },
  });
}

/** Open a container item for a spawned sub-agent. */
async function emitSubagentOpen(
  event: Extract<TranslatedEvent, { kind: "subagent_open" }>,
  ctx: BlockContext,
  state: EmitState,
  provenance: ItemProvenance,
): Promise<void> {
  await closeStreamingMessage(ctx, state);
  await closeStreamingReasoning(ctx, state);
  // A distinct `blockInstanceId` per sub-agent: the handler's own is shared, and
  // the ownership filter keys off it.
  const instanceId = `${provenance.blockInstanceId}:subagent:${event.callId}`;
  const base = harnessItemBase(ctx, { ...provenance, blockInstanceId: instanceId }, "container");
  const label = `Sub-agent: ${event.name}`;
  const startedAt = Date.now();
  // The container carries the OUTER owner; items inside carry its id.
  const item = {
    ...base,
    type: "container" as const,
    status: "in_progress" as const,
    blockName: event.name,
    label,
    startedAt,
  };
  await ctx.response.emit({ type: "item.added", item });
  state.openSubagents.set(event.callId, { itemId: base.id, itemIndex: base.itemIndex, instanceId, name: event.name, label, startedAt });
}

/** Close the container item for a sub-agent when it returns. */
async function emitSubagentClose(
  event: Extract<TranslatedEvent, { kind: "subagent_close" }>,
  ctx: BlockContext,
  state: EmitState,
  blockName: string,
): Promise<void> {
  const open = state.openSubagents.get(event.callId);
  if (open === undefined) return;
  await ctx.response.emit({
    type: "item.done",
    item: {
      id: open.itemId,
      type: "container",
      status: event.isError ? "failed" : "completed",
      ...harnessItemFields(ctx, { ...harnessItemProvenance(ctx, blockName), blockInstanceId: open.instanceId }, undefined, open.itemIndex),
      blockName: open.name,
      label: open.label,
      startedAt: open.startedAt,
      completedAt: Date.now(),
      ...(event.isError ? { error: { message: harnessToolErrorText(event.output) } } : {}),
    },
  });
  state.openSubagents.delete(event.callId);
}

/**
 * Close any items still open at stream end: finalize a streaming message /
 * reasoning, mark open tools `incomplete`, and close open sub-agent containers
 * defensively. Called once by the agent block after the message loop.
 */
export async function finalizeOpenItems(
  ctx: BlockContext,
  state: EmitState,
  blockName: string,
): Promise<void> {
  await closeStreamingMessage(ctx, state);
  await closeStreamingReasoning(ctx, state);

  await closeHarnessToolItems(ctx, state.openTools, blockName);

  for (const [, open] of state.openSubagents) {
    await ctx.response.emit({
      type: "item.done",
      item: {
        id: open.itemId,
        type: "container",
        status: "incomplete",
        ...harnessItemFields(ctx, { ...harnessItemProvenance(ctx, blockName), blockInstanceId: open.instanceId }, undefined, open.itemIndex),
        blockName: open.name,
        label: open.label,
        startedAt: open.startedAt,
        completedAt: Date.now(),
      },
    });
  }
  state.openSubagents.clear();
}
