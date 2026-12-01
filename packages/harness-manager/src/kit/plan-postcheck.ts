// FIX-2878.
/**
 * The check after a plan run: a run on a plan harness (`isPlanHarness`) is
 * fed `read-only`, and its vendor holds it there. This is detection behind
 * that limit, for a vendor whose limit failed: a plan run that wrote is not
 * done, and says what it wrote.
 *
 * It reads only the run's own checkout, deterministically, against the commit
 * the run's branch was cut at (the run record's, never read off the checkout):
 *
 * - **Files.** Any file in its worktree that differs from that commit,
 *   committed or not, untracked included: named.
 * - **Refs the checkout owns.** Its HEAD, which must still name the run's
 *   branch, and that branch, which must still be at the commit it was cut at:
 *   a commit, a reset or a switch to a branch of the run's own is named.
 *
 * It never lists the repository's other refs, which the checkout shares with
 * every other task's: another task's branch, a `fetch` or a `gc` never fails
 * it. So a ref the run made without moving its own HEAD or branch (a bare
 * `git branch`) is beyond it; the vendor's read-only limit is what stops that.
 * A run with no recorded cut (a place that keeps files, not a repository) has
 * no commit to compare with, and is checked for nothing.
 */
import { readRunDiff } from "@flow-state-dev/workspace";
import { checkoutGit } from "@flow-state-dev/workspace/internal";
import type { CompletionRunContext, ModeSpec } from "../manager";

/** How many of the files a plan run wrote its refusal names. */
const NAMED_FILES = 5;

/**
 * What a plan run wrote in its own checkout, in words, or `undefined` when it
 * wrote nothing there. A checkout git can't read counts as written: the check
 * can't say it wasn't.
 */
export async function planRunWrote(run: Pick<CompletionRunContext, "workspacePath" | "branch" | "baseCommit">): Promise<string | undefined> {
  const base = run.baseCommit;
  if (base == null) return undefined;
  const diff = await readRunDiff(run.workspacePath, "HEAD", base, { uncommitted: true, exactBase: true });
  if (!diff.verified) return "its worktree couldn't be read against the commit it was cut at";
  if (diff.fileCount > 0) {
    const named = diff.files.slice(0, NAMED_FILES).map((file) => file.path);
    const more = diff.fileCount - named.length;
    return `wrote ${named.join(", ")}${more > 0 ? ` and ${more} more` : ""} in its worktree`;
  }
  const own = `refs/heads/${run.branch}`;
  const head = await checkoutGit(run.workspacePath, ["symbolic-ref", "--quiet", "HEAD"]).then((out) => out.trim(), () => null);
  if (head !== own) return head === null ? "detached its checkout's HEAD" : `switched its checkout to ${head}`;
  const at = await checkoutGit(run.workspacePath, ["rev-parse", "--verify", "--quiet", `${own}^{commit}`]).then((out) => out.trim(), () => null);
  if (at !== base) return `moved ${own}${at === null ? "" : ` to ${at.slice(0, 12)}`}`;
  return undefined;
}

/**
 * `mode` with the plan-run check first: a run that wrote is not done, its
 * reason naming what it wrote, and the mode's own check (and the kit's checks
 * inside it) never runs on it.
 */
export function planPostchecked(mode: ModeSpec): ModeSpec {
  return {
    ...mode,
    doneWhen: {
      ...mode.doneWhen,
      check: async (run) => {
        const wrote = await planRunWrote(run);
        if (wrote !== undefined) return { done: false, reason: `plan run ${wrote}, and a plan run writes nothing.` };
        return mode.doneWhen.check(run);
      },
    },
  };
}
