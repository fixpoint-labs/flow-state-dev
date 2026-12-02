/**
 * What the ask marker and the reply drafts share as files a run leaves under
 * its checkout's `.fsdev/` for the host to read: where their folder really
 * is, the cap, and why a file was refused.
 *
 * The run writes its checkout, so any folder the host reads a run's files
 * from can be a link, or sit under one, that leads to a host folder. The file
 * read holds a link at the file itself (`readRegularFileBounded`); the folder
 * check here holds the folders above it.
 */
import { realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import type { RegularFileRefusal } from "@flow-state-dev/workspace/internal";

/** The longest run file read (a question, a reply draft); a longer one is refused whole, never cut. */
export const RUN_FILE_MAX_BYTES = 32 * 1024;

/** Why a run file was refused, by the shared read's refusal; a new refusal fails to compile until it has a reason. */
export const RUN_FILE_REFUSALS: Record<RegularFileRefusal, string> = {
  "not-regular": "it is a link or not a regular file",
  "too-large": `it is longer than ${RUN_FILE_MAX_BYTES / 1024} KB`,
  missing: "it was gone by the time it was read",
  changed: "it changed while it was read",
};

/**
 * `folder`'s real path when it resolves inside the real checkout at
 * `workspacePath`, or `undefined` when a link along the way leads out. A
 * folder that can't be resolved (gone, or unreadable) throws `realpath`'s
 * error.
 */
export async function realFolderInCheckout(workspacePath: string, folder: string): Promise<string | undefined> {
  const [root, real] = await Promise.all([realpath(workspacePath), realpath(folder)]);
  const rel = relative(root, real);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) ? real : undefined;
}
