/**
 * The settings of a user's copy of a standard worker: the copy's own, with
 * what the worker may call (`capabilities:` and a `tools:` line) read from its
 * file as it stands now.
 *
 * A copy is made the first time a user edits a standard worker (a new model,
 * say). Its core instructions are read from the file on each turn, and its
 * grants are too: a capability or tool the file gains reaches the copy, and
 * one the file drops leaves it. The copy has no grants of its own, so an edit
 * that names one is refused (`createWorkerHireBlocks`); a fork under a new id
 * is the way to change what a worker may call.
 */
import type { WorkerManifest } from "../manifest";
import type { WorkerResourceState } from "./worker-row";

/** The settings a copy of a standard worker reads from its file, never its own: what the worker may call. */
export const FILE_GRANTS = ["capabilities", "tools"] as const;

// FIX-3007. BP-030: a copy stored before this holds the file's grants as they were; they are not read.
/**
 * `copy`'s settings, with `file`'s grants in place of any it stores when
 * `file` is the standard worker it copies. With no `file` they are its own
 * as stored.
 */
export function settingsOfCopy(copy: WorkerResourceState, file: WorkerManifest | undefined): Record<string, unknown> {
  if (file === undefined) return copy.settings;
  const settings: Record<string, unknown> = { ...copy.settings };
  for (const key of FILE_GRANTS) {
    if (file.declared[key] === undefined) delete settings[key];
    else settings[key] = file.declared[key];
  }
  return settings;
}
