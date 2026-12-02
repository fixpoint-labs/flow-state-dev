// FIX-2878.
/**
 * The check after a plan run's turn. A plan harness (its own level is
 * `read-only`) is fed `read-only`, and its vendor holds it there; this is
 * detection behind that limit, scoped to the run's own checkout, so another
 * task's branch, a `fetch` or a `gc` in the shared repository never fails it:
 *
 * - **Its files**: any that differ from the commit its branch was cut at (the
 *   run record's), committed or not, untracked included.
 * - **Its refs**: HEAD must still name the run's branch, and that branch must
 *   still be at the cut.
 * - **Its index**: a blob staged that HEAD doesn't hold, its bytes put back.
 *
 * It never reads the shared git directory. A write that changes none of these
 * (an ignored file, the repository's config) is beyond it: the vendor's
 * read-only limit, with no shell and no write tools, is what stops that.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { readRunDiff } from "@flow-state-dev/workspace";
import { checkoutGit, workingTreeChanged } from "@flow-state-dev/workspace/internal";

/** How many of the files a plan run wrote its refusal names. */
const NAMED_FILES = 5;

/**
 * What a plan run wrote in its own checkout, in words, or `undefined` when it
 * wrote nothing the check sees. A checkout git can't read, or one git tracks
 * with no recorded cut, counts as written: the check can't say it wasn't.
 */
export async function planRunWrote(run: { readonly workspacePath: string; readonly branch: string; readonly baseCommit: string | null | undefined }): Promise<string | undefined> {
  const cwd = run.workspacePath;
  const base = run.baseCommit;
  if (base == null) {
    // A place that keeps files, with no repository, has nothing git can check.
    const tracked = await lstat(join(cwd, ".git")).then(() => true, () => false);
    return tracked ? "has no recorded cut to check its worktree against" : undefined;
  }
  const diff = await readRunDiff(cwd, "HEAD", base, { uncommitted: true, exactBase: true });
  if (!diff.verified) return "its worktree couldn't be read against the commit it was cut at";
  if (diff.fileCount > 0) {
    const named = diff.files.slice(0, NAMED_FILES).map((file) => file.path);
    const more = diff.fileCount - named.length;
    return `wrote ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""} in its worktree`;
  }
  const own = `refs/heads/${run.branch}`;
  const head = await checkoutGit(cwd, ["symbolic-ref", "--quiet", "HEAD"]).then((out) => out.trim(), () => null);
  if (head !== own) return head === null ? "detached its checkout's HEAD" : `switched its checkout to ${head}`;
  const at = await checkoutGit(cwd, ["rev-parse", "--verify", "--quiet", `${own}^{commit}`]).then((out) => out.trim(), () => null);
  if (at !== base) return `moved ${own}${at === null ? "" : ` to ${at.slice(0, 12)}`}`;
  // The files match the cut and HEAD is on it, so an index that differs from HEAD holds a staged blob.
  if (await workingTreeChanged(cwd)) return "staged changes in its index that its worktree doesn't show";
  return undefined;
}
