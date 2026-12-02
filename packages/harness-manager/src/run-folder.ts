/**
 * Where a run's own folder in its checkout really is.
 *
 * The run writes its checkout, so any folder the host reads a run's files
 * from (the ask marker's, the reply drafts') can be a link, or sit under one,
 * that leads to a host folder. The file read holds a link at the file itself
 * (`readRegularFileBounded`); this holds the folders above it.
 */
import { realpath } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";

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
