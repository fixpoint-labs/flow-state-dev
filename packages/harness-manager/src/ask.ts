/**
 * How a run surfaces a question: a file in its own checkout, at a path that
 * carries the attempt and the run.
 *
 * **A file the implement prompt names**, written before the run opens the PR,
 * so the ask is forced rather than spontaneous. The run's final message is not
 * used: it is absent on a thrown exit and is the field a model most likes to
 * reword. A harness that takes no relayed tools still needs the file.
 *
 * **The path carries the attempt and the run.** A retry inherits the previous
 * attempt's checkout, so with a fixed path an attempt that did nothing would
 * read the last one's question. An answered question owes its task one more
 * turn on the same attempt, so the path also carries the run (a count of the
 * manager's runs on this issue-phase, kept on the run record and never reset).
 * Both numbers are server-derived, so nothing the model writes decides which
 * file is read.
 *
 * **`<checkout>/.flow-state/data/harness-manager/ask/`**, because it must be:
 * - **Writable.** Inside `cwd` is the only place the harness lets a run write
 *   without extra config, and a denied write still ends the run as `"success"`.
 * - **Not committable.** The host writes {@link ASK_MARKER_IGNORE_RULE} into
 *   the repository's `info/exclude` before provisioning and before each git
 *   command it runs, provisioning refuses a repository that tracks a marker or
 *   un-ignores the folder (`ASK_MARKER_IGNORED` in `./workspace`), and
 *   settlement refuses a branch whose diff touches `.flow-state/` whatever the
 *   ignore state (`flowStateChangeProblem` in `./run-files`).
 */
import { basename, dirname, join, sep } from "node:path";
import { readRegularFileBounded } from "@flow-state-dev/workspace/internal";

import { realFolderInCheckout, RUN_FILE_MAX_BYTES, RUN_FILE_REFUSALS, RUN_FILES_DIR, RUN_FILES_EXCLUDE_RULE } from "./run-files";

/** The directory, relative to the checkout, the marker lives in. */
export const ASK_MARKER_DIR = join(RUN_FILES_DIR, "ask");

/**
 * The `info/exclude` line the host writes for the run files, spelled once for
 * the host and the tests: it covers the ask marker and the reply drafts alike.
 * No target repository adds it to a `.gitignore`.
 */
export const ASK_MARKER_IGNORE_RULE = RUN_FILES_EXCLUDE_RULE;

/** Where THIS run of attempt `attempt` must write a question, if it has one. */
export function askMarkerPath(workspacePath: string, attempt: number, run: number): string {
  return join(workspacePath, ASK_MARKER_DIR, `${attempt}-${run}.md`);
}

/**
 * Is `gitPath` one of THIS module's markers, as `git ls-files` prints a path
 * (`/`-separated, relative to the repository root)?
 *
 * **Requires a listing already restricted to {@link ASK_MARKER_DIR}**, so it
 * checks shape and depth, not the prefix: on a case-folding filesystem the
 * caller's pathspec lists the index's spelling, and a case-sensitive prefix
 * test here would drop the very entry the run would collide with.
 *
 * Tracked and ignored are independent: a tracked `ask/.gitkeep` is safe
 * (`git add -A` still leaves an untracked marker ignored), while a tracked
 * `ask/1-1.md` is staged the moment the run rewrites it. Shape-based,
 * not attempt-aware (`007-1.md` is refused), because the caller checks a
 * repository it will run many attempts in.
 */
export function isAskMarkerPath(gitPath: string): boolean {
  const segments = gitPath.split("/");
  // Direct children only: a tracked `ask/notes/1-1.md` is somebody else's file.
  if (segments.length !== ASK_MARKER_DIR.split(sep).length + 1) return false;
  return /^\d+-\d+\.md$/.test(segments[segments.length - 1]!);
}

/**
 * Read this run's question, or `undefined` when it did not ask one.
 *
 * **Only an absent file reads as "no question".** Anything else (a permission
 * error, a link or directory where the marker should be, a marker folder
 * reached through a link, one over {@link RUN_FILE_MAX_BYTES}) is thrown, so
 * an unreadable question never looks like a run that didn't ask. A blank
 * marker is not a question.
 */
export async function readAskMarker(
  workspacePath: string,
  attempt: number,
  run: number,
): Promise<string | undefined> {
  const path = askMarkerPath(workspacePath, attempt, run);
  let folder: string | undefined;
  try {
    folder = await realFolderInCheckout(workspacePath, dirname(path));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw err;
  }
  if (folder === undefined) throw new Error(`The question file ${path} was not read: its folder is reached through a link out of the checkout.`);
  const read = await readRegularFileBounded(join(folder, basename(path)), { maxBytes: RUN_FILE_MAX_BYTES });
  if (read === "missing") return undefined;
  if (typeof read === "string") throw new Error(`The question file ${path} was not read: ${RUN_FILE_REFUSALS[read]}.`);
  const trimmed = read.toString("utf8").trim();
  return trimmed === "" ? undefined : trimmed;
}
