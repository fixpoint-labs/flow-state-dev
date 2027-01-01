// FIX-3517.
/**
 * The item type filter that session reads take (`itemTypes`, `item_types`),
 * matched the same way by the server that pages items and the client that
 * keeps them.
 *
 * Each name is an item type, or `data:<dataType>` for the `data` items of one
 * `dataType`. `data` alone names them all.
 */

/** Whether `types` names `item`: by its type, or a `data` item by `data:<dataType>`. */
export function isNamedItemType(item: { readonly type: string }, types: ReadonlySet<string>): boolean {
  if (types.has(item.type)) return true;
  return item.type === "data" && types.has(`data:${(item as { dataType?: string }).dataType}`);
}
