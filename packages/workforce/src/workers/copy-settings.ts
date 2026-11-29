/**
 * The settings of a user's copy of a standard worker: the copy's own, with
 * what its file grants (`capabilities:` and a `tools:` line) under the copy's.
 *
 * A copy is made the first time a user edits a standard worker (a new model,
 * say). Its core instructions are read from the file on each turn, and what
 * it may call follows the file the same way: a capability or a tool the file
 * gains later reaches the copy. The rule is a union, the file's and the
 * copy's: per capability for `capabilities:` (a pick only ever adds presets),
 * and per name for `tools:`. A copy no longer stores the file's grants, only
 * what the user named on it. A copy stored before that holds the file's as
 * they stood then (BP-030), which the union reads as the user's own, so it
 * still gains what the file added since, though one the file drops stays on
 * it until the copy is reset.
 */
import type { WorkerManifest } from "../manifest";
import type { WorkerResourceState } from "./worker-row";

/** The settings a copy takes from its file, under its own: what the worker may call. */
export const FILE_GRANTS = ["capabilities", "tools"] as const;

/** A worker's `capabilities:` pick: capability name to presets. */
type CapabilityPick = Record<string, string[]>;

/** `value` as a capability pick, or an empty one when it isn't one. */
function pickOf(value: unknown): CapabilityPick {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string[]] => Array.isArray(entry[1])));
}

/** `value` as a list of names, or `undefined` when it isn't one. */
function namesOf(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : undefined;
}

/** Both lists' names, once each, `a`'s first. */
const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];

// FIX-3007.
/**
 * `row`'s settings, with `file`'s grants under its own when `file` is the
 * standard worker it copies. With no `file` they are the row's as stored.
 */
export function settingsOfCopy(row: WorkerResourceState, file: WorkerManifest | undefined): Record<string, unknown> {
  if (file === undefined) return row.settings;
  const settings: Record<string, unknown> = { ...row.settings };

  const capabilities: CapabilityPick = { ...pickOf(file.declared.capabilities) };
  for (const [name, presets] of Object.entries(pickOf(row.settings.capabilities))) {
    capabilities[name] = union(capabilities[name] ?? [], presets);
  }
  if (Object.keys(capabilities).length > 0) settings.capabilities = capabilities;

  // A `tools:` line is a fence: the copy gets one only when the file or the user wrote one.
  const fileTools = namesOf(file.declared.tools);
  const ownTools = namesOf(row.settings.tools);
  if (fileTools !== undefined) settings.tools = union(fileTools, ownTools ?? []);

  return settings;
}
