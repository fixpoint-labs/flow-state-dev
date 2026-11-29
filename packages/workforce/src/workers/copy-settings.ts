/**
 * How a user's copy of a standard worker treats each field its file declares,
 * in one table ({@link COPY_FIELDS}) that the turn's readers, the roster view
 * and the edit all read.
 *
 * A copy is made the first time a user edits a standard worker (a new model,
 * say), stored under the worker's id with `forkedFrom` set to that id. A field
 * is one of three kinds:
 *
 * - **override** (any setting the table doesn't name, such as `model`): the
 *   copy's own value, when it has one, takes the file's place.
 * - **append** (`instructions`): the file's text is the core, read on each
 *   turn; the copy adds its own after it (`additionalInstructions`, in
 *   `worker-instructions.ts`) and can't replace it.
 * - **locked** (`capabilities`, `tools`: what the worker may call): read from
 *   the file on each turn. The copy stores none, an edit can't change them, and
 *   a grant the file drops leaves the copy. A fork under a new id is how to
 *   change them.
 *
 * One policy for every worker flow, until a second kind of flow needs another.
 */
import type { WorkerManifest } from "../manifest";
import type { WorkerResourceState } from "./worker-row";

/** How a copy treats a field of its file: its own value wins, it adds to the file's, or the file's is final. */
export type CopyFieldPolicy = "override" | "append" | "locked";

/** The fields a copy doesn't simply override. Any setting not named here is `override`. */
export const COPY_FIELDS = {
  instructions: "append",
  capabilities: "locked",
  tools: "locked"
} as const satisfies Record<string, CopyFieldPolicy>;

/** The fields a copy reads from its file only. */
const LOCKED = (Object.keys(COPY_FIELDS) as Array<keyof typeof COPY_FIELDS>).filter((key) => COPY_FIELDS[key] === "locked");

/** The append-only fields `edit` names: a copy adds to the file's, so naming one is replacing it. */
export const appendOnlyNamed = (edit: Readonly<Record<string, unknown>>): string[] =>
  (Object.keys(COPY_FIELDS) as Array<keyof typeof COPY_FIELDS>).filter((key) => COPY_FIELDS[key] === "append" && edit[key] !== undefined);

/** Whether `stored`, under `id`, is the user's copy of the standard worker with that id. */
export const isCopyOf = (id: string, stored: { forkedFrom: string | null }): boolean => stored.forkedFrom === id;

/** `settings` with the locked fields as `fileSettings` has them: each one it declares, and none it doesn't. */
export function withFileLocked(settings: Record<string, unknown>, fileSettings: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...settings };
  for (const key of LOCKED) {
    if (fileSettings[key] === undefined) delete merged[key];
    else merged[key] = fileSettings[key];
  }
  return merged;
}

// FIX-3007. BP-030: a copy stored before this holds the file's grants as they were; they are not read.
/**
 * `copy`'s settings, with `file`'s locked fields in place of any it stores
 * when `file` is the standard worker it copies. With no `file` they are its
 * own as stored.
 */
export function settingsOfCopy(copy: WorkerResourceState, file: WorkerManifest | undefined): Record<string, unknown> {
  return file === undefined ? copy.settings : withFileLocked(copy.settings, file.declared);
}

/** `settings` without the locked fields, as a copy stores them. */
export function withoutLocked(settings: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).filter(([key]) => !(LOCKED as readonly string[]).includes(key)));
}

/** `value` with every object's keys in order, so two equal grants compare equal however their keys were written. */
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
      : value;

/**
 * The locked fields an edit's `settings` (or patch) would change on a copy of
 * `file`: each one it names with a value other than the file's. A field it
 * names with the file's own value, as a client sending back the settings it
 * read does, changes nothing.
 */
export function changedLocked(settings: Readonly<Record<string, unknown>> | undefined, file: WorkerManifest): string[] {
  if (settings === undefined) return [];
  return LOCKED.filter(
    (key) => settings[key] !== undefined && JSON.stringify(canonical(settings[key])) !== JSON.stringify(canonical(file.declared[key]))
  );
}
