/** Which records one cell holds under a key prefix, and their sizes, with none of their values. */
import type { StorageScopeType, StoreRegistry } from "./types";

const measured = <T>(records: Record<string, T>, textOf: (record: T) => string): Record<string, number> =>
  Object.fromEntries(Object.entries(records).map(([key, record]) => [key, Buffer.byteLength(textOf(record), "utf-8")]));

/**
 * Each stored key under `keyPrefix` with the bytes of its state and content
 * together. A store with the `sizes` verb answers it without reading a value,
 * so the cost follows how many records there are, not how large they are.
 */
export async function storedSizes(
  { resourceState, content }: Pick<StoreRegistry, "resourceState" | "content">,
  scopeType: StorageScopeType,
  scopeId: string,
  keyPrefix = ""
): Promise<Map<string, number>> {
  const [states, texts] = await Promise.all([
    resourceState.sizes?.(scopeType, scopeId, keyPrefix) ??
      resourceState.getByPrefix(scopeType, scopeId, keyPrefix).then((rows) => measured(rows, (row) => JSON.stringify(row.state))),
    content.sizes?.(scopeType, scopeId, keyPrefix) ??
      content.getByPrefix(scopeType, scopeId, keyPrefix).then((rows) => measured(rows, (text) => text))
  ]);
  const sizes = new Map(Object.entries(states));
  for (const [key, bytes] of Object.entries(texts)) sizes.set(key, (sizes.get(key) ?? 0) + bytes);
  return sizes;
}
