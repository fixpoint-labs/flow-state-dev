/**
 * The item scaffolding every harness emitter shares: the run-stable
 * provenance, the base fields each item carries, the `message` / `reasoning`
 * text cycle (open, append, close), the `tool_output` open / settle / close
 * cycle and the error item, built one way so every harness's items look alike
 * in the stream.
 *
 * An item opened here carries its `itemIndex` forward to whatever closes it.
 * `getItemCount()` counts items by id, and closing an item the stream already
 * has does not grow it, so a close that re-read the count would take the index
 * the NEXT item is about to get, and two items would share one.
 */
import type { ItemProvenance } from "@flow-state-dev/contracts/items";
import { itemScope, type BlockContext } from "../types/block";

/** The visibility of a harness's conversational items: shown to the client and kept in history. */
export const HARNESS_ITEM_VISIBILITY = { client: true, history: true } as const;

/** A harness run's provenance, from the block context's identity, falling back to `blockName`. */
export function harnessItemProvenance(ctx: BlockContext, blockName: string): ItemProvenance {
  const identity = ctx._blockIdentity;
  return {
    blockName: identity?.blockName ?? blockName,
    blockInstanceId: identity?.blockInstanceId ?? blockName,
    parentBlockInstanceId: identity?.parentBlockInstanceId,
    phase: identity?.phase ?? "main",
  };
}

/** A unique item id with a kind-specific prefix: `item_<kind>_<ms>_<hex>`. */
export function mintHarnessItemId(kind: string): string {
  return `item_${kind}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

/**
 * The fields every harness item carries besides its id: the request, the
 * `itemIndex` (`keptIndex` when closing an item, else a fresh one), the
 * provenance, a timestamp, and the task and owner {@link itemScope} returns.
 * `ownedBy`, when passed, replaces the runtime owner.
 */
export function harnessItemFields(ctx: BlockContext, provenance: ItemProvenance, ownedBy?: string, keptIndex?: number) {
  return {
    requestId: ctx.request.identity.id,
    itemIndex: keptIndex ?? ctx.response.getItemCount(),
    provenance,
    ts: Date.now(),
    ...itemScope(ctx),
    ...(ownedBy !== undefined ? { ownedBy } : {}),
  };
}

/** The base of a newly opened item: a fresh id ({@link mintHarnessItemId}) and {@link harnessItemFields}. */
export function harnessItemBase(ctx: BlockContext, provenance: ItemProvenance, kind: string, ownedBy?: string) {
  return { id: mintHarnessItemId(kind), ...harnessItemFields(ctx, provenance, ownedBy) };
}

/** A `message` (assistant) or `reasoning` item, opened and taking text. */
export interface HarnessOpenText {
  kind: "message" | "reasoning";
  /** The in-progress item's id and fields as added, which its close keeps (`itemIndex`, owner, provenance). */
  base: ReturnType<typeof harnessItemBase>;
  /** The text taken so far. */
  text: string;
}

/** A text item in one state: a message's `content`, or a reasoning item's `summary`. */
function textItem(open: Pick<HarnessOpenText, "kind" | "base">, status: "in_progress" | "completed" | "incomplete", text: string) {
  const common = { ...open.base, status, itemVisibility: HARNESS_ITEM_VISIBILITY };
  return open.kind === "message"
    ? { ...common, type: "message" as const, role: "assistant" as const, content: [{ type: "output_text" as const, text }] }
    : { ...common, type: "reasoning" as const, summary: [{ type: "reasoning_text" as const, text }] };
}

const textPartType = (kind: HarnessOpenText["kind"]) => (kind === "message" ? ("output_text" as const) : ("reasoning_text" as const));

/** Open an in-progress text item (`item.added`, then an empty `content.added`); `ownedBy`, when passed, replaces the runtime owner. */
export async function openHarnessTextItem(
  ctx: BlockContext,
  provenance: ItemProvenance,
  kind: HarnessOpenText["kind"],
  ownedBy?: string,
): Promise<HarnessOpenText> {
  const open: HarnessOpenText = { kind, base: harnessItemBase(ctx, provenance, kind === "message" ? "msg" : "reason", ownedBy), text: "" };
  await ctx.response.emit({ type: "item.added", item: textItem(open, "in_progress", "") });
  await ctx.response.emit({
    type: "content.added",
    itemId: open.base.id,
    contentIndex: 0,
    content: { type: textPartType(kind), text: "" },
  });
  return open;
}

/** Add `delta` to an open text item's text and emit it as a `content.delta`. */
export async function appendHarnessText(ctx: BlockContext, open: HarnessOpenText, delta: string): Promise<void> {
  open.text += delta;
  await ctx.response.emit({ type: "content.delta", itemId: open.base.id, contentIndex: 0, delta });
}

/** Close an open text item with its text so far: `content.done`, then `item.done` as `status`, keeping the fields it was added with. */
export async function closeHarnessTextItem(
  ctx: BlockContext,
  open: HarnessOpenText,
  status: "completed" | "incomplete" = "completed",
): Promise<void> {
  await ctx.response.emit({
    type: "content.done",
    itemId: open.base.id,
    contentIndex: 0,
    content: { type: textPartType(open.kind), text: open.text },
  });
  await ctx.response.emit({ type: "item.done", item: textItem(open, status, open.text) });
}

/** A `tool_output` item opened by a call and awaiting its result, keyed by call id. */
export interface HarnessOpenTool {
  id: string;
  itemIndex: number;
  name: string;
  arguments: string;
  /** The owner the open carried, which the close keeps. */
  ownedBy?: string;
}

/** A `tool_output` item in one of its states. */
function toolItem(
  ctx: BlockContext,
  provenance: ItemProvenance,
  blockName: string,
  callId: string,
  tool: { id: string; itemIndex?: number; name: string; arguments: string; ownedBy?: string },
  status: "in_progress" | "completed" | "failed" | "incomplete",
  output: unknown,
  error?: string,
) {
  return {
    id: tool.id,
    type: "tool_output" as const,
    status,
    ...harnessItemFields(ctx, provenance, tool.ownedBy, tool.itemIndex),
    blockName: tool.name,
    output,
    toolCall: { callId, name: tool.name, arguments: tool.arguments, generatorBlock: blockName },
    itemVisibility: HARNESS_ITEM_VISIBILITY,
    ...(error !== undefined ? { error: { message: error } } : {}),
  };
}

/** Open an in-progress `tool_output` item for a tool call, and record it in `openTools`. */
export async function openHarnessToolItem(
  ctx: BlockContext,
  openTools: Map<string, HarnessOpenTool>,
  call: { provenance: ItemProvenance; blockName: string; callId: string; name: string; arguments: string; ownedBy?: string },
): Promise<void> {
  const open: HarnessOpenTool = {
    id: mintHarnessItemId("tool"),
    itemIndex: ctx.response.getItemCount(),
    name: call.name,
    arguments: call.arguments,
    ...(call.ownedBy !== undefined ? { ownedBy: call.ownedBy } : {}),
  };
  await ctx.response.emit({
    type: "item.added",
    item: toolItem(ctx, call.provenance, call.blockName, call.callId, open, "in_progress", null),
  });
  openTools.set(call.callId, open);
}

/** A failed tool's output as its item's error message: a string as it is, anything else as JSON, without throwing on a cycle. */
export function harnessToolErrorText(output: unknown): string {
  if (typeof output === "string") return output;
  try {
    return JSON.stringify(output) ?? String(output);
  } catch {
    return String(output);
  }
}

/**
 * Settle the open `tool_output` item for `callId` when its result arrives:
 * `failed` with {@link harnessToolErrorText} as its message when `isError`, else `completed`.
 * A result with no opening call is a new item (fresh id and index, named by
 * `orphan`) and gets its `item.added` first, so a consumer tracking
 * added-then-done never meets an item it did not see. `ownedBy` is the owner
 * when the open kept none.
 */
export async function settleHarnessToolItem(
  ctx: BlockContext,
  openTools: Map<string, HarnessOpenTool>,
  result: {
    provenance: ItemProvenance;
    blockName: string;
    callId: string;
    output: unknown;
    isError?: boolean;
    ownedBy?: string;
    orphan: { name: string; arguments: string };
  },
): Promise<void> {
  const open = openTools.get(result.callId);
  const tool = {
    id: open?.id ?? mintHarnessItemId("tool"),
    ...(open?.itemIndex !== undefined ? { itemIndex: open.itemIndex } : {}),
    name: open?.name ?? result.orphan.name,
    arguments: open?.arguments ?? result.orphan.arguments,
    ownedBy: open?.ownedBy ?? result.ownedBy,
  };
  const status = result.isError ? "failed" : "completed";
  const error = result.isError ? harnessToolErrorText(result.output) : undefined;
  const item = toolItem(ctx, result.provenance, result.blockName, result.callId, tool, status, result.output, error);
  if (open === undefined) await ctx.response.emit({ type: "item.added", item });
  await ctx.response.emit({ type: "item.done", item });
  openTools.delete(result.callId);
}

/**
 * Close every `tool_output` item still open when the stream ends as
 * `incomplete`, so a call whose result never arrived does not render as still
 * running, and clear `openTools`.
 */
export async function closeHarnessToolItems(
  ctx: BlockContext,
  openTools: Map<string, HarnessOpenTool>,
  blockName: string,
): Promise<void> {
  const provenance = harnessItemProvenance(ctx, blockName);
  for (const [callId, open] of openTools) {
    await ctx.response.emit({
      type: "item.done",
      item: toolItem(ctx, provenance, blockName, callId, open, "incomplete", null),
    });
  }
  openTools.clear();
}

/** Emit a self-contained, failed `error` item (added, then done); `code` only when truthy. */
export async function emitHarnessError(
  ctx: BlockContext,
  provenance: ItemProvenance,
  error: { message: string; code?: string; details?: Record<string, unknown> },
): Promise<void> {
  const item = {
    ...harnessItemBase(ctx, provenance, "error"),
    type: "error" as const,
    status: "failed" as const,
    message: error.message,
    ...(error.code ? { code: error.code } : {}),
    ...(error.details !== undefined ? { details: error.details } : {}),
  };
  await ctx.response.emit({ type: "item.added", item });
  await ctx.response.emit({ type: "item.done", item });
}
