/**
 * What the ask marker and the reply drafts share as files a run leaves under
 * its checkout's {@link RUN_FILES_DIR} for the host to read: where that
 * folder is, the `info/exclude` line that keeps it out of git, where their
 * folder really is, the cap, and why a file was refused.
 *
 * The run writes its checkout, so any folder the host reads a run's files
 * from can be a link, or sit under one, that leads to a host folder. The file
 * read holds a link at the file itself (`readRegularFileBounded`); the folder
 * check here holds the folders above it.
 */
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { DATA_DIR, FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import { isStrictlyInside } from "@flow-state-dev/workspace";
import { pathsCommittedUnder, type RegularFileRefusal } from "@flow-state-dev/workspace/internal";

// Epic FIX-3165 D3 and D6.
/**
 * The folder, relative to the checkout, a run's question and reply files live
 * under: `.flow-state/data/harness-manager/`. In the
 * checkout, because a run writes only inside its `cwd`; never the app's own
 * data folder, since a checkout is not the app's.
 */
export const RUN_FILES_DIR = join(FLOW_STATE_DIR, DATA_DIR, "harness-manager");

/**
 * The line the host writes into the checkout's common git directory's
 * `info/exclude` before provisioning and before each git command it runs
 * (`writeExcludeRule` in workspace), so no target repository needs a
 * `.gitignore` line. Root-anchored: a checkout's run files
 * are always at its root. No trailing slash: `git check-ignore` reads a path
 * that doesn't exist yet as a file, and a directory-only rule would miss it.
 */
export const RUN_FILES_EXCLUDE_RULE = `/${[FLOW_STATE_DIR, DATA_DIR, "harness-manager"].join("/")}`;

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
  return isStrictlyInside(real, root) ? real : undefined;
}

/**
 * Why a run's branch is refused at settlement, or `undefined` when none of its
 * own commits, up to `head`, touches `.flow-state/`.
 *
 * The host's `info/exclude` line keeps a run's question and replies out of a
 * commit only while it stands, and a harness that reaches the git directory
 * (Cursor; Claude Code where `.git` sits inside the checkout) can rewrite it,
 * or a `.gitignore` the run adds can outrank it. So no branch with a commit
 * that touches `.flow-state/` settles, whatever the ignore state: a coding run
 * doesn't change a repository's own `.flow-state/` either.
 *
 * The run's own commits are those `head` reaches and none of `bases` does
 * (the recorded cut, and the base tip when the run merged it in), each read
 * on its own: a file added and then deleted is still in the branch's history,
 * and a change the base made is not the run's. With no base, or a history git
 * can't read, the branch is refused.
 */
export async function flowStateChangeProblem(checkout: string, head: string | null, bases: readonly (string | null)[]): Promise<string | undefined> {
  const known = [...new Set(bases.filter((base): base is string => base !== null))];
  if (head === null || known.length === 0) {
    return `the run's branch can't be checked for changes to ${FLOW_STATE_DIR}/: ${head === null ? "its checkout has no commit" : "no base commit was recorded for it"}, so it is not settled.`;
  }
  let touched: string[];
  try {
    touched = await pathsCommittedUnder(checkout, head, known, FLOW_STATE_DIR);
  } catch (error) {
    return `the run's branch can't be checked for changes to ${FLOW_STATE_DIR}/ (${(error as Error).message}), so it is not settled.`;
  }
  if (touched.length === 0) return undefined;
  const shown = touched.slice(0, 5).join(", ") + (touched.length > 5 ? `, and ${touched.length - 5} more` : "");
  return (
    `the run's branch changes ${FLOW_STATE_DIR}/ (${shown}). A coding run's branch may not: that folder holds the ` +
    `run's question and reply files and the repository's own settings, so the branch is refused. Drop those ` +
    `changes from the branch's commits.`
  );
}
