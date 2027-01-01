/**
 * The mark a turn leaves in its conversation when text from outside the
 * user's trust started it, and the read that leaves such turns out: what
 * keeps a conversation for later (memory) must not keep
 * a stranger's words, or an answer to them, as if the user had said them.
 */

/** The `dataType` of the mark. One hidden data item, on each such turn. */
export const OUTSIDE_TURN = "outside-turn";

/**
 * `items`, a session's (`ctx.session.items.all()`), without those of a turn that outside text started. Read
 * past this filter, a turn the user started later would find the stranger's words among the earlier ones.
 */
export function withoutOutsideTurns<T extends { readonly type?: string; readonly requestId?: string; readonly payload?: unknown }>(items: readonly T[]): T[] {
  const outside = new Set(
    items.flatMap((item) => (item.type === "data" && (item.payload as { dataType?: unknown } | undefined)?.dataType === OUTSIDE_TURN ? [item.requestId] : []))
  );
  return outside.size === 0 ? [...items] : items.filter((item) => item.requestId === undefined || !outside.has(item.requestId));
}
