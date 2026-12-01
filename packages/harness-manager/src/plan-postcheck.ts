// FIX-2878.
/**
 * The check after a plan run: a run on a plan harness (a harness value whose
 * own level is `read-only`) is fed `read-only`, and its vendor holds it there.
 * This is detection behind that limit, for a vendor whose limit failed. The
 * manager runs it on every completed turn of such a run, before it reads a
 * question or any done check: a plan run that wrote fails its attempt, naming
 * what it wrote, and is never held on a question with the write in place.
 *
 * It reads only the run's own checkout, deterministically:
 *
 * - **Files git sees.** Any file that differs from the commit the run's
 *   branch was cut at (the run record's, never read off the checkout),
 *   committed or not, untracked included: named.
 * - **Files git ignores** (`.env`, a build folder). An inventory taken when
 *   the attempt's checkout was provisioned, after the host's setup ran, is
 *   compared with one taken after the turn: a new ignored path, one gone, or
 *   an ignored file whose size or modification time changed is named. The
 *   inventory lists an ignored folder as one entry (`ls-files --directory`),
 *   so it costs one git listing and a `lstat` per top-level ignored file.
 * - **Refs the checkout owns.** Its HEAD, which must still name the run's
 *   branch, and that branch, which must still be at the commit it was cut at:
 *   a commit, a reset or a switch to a branch of the run's own is named.
 *
 * What it does not see, stated so nobody counts on it:
 *
 * - **A write inside an ignored folder that was there before the run**
 *   (`node_modules/pkg/added.js`): the folder is one entry, and its content
 *   is not read.
 * - **Anything under the checkout's `.fsdev/`**, where the manager itself
 *   writes the run's question and replies.
 * - **An ignored inventory past {@link MAX_IGNORED_ENTRIES}**: its ignored
 *   files go unchecked; tracked and untracked files and refs are still checked.
 * - **A ref made without moving HEAD or the run's branch** (a bare
 *   `git branch`): the repository's other refs are shared with every other
 *   task's checkout and never listed, so another task's branch, a `fetch` or
 *   a `gc` never fails it.
 * - **A run with no recorded cut** (a place that keeps files, not a
 *   repository) is checked for nothing.
 *
 * The vendor's read-only limit is what stops these.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { readRunDiff } from "@flow-state-dev/workspace";
import { checkoutGit, pathsOf } from "@flow-state-dev/workspace/internal";

/** How many of the paths a plan run wrote its refusal names. */
const NAMED_PATHS = 5;

/** The most ignored entries an inventory keeps; past it, ignored files go unchecked. */
const MAX_IGNORED_ENTRIES = 5_000;

/** The manager's own folder in a checkout: the run's question and replies. */
const MANAGER_FOLDER = ".fsdev/";

/**
 * The checkout's ignored paths, each with what is compared later: `dir` for a
 * folder (one entry for all it holds), else the file's size and modification
 * time. `null` when there are more than {@link MAX_IGNORED_ENTRIES}.
 */
export async function ignoredInventory(cwd: string): Promise<Record<string, string> | null> {
  const listed = pathsOf(await checkoutGit(cwd, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"])).filter(
    (path) => !path.startsWith(MANAGER_FOLDER),
  );
  if (listed.length > MAX_IGNORED_ENTRIES) return null;
  const entries = await Promise.all(
    listed.map(async (path): Promise<[string, string]> => {
      if (path.endsWith("/")) return [path, "dir"];
      const stat = await lstat(join(cwd, path), { bigint: true }).catch(() => undefined);
      return [path, stat === undefined ? "gone" : `${stat.size}:${stat.mtimeNs}`];
    }),
  );
  return Object.fromEntries(entries);
}

/** Names at most {@link NAMED_PATHS} of `paths`, and how many more. */
function named(paths: readonly string[], total = paths.length): string {
  const shown = paths.slice(0, NAMED_PATHS);
  const more = total - shown.length;
  return `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * What a plan run wrote in its own checkout, in words, or `undefined` when it
 * wrote nothing the check can see. `ignoredAtStart` is the attempt's
 * {@link ignoredInventory} (`null` when it was over the cap or not taken).
 * A checkout git can't read counts as written: the check can't say it wasn't.
 */
export async function planRunWrote(
  run: { readonly workspacePath: string; readonly branch: string; readonly baseCommit: string | null | undefined },
  ignoredAtStart: Readonly<Record<string, string>> | null,
): Promise<string | undefined> {
  const base = run.baseCommit;
  if (base == null) return undefined;
  const diff = await readRunDiff(run.workspacePath, "HEAD", base, { uncommitted: true, exactBase: true });
  if (!diff.verified) return "its worktree couldn't be read against the commit it was cut at";
  if (diff.fileCount > 0) return `wrote ${named(diff.files.map((file) => file.path), diff.fileCount)} in its worktree`;
  if (ignoredAtStart !== null) {
    const now = await ignoredInventory(run.workspacePath);
    if (now !== null) {
      const added = Object.keys(now).filter((path) => !Object.hasOwn(ignoredAtStart, path));
      if (added.length > 0) return `wrote ${named(added)}, which git ignores, in its worktree`;
      const changed = Object.keys(ignoredAtStart).filter((path) => now[path] !== ignoredAtStart[path]);
      if (changed.length > 0) return `changed ${named(changed)}, which git ignores, in its worktree`;
    }
  }
  const own = `refs/heads/${run.branch}`;
  const head = await checkoutGit(run.workspacePath, ["symbolic-ref", "--quiet", "HEAD"]).then((out) => out.trim(), () => null);
  if (head !== own) return head === null ? "detached its checkout's HEAD" : `switched its checkout to ${head}`;
  const at = await checkoutGit(run.workspacePath, ["rev-parse", "--verify", "--quiet", `${own}^{commit}`]).then((out) => out.trim(), () => null);
  if (at !== base) return `moved ${own}${at === null ? "" : ` to ${at.slice(0, 12)}`}`;
  return undefined;
}
