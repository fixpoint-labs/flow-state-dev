// FIX-2384; FIX-2163.
/**
 * What a run made on its branch: its commits (how many, and their subjects),
 * and what they changed (each file's added and removed lines, and one file's
 * patch).
 *
 * Read from the run's checkout, against the base its branch was cut from, by
 * one base rule for all three reads. Nothing here settles a row: a run's
 * output carries the count, a judge reads the subjects, and a person reviews
 * the files. So a checkout git cannot read answers none rather than failing
 * the run, and says it couldn't tell (`verified: false`), so a review
 * is never skipped on a count nobody read.
 *
 * Only what the run committed is read: a change left uncommitted in the
 * checkout is not on its branch, so it is not what a review accepts. A screen
 * that follows a run while it works asks for the working tree too
 * (`uncommitted`), and each file it adds is marked so.
 *
 * One reader for every surface that shows a run's work: a worktree row's
 * count (`WorkspaceHost.recordCheckout`), a review's commits and files, and a
 * session turn's changes. Every git read runs through `safe-git.ts`, which
 * runs none of the commands a run can name in its checkout; the working tree
 * is read by `working-tree.ts`, never through git's filters.
 */
import { z } from "zod";
import { checkoutGit as git, checkoutGitBytes, isolatedMergeTree, pathsOf } from "./safe-git";
import { countLines, workingChanges, workingPatch, type WorkingChange } from "./working-tree";
import { errorText } from "@flow-state-dev/core/helpers";

/** The most commit subjects reported for one run. */
export const MAX_COMMIT_SUBJECTS = 20;

/** One commit of a run's log: what a timeline draws for it. */
export interface RunCommitEntry {
  /** The full commit sha. */
  sha: string;
  subject: string;
  /** The author's name. */
  author: string;
  /** When it was authored, ISO 8601. */
  at: string;
  /** It has more than one parent: a merge, most often of the base into the branch. */
  merge: boolean;
}

/** {@link RunCommitEntry}, as a schema: what a review's data and a changes read carry. */
export const runCommitEntrySchema = z.object({ sha: z.string(), subject: z.string(), author: z.string(), at: z.string(), merge: z.boolean() });

/** The commits a run made: the count, and up to {@link MAX_COMMIT_SUBJECTS} subjects, newest first. */
export interface RunCommits {
  count: number;
  subjects: string[];
  /** The same commits as {@link RunCommitEntry}s, newest first: only when the read asked for it (`log`). */
  log?: RunCommitEntry[];
  /** Git read the count against a base. `false` when no base or no checkout could be read, and the count is a fallback zero. */
  verified: boolean;
}

/**
 * The paths under `dir` (`/`-separated, matched ignoring case) that the
 * commits `head` reaches and none of `exclude` does change, read with no
 * history simplification, so nothing a merge hides is skipped:
 *
 * - each commit's own diff against its parent, so a file added in one commit
 *   and deleted in the next is still named; a merge's, what differs from
 *   every parent, so what its own resolution adds is named too;
 * - `head` against the newest of `exclude` it contains, or merged partway
 *   (against each, where they are on separate lines), so a merge's own resolution counts (one that
 *   drops what the base added, say), while a change the base made and the
 *   branch merged as it was does not.
 *
 * Throws when git can't answer, or when `head` contains none of `exclude`:
 * an unreadable history never reads as "touched nothing".
 */
export async function pathsCommittedUnder(cwd: string, head: string, exclude: readonly string[], dir: string): Promise<string[]> {
  const pathspec = ["--", `:(icase)${dir}`];
  const commits = (await git(cwd, ["rev-list", head, "--not", ...exclude])).trim();
  const own =
    commits === ""
      ? ""
      : (await checkoutGitBytes(cwd, ["diff-tree", "--stdin", "-r", "--root", "--cc", "--no-commit-id", "--name-only", "--no-renames", "-z", ...pathspec], `${commits}\n`)).toString("utf8");
  // A base `head` doesn't contain still counts where the run merged it partway: its merge base with `head`
  // is the newest of its commits the run took in, so a change that came with them is not the run's.
  const contained: string[] = [];
  for (const base of exclude) {
    const met = (await isAncestor(cwd, base, head)) ? base : (await git(cwd, ["merge-base", head, base]).catch(() => "")).trim();
    if (met !== "" && !contained.includes(met)) contained.push(met);
  }
  if (contained.length === 0) throw new Error(`${head} contains none of the commits its changes are read from`);
  let newest: string | undefined;
  for (const base of contained) if (await allAncestorsOf(cwd, contained, base)) newest = base;
  // Bases on separate lines (a cut on a local-only branch, and the remote's tip it merged): only what
  // differs from every one of them is the branch's own, as a merge's combined diff reads it.
  const against = newest === undefined ? contained : [newest];
  const differs = await Promise.all(against.map(async (base) => new Set(pathsOf(await git(cwd, ["diff", "--name-only", "--no-renames", "-z", base, head, ...pathspec])))));
  const resolved = [...differs[0]!].filter((path) => differs.every((set) => set.has(path)));
  return [...new Set([...pathsOf(own), ...resolved])];
}

/** Whether every commit of `commits` is `tip` or in its history. */
async function allAncestorsOf(cwd: string, commits: readonly string[], tip: string): Promise<boolean> {
  for (const commit of commits) if (commit !== tip && !(await isAncestor(cwd, commit, tip))) return false;
  return true;
}

/** The commit `cwd`'s checkout is on, or `null` when git can't read one there. */
export async function headCommit(cwd: string): Promise<string | null> {
  try {
    return (await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Where `cwd`'s checkout stands against its own `branch`: the ref its HEAD
 * names (`null` when detached or unreadable), and the commit `branch` is at
 * (`null` when it has none).
 */
export async function branchHead(cwd: string, branch: string): Promise<{ head: string | null; tip: string | null }> {
  const own = `refs/heads/${branch}`;
  const [head, tip] = await Promise.all([
    git(cwd, ["symbolic-ref", "--quiet", "HEAD"]).then((out) => out.trim(), () => null),
    git(cwd, ["rev-parse", "--verify", "--quiet", `${own}^{commit}`]).then((out) => out.trim(), () => null),
  ]);
  return { head, tip };
}

/**
 * The base a run's reads start from: the base branch's tip now (`tip`, as the
 * workspace host fetched it, `WorkspaceHost.baseTip`) when the base came into
 * the run's branch after the recorded cut, else the cut. The base came in when
 * the tip has the cut in its history (the run was cut from the base, which
 * moved on), or when the run merged the base in since: where its HEAD and the
 * tip last met is not already in the cut's history. A run cut from a checkout
 * that isn't on the base (a preview branch) has a cut the base never holds;
 * once it merges the base in, it owns none of the base's commits, as its pull
 * request doesn't. One that never merged the base keeps its cut, so its read
 * is still only what it made. A tip that already has `cwd`'s HEAD in its
 * history, one that shares none of it, one git can't read in `cwd`, or none
 * leaves the cut, and so does a tip whose read would leave out a change to a
 * file the cut's own commits or the run's touched (`hidesWork`): a read
 * over-reports, never hides. A commit read passes the cut too (`readRunCommits`'s
 * `cut`), so a tip can only ever take commits out of it, never add any.
 * `null` for a record with no cut: the reads fall back to the base's named
 * copies, as {@link readRunCommits} says.
 */
export async function effectiveCut(cwd: string, cut: string | null, tip: string | null): Promise<string | null> {
  if (cut === null || tip === null) return cut;
  try {
    // A tip that already has the run's HEAD (a run that pushed its own branch to the base) would read its work as none.
    if ((await headInBase(cwd, tip)) !== null) return cut;
    if (await isAncestor(cwd, cut, tip)) return tip;
    // A tip with no history in common (an unrelated or rewritten base) is no evidence of what the run didn't make.
    const met = (await git(cwd, ["merge-base", "HEAD", tip])).trim();
    if (met === "" || (await isAncestor(cwd, met, cut))) return cut;
    return (await hidesWork(cwd, cut, tip, met)) ? cut : tip;
  } catch {
    return cut;
  }
}

/**
 * Whether reading from `met` (where HEAD and a tip that doesn't hold the cut
 * last met) would leave out a change landing would still make: a path HEAD
 * changed since the cut that the read from `met` doesn't list, and that a
 * commit the cut had and the tip didn't, or one of the run's own, touched. A
 * run that wrote the base's bytes back over such a change would otherwise drop
 * it from its review and its judge's diff, while a merge onto the cut's branch
 * still applies it. A path only the base changed (the merge brought it) is the
 * base's, and is left out as the pull request leaves it out.
 */
async function hidesWork(cwd: string, cut: string, tip: string, met: string): Promise<boolean> {
  const shown = new Set(await committedPaths(cwd, met, "HEAD"));
  const hidden = (await committedPaths(cwd, cut, "HEAD")).filter((path) => !shown.has(path));
  if (hidden.length === 0) return false;
  // Merges are left out: a merge of the base touches what the base changed, which is the base's.
  const touched = async (...range: string[]) => pathsOf(await git(cwd, ["log", "--no-merges", "--no-renames", "--name-only", "-z", "--format=", ...range]));
  const own = new Set([...(await touched(cut, "--not", tip)), ...(await touched("HEAD", "--not", cut, tip))]);
  return hidden.some((path) => own.has(path));
}

/**
 * The commit `cwd`'s checkout is on, when the base branch's tip `tip` (as the
 * workspace host fetched it, `WorkspaceHost.baseTip`) already has it in its
 * history: the run's work reached the base, by a merge or a push, outside any
 * landing of its own. `null` when it hasn't, or when git can't read either
 * in `cwd`.
 */
export async function headInBase(cwd: string, tip: string): Promise<string | null> {
  const head = await headCommit(cwd);
  if (head === null) return null;
  try {
    return (await isAncestor(cwd, head, tip)) ? head : null;
  } catch {
    return null;
  }
}

/**
 * The base commit a session turn merged in: the newest commit of the base
 * branch's tip now (`tip`, as the host fetched it) that the turn's `head` has
 * and its start (`base`) didn't. `null` when the turn brought in none of the
 * base's commits, and for a tip that already has `head` in its history (a
 * turn that pushed its own work to the base), one git can't read in `cwd`, or
 * none. Read at the turn's end and kept on its record, so a later read of the
 * turn's changes doesn't depend on where the base has moved since.
 *
 * Work the turn itself pushed to the base before its last commit is the
 * base's by then, and reads as such: git can't tell it from anyone else's
 * commit on the base, and a pull request from the branch wouldn't show it
 * either, as {@link effectiveCut} reads a board run.
 */
export async function mergedBaseOf(cwd: string, base: string, head: string, tip: string | null): Promise<string | null> {
  if (tip === null) return null;
  try {
    // A tip that already has the turn's head would read its work as none (the guard `effectiveCut` keeps for a board run).
    if (await isAncestor(cwd, head, tip)) return null;
    const merged = (await git(cwd, ["merge-base", head, tip])).trim();
    if (merged === "" || (await isAncestor(cwd, merged, base))) return null;
    return merged;
  } catch {
    return null;
  }
}

/**
 * Where a session turn's diff starts when it merged the base in
 * ({@link mergedBaseOf}): its start with that base commit merged into it, so
 * the base's changes the merge brought are not read as the turn's. A start the
 * base commit already descends from (a fast-forward) is that commit itself;
 * otherwise git merges the two trees without touching any ref, and a merge
 * with conflicts keeps the start, so the turn reads as more than its own work
 * and never less.
 */
export async function turnDiffStart(cwd: string, base: string, mergedBase: string | null): Promise<string> {
  if (mergedBase === null) return base;
  try {
    if (await isAncestor(cwd, base, mergedBase)) return mergedBase;
    const [tree] = (await isolatedMergeTree(cwd, base, mergedBase)).split("\n");
    return tree?.trim() || base;
  } catch {
    return base;
  }
}

/** Whether `ancestor` is in `of`'s history (or is it). Rejects when git can't read either. */
async function isAncestor(cwd: string, ancestor: string, of: string): Promise<boolean> {
  try {
    await git(cwd, ["merge-base", "--is-ancestor", ancestor, of]);
    return true;
  } catch (error) {
    // Exit 1 is "no"; anything else is a read that failed.
    if ((error as { code?: unknown }).code === 1) return false;
    throw error;
  }
}

/**
 * The copies of the base that exist in `cwd`, by the rule {@link readRunCommits}
 * documents. Empty when there is no base, or none of its copies is there.
 */
async function resolveBases(cwd: string, baseRef: string | null, baseCommit: string | null): Promise<string[]> {
  if (baseRef === null) return [];
  const bases: string[] = [];
  // In the run's own checkout, a bare `HEAD` is the run's branch, never its base.
  const copies =
    baseCommit !== null
      ? [baseCommit]
      : baseRef === "HEAD"
        ? [`refs/remotes/origin/HEAD`]
        : [`refs/remotes/origin/${baseRef}`, baseRef];
  for (const base of copies) {
    try {
      await git(cwd, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
      bases.push(base);
    } catch {
      // This copy of the base doesn't exist here.
    }
  }
  return bases;
}

/**
 * The commits on `cwd`'s HEAD that the base does not have.
 *
 * With `baseCommit`, the commit the run's branch was cut at, that commit alone
 * is the base. It comes from the run's record, never from the checkout: a run
 * shares the checkout's refs and config, so any named copy of the base is one
 * it could point at its own work. A record without it falls back to the named
 * copies: the remote's (`origin/<baseRef>`) and the local branch. No base, or
 * no checkout git can read, answers none, unverified. A caller passes
 * {@link effectiveCut} as `baseCommit`, so a run that merged the moved-on base
 * owns none of its commits.
 *
 * With `since`, only the commits past that one count too: a round's own. A
 * round needs both exclusions, the base (so the base's commits it merged in
 * aren't its work) and its start (so an earlier round's aren't), and one base
 * argument carries only the first.
 *
 * With `cut`, the commit the run's branch was recorded as cut at, its history
 * is left out too: a caller that passes {@link effectiveCut} as `baseCommit`
 * passes the recorded cut here, so a run cut from a checkout that isn't on the
 * base (a preview branch) counts only its own commits, never the preview's.
 *
 * With `log`, the answer carries each of those commits (sha, author, time,
 * merge or not) as `log`, read in the same `git log`.
 */
export async function readRunCommits(
  cwd: string,
  baseRef: string | null,
  baseCommit: string | null = null,
  options: { since?: string | null; cut?: string | null; log?: boolean } = {},
): Promise<RunCommits> {
  const resolved = await resolveBases(cwd, baseRef, baseCommit);
  // `since` counts on its own too, as a round read always has: a record with no cut and no named copy still has its round.
  let bases = options.since == null || baseRef === null || resolved.includes(options.since) ? resolved : [...resolved, options.since];
  // The recorded cut beside the effective one: a commit the cut had is never the run's, whatever the tip holds.
  if (options.cut != null && bases.length > 0 && !bases.includes(options.cut)) bases = [...bases, options.cut];
  if (bases.length === 0) return { count: 0, subjects: [], verified: false };
  try {
    const count = Number.parseInt((await git(cwd, ["rev-list", "--count", "HEAD", "--not", ...bases])).trim(), 10);
    // One line a commit, its fields apart by the unit separator, which no subject or name holds.
    const lines = (await git(cwd, ["log", `--max-count=${MAX_COMMIT_SUBJECTS}`, "--format=%H%x1f%an%x1f%aI%x1f%P%x1f%s", "HEAD", "--not", ...bases]))
      .split("\n")
      .filter((line) => line.length > 0);
    const log = lines.map((line): RunCommitEntry => {
      const [sha = "", author = "", at = "", parents = "", ...subject] = line.split("\x1f");
      return { sha, author, at, merge: parents.trim().split(" ").length > 1, subject: subject.join("\x1f") };
    });
    const subjects = log.map((entry) => entry.subject).filter((subject) => subject.length > 0);
    const logged = options.log === true ? { log } : {};
    if (Number.isNaN(count)) return { count: 0, subjects, ...logged, verified: false };
    return { count, subjects, ...logged, verified: true };
  } catch (error) {
    console.warn(
      `[workspace] could not read the run's commits against ${bases.join(" and ")} in ${cwd} ` +
        `(${errorText(error)}); reporting none.`,
    );
    return { count: 0, subjects: [], verified: false };
  }
}

/** The most files one diff read lists. The totals still count every file. */
export const MAX_DIFF_FILES = 200;

/** The most files changed in the working tree a read copies to count their lines. More still count as files, with no lines; a file only committed is counted from its commits. */
export const MAX_COUNTED_FILES = 200;

/** The most characters of one file's patch a read hands back. */
export const MAX_PATCH_CHARS = 64_000;

/** One file a run changed, and by how many lines. */
export interface RunDiffFile {
  /** The file's path in the repository. A rename reads as the old path removed and the new one added. */
  path: string;
  /** Lines added; `null` for a binary file, which git counts no lines in. */
  added: number | null;
  /** Lines removed; `null` for a binary file. */
  removed: number | null;
  /** Some of the file's change is only in the working tree, not committed: set by an `uncommitted` read alone. */
  uncommitted?: true;
}

/** What a run's commits changed, file by file. */
export interface RunDiff {
  /** Up to {@link MAX_DIFF_FILES} changed files, in git's order (by path). */
  files: RunDiffFile[];
  /** How many files changed, listed or not. */
  fileCount: number;
  /** Lines added across every changed file, listed or not. */
  added: number;
  /** Lines removed across every changed file, listed or not. */
  removed: number;
  /** Git read the diff against a base. `false` when no base or no checkout could be read, and the diff is a fallback empty one. */
  verified: boolean;
}

/** One file's patch, as a run's commits changed it. */
export interface RunFilePatch {
  path: string;
  /** The unified diff of that file, cut at {@link MAX_PATCH_CHARS}. Empty when the run didn't change it. */
  patch: string;
  /** The patch was longer than {@link MAX_PATCH_CHARS} and was cut. */
  truncated: boolean;
  /** Lines in the whole patch, counted past the cut: what a screen says it isn't showing. */
  lines: number;
  /** As {@link RunDiff.verified}. */
  verified: boolean;
}

/**
 * A patch read named a path the run's commits didn't change: a file it never
 * touched, a folder, a glob, or anything outside the checkout. Refused rather
 * than read, so a changes read opens only the change's own files.
 */
export class RunFileNotChanged extends Error {
  constructor(readonly path: string) {
    super(`"${path}" isn't a file this run changed, so its patch isn't read.`);
    this.name = "RunFileNotChanged";
  }
}

/** Where a diff read ends. Default `"HEAD"`: the checkout's branch now. */
export interface RunDiffOptions {
  /** The commit the diff ends at: a turn that recorded its own end reads only that turn's changes. */
  head?: string;
  /**
   * Start at the base commit itself rather than where `head` and the base
   * last met. For a session turn, whose base is the commit its checkout was
   * on: a turn that amended or rebased the previous turn's commit moves the
   * meeting point back, and would read that earlier turn's work as its own.
   */
  exactBase?: boolean;
  /**
   * With `exactBase`, the commit or tree the diff starts at instead of the
   * base ({@link turnDiffStart}). The base is still what the read is verified
   * against.
   */
  from?: string;
  /**
   * Read the working tree too: tracked files edited since the last commit and
   * new files git doesn't ignore, each marked `uncommitted`. For a run still
   * working; a review reads what was committed. Ignored with `head`.
   */
  uncommitted?: boolean;
}

/** {@link RunDiff}, as a schema: what a review's data and a changes read carry. */
export const runDiffSchema = z.object({
  files: z.array(z.object({ path: z.string(), added: z.number().nullable(), removed: z.number().nullable(), uncommitted: z.literal(true).optional() })),
  fileCount: z.number().int().nonnegative(),
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  verified: z.boolean(),
});

/** {@link RunFilePatch}, as a schema. */
export const runFilePatchSchema = z.object({
  path: z.string(),
  patch: z.string(),
  truncated: z.boolean(),
  lines: z.number().int().nonnegative(),
  verified: z.boolean(),
});

/**
 * What a changes read answers: the diff when it named no file, else that
 * file's patch. One or the other, so a screen that already shows the files
 * (a review's data carries them) pays for no second numstat when it opens one.
 */
export const runChangesSchema = z.object({ diff: runDiffSchema.nullable(), patch: runFilePatchSchema.nullable() });

/** What a changes read answers. */
export type RunChanges = z.infer<typeof runChangesSchema>;

/**
 * The read a changes read makes: the diff, or with `path`, that file's patch.
 * The one place both reads are chosen, for a board run and a session turn alike.
 */
export async function readRunChanges(
  cwd: string,
  baseRef: string | null,
  baseCommit: string | null,
  options: RunDiffOptions & { path?: string } = {},
): Promise<RunChanges> {
  const { path, ...at } = options;
  return path === undefined
    ? { diff: await readRunDiff(cwd, baseRef, baseCommit, at), patch: null }
    : { diff: null, patch: await readRunFilePatch(cwd, baseRef, baseCommit, path, at) };
}

const UNVERIFIED_DIFF: RunDiff = { files: [], fileCount: 0, added: 0, removed: 0, verified: false };

/**
 * The commit a run's diff starts at: where `head` and the base last met, so a
 * base that moved on after the branch was cut adds nothing to the run's diff.
 */
async function diffStart(cwd: string, head: string, bases: string[], exactBase = false, from?: string): Promise<string> {
  if (exactBase) return from ?? bases[0]!;
  return (await git(cwd, ["merge-base", head, ...bases])).trim();
}

/** One numstat row's counts: a number, `null` for binary (`-`), `NaN` for anything git didn't write as a count. */
const countOf = (field: string | undefined) => (field === "-" ? null : Number.parseInt(field ?? "", 10));

/** The run's committed paths between `start` and `head`, as the diff read lists them. */
async function committedPaths(cwd: string, start: string, head: string): Promise<string[]> {
  return pathsOf(await git(cwd, ["diff", "--name-only", "--no-renames", "-z", start, head]));
}

/** Each file's lines between two commits, as `diff --numstat` counts them: blob to blob, no working tree. */
async function committedCounts(cwd: string, start: string, head: string): Promise<RunDiffFile[]> {
  const files: RunDiffFile[] = [];
  // `-z` keeps every path exactly as it is, whatever characters it holds.
  for (const record of (await git(cwd, ["diff", "--numstat", "--no-renames", "-z", start, head])).split("\0")) {
    if (record === "") continue;
    const [added, removed, ...path] = record.split("\t");
    files.push({ path: path.join("\t"), added: countOf(added), removed: countOf(removed) });
  }
  return files;
}

/**
 * The working tree's changes as a diff's files. A file whose working content
 * is HEAD's takes its lines from the commits, as the committed read does, so
 * every one of those counts in the totals; one changed in the working tree is
 * copied to count its lines, the first {@link MAX_COUNTED_FILES} of them, and
 * past that has none.
 */
async function workingFiles(cwd: string, start: string, changes: readonly WorkingChange[]): Promise<RunDiffFile[]> {
  const committed = new Map((await committedCounts(cwd, start, "HEAD")).map((file) => [file.path, file]));
  const copied = changes.filter((change) => change.uncommitted || !committed.has(change.path)).slice(0, MAX_COUNTED_FILES);
  const counts = new Map((await countLines(cwd, copied)).map((count, i) => [copied[i]!.path, count]));
  return changes.map((change): RunDiffFile => {
    const { added, removed } = counts.get(change.path) ?? (change.uncommitted ? undefined : committed.get(change.path)) ?? { added: null, removed: null };
    return { path: change.path, added, removed, ...(change.uncommitted ? { uncommitted: true as const } : {}) };
  });
}

/**
 * What the run's commits changed: each file's added and removed lines, and
 * the totals. The base is found as {@link readRunCommits} finds it. No base,
 * or no checkout git can read, answers an empty diff, unverified.
 */
export async function readRunDiff(
  cwd: string,
  baseRef: string | null,
  baseCommit: string | null = null,
  options: RunDiffOptions = {},
): Promise<RunDiff> {
  const head = options.head ?? "HEAD";
  const uncommitted = options.uncommitted === true && options.head === undefined;
  const bases = await resolveBases(cwd, baseRef, baseCommit);
  if (bases.length === 0) return UNVERIFIED_DIFF;
  try {
    const start = await diffStart(cwd, head, bases, options.exactBase, options.from);
    const all: RunDiffFile[] = [];
    all.push(...(uncommitted ? await workingFiles(cwd, start, await workingChanges(cwd, start)) : await committedCounts(cwd, start, head)));
    const diff: RunDiff = { files: [], fileCount: 0, added: 0, removed: 0, verified: true };
    for (const file of all) {
      // A row git didn't write as a count: say the diff couldn't be read rather than total a NaN.
      if (Number.isNaN(file.added) || Number.isNaN(file.removed)) return UNVERIFIED_DIFF;
      diff.fileCount += 1;
      diff.added += file.added ?? 0;
      diff.removed += file.removed ?? 0;
      if (diff.files.length < MAX_DIFF_FILES) diff.files.push(file);
    }
    return diff;
  } catch (error) {
    console.warn(
      `[workspace] could not read the run's diff against ${bases.join(" and ")} in ${cwd} ` +
        `(${errorText(error)}); reporting none.`,
    );
    return UNVERIFIED_DIFF;
  }
}

/**
 * One file's patch, as the run's commits changed it, cut at
 * {@link MAX_PATCH_CHARS}. Only a file in the run's own diff is read: any
 * other path (unchanged, a folder, a glob, ignored, outside the repository)
 * throws {@link RunFileNotChanged}. The path is matched literally. The base is
 * found as {@link readRunCommits} finds it. With `uncommitted`, the diff is
 * the working tree's (see `working-tree.ts`), and a new file's is against nothing.
 */
export async function readRunFilePatch(
  cwd: string,
  baseRef: string | null,
  baseCommit: string | null,
  path: string,
  options: RunDiffOptions = {},
): Promise<RunFilePatch> {
  const unverified: RunFilePatch = { path, patch: "", truncated: false, lines: 0, verified: false };
  const head = options.head ?? "HEAD";
  const uncommitted = options.uncommitted === true && options.head === undefined;
  const bases = await resolveBases(cwd, baseRef, baseCommit);
  if (bases.length === 0) return unverified;
  let changed: boolean;
  let read: RunFilePatch;
  try {
    const start = await diffStart(cwd, head, bases, options.exactBase, options.from);
    // The run's own file list, exactly as the diff read lists it: the path must be one of them.
    const working = uncommitted ? (await workingChanges(cwd, start)).find((change) => change.path === path) : undefined;
    changed = uncommitted ? working !== undefined : (await committedPaths(cwd, start, head)).includes(path);
    let patch = "";
    let truncated = false;
    let lines = 0;
    // Line by line, so a huge patch is never held whole: past the cut, lines are only counted.
    const take = (line: string) => {
      lines++;
      if (truncated) return;
      const next = patch === "" ? line : `${patch}\n${line}`;
      if (next.length > MAX_PATCH_CHARS) {
        truncated = true;
        patch = next.slice(0, MAX_PATCH_CHARS);
      } else patch = next;
    };
    // A changed file too large to copy draws nothing: say it couldn't be read, never that it has no changes.
    const drawn = working === undefined || (await workingPatch(cwd, working, take));
    if (working === undefined && changed) await git(cwd, ["diff", "--no-renames", "--no-color", start, head, "--", `:(literal)${path}`], take);
    read = { path, patch, truncated, lines, verified: drawn };
  } catch (error) {
    console.warn(
      `[workspace] could not read the run's patch of ${path} against ${bases.join(" and ")} in ${cwd} ` +
        `(${errorText(error)}); reporting none.`,
    );
    return unverified;
  }
  if (!changed) throw new RunFileNotChanged(path);
  return read;
}
