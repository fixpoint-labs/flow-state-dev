/** Names, sizes and addresses: the pure rules both screens share. */
import type { DebugCollectionResource, DebugStoredRecord, DebugStoredResource } from "@flow-state-dev/client";

export type Resource = DebugStoredResource;
/** A record in a list: its name and size. */
export type StoredRecord = DebugStoredRecord;
/** A record opened: what it holds. */
export type OpenRecord = DebugCollectionResource;

export const PAGE = "resource-explorer";
/** The page's address for records nothing declares. A flow's name can't take it: an address has at least two parts. */
export const LEFT_BEHIND = "left-behind";

/** What `item` in the page's address names. */
export type Address = { flow: string; ref: string; key?: string };

/** `recordKey` is apart from the resource on purpose: a resource has a `key` of its own, its pattern. */
export const addressOf = ({ flow, ref }: Pick<Resource, "flow" | "ref">, recordKey?: string): string =>
  [flow, ref, ...(recordKey === undefined ? [] : [recordKey])].map(encodeURIComponent).join("/");

/** The address `item` names, or `undefined` when it names none. */
export function readAddress(item: string | undefined): Address | undefined {
  try {
    const [flow, ref, key] = (item ?? "").split("/").map(decodeURIComponent);
    return flow && ref ? { flow, ref, ...(key ? { key } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/** A resource's name on screen: its key, without the part of a pattern that stands for each record. */
export function nameOf(key: string): string {
  const fixed: string[] = [];
  for (const part of key.split("/")) {
    if (part.includes("*") || part.startsWith("[")) break;
    fixed.push(part);
  }
  return fixed.join("/") || key;
}

/** A record's name inside its collection: its key without the collection's. */
export function recordName(resource: Resource, storageKey: string): string {
  const prefix = `${nameOf(resource.key)}/`;
  return resource.isCollection && storageKey.startsWith(prefix) ? storageKey.slice(prefix.length) : storageKey;
}

export function sizeText(bytes: number): string {
  if (bytes < 1_000) return `${bytes} B`;
  const [amount, unit] = bytes < 1_000_000 ? [bytes / 1_000, "KB"] : bytes < 1_000_000_000 ? [bytes / 1_000_000, "MB"] : [bytes / 1_000_000_000, "GB"];
  return `${amount < 10 ? amount.toFixed(1) : Math.round(amount)} ${unit}`;
}

export const countText = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** Whether `resource` answers a search: by its name, its flows, or the name a flow gives it. */
export function matches(resource: Resource, search: string): boolean {
  const wanted = search.trim().toLowerCase();
  return [resource.key, resource.ref, ...resource.declaredBy].some((text) => text.toLowerCase().includes(wanted));
}

/** Which resources the list shows. */
export type Kind = "all" | "internal" | "visible";

/** Whether `resource` is of `kind`. Without `userVisible` it is neither: an older Workstation doesn't say. */
export const isOfKind = (resource: Resource, kind: Kind): boolean => kind === "all" || resource.userVisible === (kind === "visible");

/** By name, and a flow's own copy after the shared one. */
export const byName = (a: Resource, b: Resource): number => nameOf(a.key).localeCompare(nameOf(b.key)) || Number(a.isolated) - Number(b.isolated) || a.flow.localeCompare(b.flow);

/** The time a number most likely stands for: only in a field named like one, and only within a likely range. */
export function timeOf(field: string, value: unknown): Date | undefined {
  if (typeof value !== "number" || !/(^at|At|[tT]ime|^ts|Ts|Until|On)$/.test(field)) return undefined;
  return value > 1_500_000_000_000 && value < 2_500_000_000_000 ? new Date(value) : undefined;
}
