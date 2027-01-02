/**
 * The git half of a workspace host: cutting a run's branch into a worktree, and handing it back
 * on the next attempt. Its rules:
 *
 * 1. Nothing resets, forces, cleans or fetches an existing branch.
 * 2. One deadline covers the whole operation, because a caller that holds a lock across it sizes
 *    the lock's stale window from that number.
 * 3. It clears only a provision it can identify as interrupted, or one it just made and refuses.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CHECKOUT_CLEANUP_TIMEOUT_MS } from "./exec";
import { hostGit } from "./host-git";
import { WorkspaceRefusedError } from "./refused";
import { identityFromCommonDir } from "./repository";

/**
 * A directory inside the checkout that git must never commit, where the caller writes files of
 * its own. The host writes {@link IgnoredDirectory.rule} into the repository's `info/exclude`,
 * which every worktree shares. Provisioning still refuses a repository that tracks a guarded
 * file there or un-ignores the directory in its own `.gitignore`.
 */
export interface IgnoredDirectory {
  /** The directory, relative to the checkout, `/`-separated. */
  dir: string;
  /**
   * The `info/exclude` line the host writes: root-anchored with no trailing slash (`/<dir>`), so it
   * covers `dir` before it exists.
   */
  rule: string;
  /** Which tracked paths under `dir` (as `git ls-files` prints them) are the caller's. Omitted: all of them. */
  guards?: (gitPath: string) => boolean;
  /** One sentence saying what the caller writes there, for the refusal. */
  why: string;
}

/** One worktree to provision. */
export interface WorktreeRequest {
  /** The repository worktrees are cut from, and where branches live. */
  repo: string;
  /** How a refusal names that repository to a person. */
  repoLabel: string;
  /** The checkout's directory. */
  checkout: string;
  /** Present while `git worktree add` runs; beside the checkout, never inside it. */
  marker: string;
  /** The directory every tree this clears must be strictly inside. */
  root: string;
  /** The run's own branch. */
  branch: string;
  /** Variables to set for git, over the host's git settings (`HOST_GIT_PASS`). */
  env?: Record<string, string>;
  /** When the whole provision must be finished by, on `now`'s clock. */
  deadline: number;
  now: () => number;
  /** Called once a checkout is to be made (not on a hand-back), before anything touches `repo`. */
  prepare?: (left: () => number) => Promise<void>;
  /** What a new branch is cut from. Called when the branch doesn't exist yet, or to name its base again (`cutUnrecorded`). */
  base: (left: () => number) => Promise<{ ref: string; commitish: string; commit?: string; branch?: string }>;
  /**
   * The run's record holds no base, because an earlier provision cut the branch and failed before
   * it was written down. A branch or checkout already made then reports its base too, with the
   * commit from the branch's reflog. Never set for a branch the run did not cut.
   */
  cutUnrecorded?: boolean;
  ignored?: IgnoredDirectory;
}

/** What `provisionWorktree` made or found. */
export interface Worktree {
  /** Whether this call ran `git worktree add`, on a new branch or an existing one. `false` for a hand-back. */
  created: boolean;
  /** The ref a new branch was cut from. Only when this call cut it, or the request said the cut is unrecorded. */
  baseRef?: string;
  /** The commit it was cut at, when the caller's `base` knew it. */
  baseCommit?: string;
  /** The branch `baseRef` named when the new branch was cut, when the caller's `base` knew it. */
  baseBranch?: string;
  /**
   * Present when the checkout was handed back off the run's branch and moved back onto it. Tell
   * the run: what is checked out changed, though every commit and change it made is kept.
   */
  movedBack?: MovedBack;
  /**
   * Present when the checkout was handed back off the run's branch and left there, because moving
   * it would move uncommitted changes. Tell the run, which decides what to do with them; a caller
   * that must run on the run's branch refuses with `message`.
   */
  offBranch?: OffBranch;
}

/** A checkout handed back off its run's branch, as it was found. */
export interface OffBranch {
  /** The branch the checkout is on; `null` for a detached HEAD. */
  on: string | null;
  /** Why it was left there and what moves it back, in a sentence for a person or a run. */
  message: string;
}

/**
 * A checkout found off its run's branch and moved back onto it. `how` says what moved:
 * - `"fast-forward"`: the run's branch moved up to the checkout's commit, which contained it.
 * - `"re-pointed"`: the run's branch was already at the checkout's commit.
 * - `"switched"`: the run's branch was checked out as it stands. Files moved; what the run made
 *   is on `from`, or on `kept` for a detached HEAD.
 */
export interface MovedBack {
  /** The branch the checkout was found on; `null` for a detached HEAD. Left where it is. */
  from: string | null;
  /** The commit the run's branch points at now. */
  commit: string;
  how: "fast-forward" | "re-pointed" | "switched";
  /**
   * A branch the host made so a detached HEAD's commits are not orphaned:
   * `<run's branch>-detached-<commit>`, with a `-2`, `-3`… suffix when taken. Only on `"switched"`.
   */
  kept?: string;
}

/**
 * The marker git leaves under the worktree's git directory for each half-done operation. A
 * checkout in the middle of one is never moved: its HEAD is git's scratch state.
 */
const IN_PROGRESS: readonly { path: string; op: string; abort: string }[] = [
  { path: "rebase-merge", op: "rebase", abort: "git rebase --abort" },
  { path: "rebase-apply", op: "rebase", abort: "git rebase --abort" },
  { path: "MERGE_HEAD", op: "merge", abort: "git merge --abort" },
  { path: "CHERRY_PICK_HEAD", op: "cherry-pick", abort: "git cherry-pick --abort" },
  { path: "REVERT_HEAD", op: "revert", abort: "git revert --abort" },
  { path: "BISECT_LOG", op: "bisect", abort: "git bisect reset" },
];

/**
 * The remaining time in one provision, as a per-call timeout. Throws when none is left, because
 * `execFile` reads a timeout of zero as no timeout.
 */
export function remainingBudget(deadline: number, now: () => number): number {
  const left = deadline - now();
  if (left <= 0) {
    throw new Error(
      "provisioning exceeded its budget (provisionTimeoutMs) before it finished. A caller " +
        "that holds a lock across provisioning sizes its stale window from that budget, so " +
        "a longer provision would risk being declared stale while it is still working.",
    );
  }
  return left;
}

/** Run `operation` once every earlier one queued under `key` has settled, whatever its outcome. */
export function queueBehind<T>(queues: Map<string, Promise<unknown>>, key: string, operation: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  queues.set(key, next);
  void next
    .catch(() => undefined)
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  return next;
}

/** The tail of each repository's queue of `worktree add`s, in this process. */
const adds = new Map<string, Promise<unknown>>();

/**
 * Whether git answered "no", rather than the probe failing. A ref or ignore probe exits 1,
 * unkilled, for "no"; a timeout is `killed`, an unreadable repository exits 128, and a git that
 * can't be spawned has a string `code`.
 */
export function gitAnsweredNo(err: unknown): boolean {
  const { code, killed } = (err ?? {}) as { code?: unknown; killed?: unknown };
  return killed !== true && code === 1;
}

/** Whether `ancestor` is reachable from `commit` in `repo`. A probe that failed is raised, never read as no. */
export async function isAncestor(
  git: (cwd: string, args: string[]) => Promise<string>,
  repo: string,
  ancestor: string,
  commit: string,
): Promise<boolean> {
  try {
    await git(repo, ["merge-base", "--is-ancestor", ancestor, commit]);
    return true;
  } catch (err) {
    if (gitAnsweredNo(err)) return false;
    throw err;
  }
}

/** The commit the branch was created at, from its first reflog entry; `undefined` when the reflog doesn't say. */
export async function reflogCut(git: (args: string[]) => Promise<string>, branch: string): Promise<string | undefined> {
  const entries = (await git(["reflog", "show", "--format=%H%x09%gs", `refs/heads/${branch}`]).catch(() => "")).split("\n").filter(Boolean);
  const first = entries.at(-1);
  if (first === undefined) return undefined;
  const [commit, subject = ""] = first.split("\t");
  // An expired reflog's oldest entry is some later move, not the cut.
  return subject.startsWith("branch: Created from") ? commit : undefined;
}

/** Whether every entry of a porcelain status is a deletion: nothing added, edited or renamed. */
function everyChangeIsADeletion(porcelain: string): boolean {
  for (const line of porcelain.split("\n")) {
    if (line.length === 0) continue;
    if (line[0] !== " " && line[0] !== "D") return false;
    if (line[1] !== " " && line[1] !== "D") return false;
  }
  return true;
}

/** Whether `candidate` is strictly inside `root`, compared by path segments. The root is not inside itself. */
export function isStrictlyInside(candidate: string, root: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Give a run its checkout on its own branch, or hand back the one the last attempt left.
 *
 * @throws when the existing checkout can't be reused without risking work: its branch was
 * deleted, or it is a worktree of another repository. One on another branch is moved back,
 * returned as it is with `offBranch`, or refused with a {@link WorkspaceRefusedError}; see
 * `moveBack`.
 */
export async function provisionWorktree(request: WorktreeRequest): Promise<Worktree> {
  const { repo, repoLabel, checkout, marker, branch, now } = request;
  const left = () => remainingBudget(request.deadline, now);
  const git = async (cwd: string, args: string[], timeoutMs: number): Promise<string> => {
    const { stdout } = await hostGit(args, { cwd, timeoutMs, ...(request.env !== undefined ? { env: request.env } : {}) });
    return stdout.trim();
  };

  // A marker means a provision was interrupted only when the tree agrees. `.git` proves nothing: a
  // killed `worktree add` leaves it with tracked files missing, which a run would then commit as
  // deletions. The marker alone proves nothing either, since the coding agent could create it.
  const marked = existsSync(marker);
  const interrupted = marked && (await looksHalfBuilt(checkout, left, git));

  if (marked && !interrupted && existsSync(join(checkout, ".git"))) {
    throw new Error(
      `${marker} says a provision was interrupted, but the checkout at ${checkout} is not a ` +
        `half-built one: it holds more than missing tracked files. One of the two is wrong, ` +
        `and this will not guess. The marker can be created by anything with write access ` +
        `beside the checkout, and the tree may hold real work. Inspect it, then delete the ` +
        `marker to reuse the checkout or delete the checkout to have it rebuilt.`,
    );
  }

  if (!interrupted && existsSync(join(checkout, ".git"))) {
    return await handBack();
  }

  // No `.git` and no marker: a run may have removed `.git` from a tree that holds real work, so
  // keep it.
  if (existsSync(checkout)) {
    if (!interrupted) {
      throw new Error(
        `the checkout at ${checkout} has no \`.git\` and no record of an interrupted ` +
          `provision, so it is not a half-created checkout and this will not clear it — it ` +
          `may hold work. Inspect it and remove it by hand if it is junk.`,
      );
    }
    if (!isStrictlyInside(checkout, request.root)) {
      throw new Error(
        `refusing to clear ${checkout}: it is not inside ${request.root}. A half-created ` +
          `checkout is only ever removed from the directory the host owns.`,
      );
    }
    rmSync(checkout, { recursive: true, force: true });
  }

  await request.prepare?.(left);
  // A removed worktree directory leaves an entry that makes `worktree add` refuse the path.
  await git(repo, ["worktree", "prune"], left());

  const branchPreexisted = await branchExists();
  let base: { ref: string; commitish: string; commit?: string; branch?: string } | undefined;
  if (!branchPreexisted) base = await request.base(left);
  // Force a reflog, which a bare clone doesn't keep by default: `./merged` counts the branch's own
  // commits from the cut it records.
  const args =
    base === undefined
      ? ["worktree", "add", "--quiet", checkout, branch]
      : ["-c", "core.logAllRefUpdates=always", "worktree", "add", "--quiet", "-b", branch, checkout, base.commitish];

  // The marker covers exactly the window in which a kill leaves a partial tree. A failed `add`
  // leaves it up, so the next provision may clear.
  //
  // One `worktree add` at a time per repository: git doesn't keep two apart, and one can die on the
  // other's half-written `commondir`. Time queued counts against the deadline.
  mkdirSync(dirname(checkout), { recursive: true });
  writeFileSync(marker, "");
  await queueBehind(adds, resolve(repo), () => git(repo, args, left())).catch((cause: unknown) => {
    throw addFailed(cause);
  });
  rmSync(marker, { force: true });

  // A refusal undoes what this call made; no worker has run in it. Left behind, the next provision
  // would reuse a branch cut before the operator's fix and refuse again.
  if (request.ignored !== undefined) {
    try {
      await assertIgnored(
        request.ignored,
        branchPreexisted ? { checkoutStillAttached: false } : undefined,
      );
    } catch (refusal) {
      const removed = await discardFresh(branchPreexisted);
      if (removed) throw refusal;
      throw new Error(
        `${(refusal as Error).message}\n\nAnd the checkout this call created could not be ` +
          `removed, so ${checkout}${branchPreexisted ? "" : ` and branch "${branch}"`} are ` +
          `still there. Fixing the repository will not be enough on its own — delete them by ` +
          `hand, or the next attempt reuses a tree cut before the fix and fails the same way.`,
      );
    }
  }

  return base === undefined
    ? { created: true, ...(await recoveredCut()) }
    : {
        created: true,
        baseRef: base.ref,
        ...(base.commit !== undefined ? { baseCommit: base.commit } : {}),
        ...(base.branch !== undefined ? { baseBranch: base.branch } : {}),
      };

  /** The checkout the last attempt left, checked and returned as it is. */
  async function handBack(): Promise<Worktree> {
    // The checkout must belong to the repository this request names, which may have changed. When the
    // repository can't be read at all, the branch probe below reports the real cause.
    const [mine, theirs] = await Promise.all([gitIdentity(checkout, left()), gitIdentity(repo, left())]);
    const notOurs = (): Error =>
      new Error(
        `the checkout at ${checkout} does not belong to ${repoLabel}: it is not a worktree ` +
          `of ${repoLabel}. Refusing to reuse it: the branch name matches, but a run given ` +
          `this tree would commit to another repository. It may hold uncommitted work, so ` +
          `nothing here removes it — move or delete it by hand.`,
      );
    if (!existsSync(repo) || (mine !== undefined && theirs !== undefined && mine !== theirs)) throw notOurs();

    if (!(await branchExists())) {
      throw new Error(
        `the checkout at ${checkout} is on branch "${branch}", which no longer exists in ` +
          `${repoLabel}. Refusing to recreate it: the tree may hold uncommitted work, and a ` +
          `fresh branch off the base would diverge from whatever the deleted one pointed at. ` +
          `If what the checkout holds is what the run should continue from, run ` +
          `\`git branch ${branch} HEAD\` in ${checkout}; otherwise remove the checkout by hand.`,
      );
    }

    if (mine === undefined || theirs === undefined) throw notOurs();

    // The checkout may be on another branch; move it back before anything runs in it.
    const head = await git(checkout, ["rev-parse", "--abbrev-ref", "HEAD"], left());
    const on = head === "HEAD" ? null : head;
    const moved = on === branch ? undefined : await moveBack(on);

    // Checked again on reuse, because a run may have deleted the rule.
    if (request.ignored !== undefined) await assertIgnored(request.ignored, { checkoutStillAttached: true });
    const handed = { created: false, ...(await recoveredCut()) };
    if (moved === undefined) return handed;
    return "message" in moved ? { ...handed, offBranch: moved } : { ...handed, movedBack: moved };
  }

  /** Where an earlier provision cut the run's branch, when its record never got it (`cutUnrecorded`). */
  async function recoveredCut(): Promise<Pick<Worktree, "baseRef" | "baseCommit" | "baseBranch">> {
    if (request.cutUnrecorded !== true) return {};
    const commit = await reflogCut((args) => git(repo, args, left()), branch);
    if (commit === undefined) return {};
    const { ref, branch: named } = await request.base(left);
    return { baseRef: ref, baseCommit: commit, ...(named !== undefined ? { baseBranch: named } : {}) };
  }

  /** A failed `worktree add`: what git said, and how it ended when it said nothing. */
  function addFailed(cause: unknown): Error {
    const { message, stderr, code, signal } = cause as Error & { stderr?: string; code?: unknown; signal?: unknown };
    const ended = stderr?.trim() ? "" : ` (git wrote no error; it ${signal != null ? `was stopped by ${String(signal)}` : `exited with ${String(code ?? "no code")}`})`;
    return new Error(`could not make the checkout at ${checkout} on branch "${branch}": ${message.trim()}${ended}`, { cause });
  }

  /**
   * Put a checkout found on `on` back on the run's branch, keeping everything the run made, or say
   * why it stays.
   *
   * - When its commit contains the run's branch, only refs move, so uncommitted work is untouched.
   * - Otherwise the run's branch is checked out, unless there are uncommitted changes: those are
   *   the run's to decide about, so the checkout is left and reported. A detached HEAD whose
   *   commits no branch holds gets a branch first.
   *
   * Refused, unchanged: a half-done git operation, the run's branch checked out in another
   * worktree, and a switch that would overwrite an ignored file.
   */
  async function moveBack(on: string | null): Promise<MovedBack | OffBranch> {
    const found = on === null ? "a detached HEAD" : `branch "${on}"`;
    const refuse = (why: string, clear: string): never => {
      throw new WorkspaceRefusedError(
        "checkout-moved",
        `the checkout at ${checkout} is on ${found}, not the run's branch "${branch}", and ${why}. ` +
          `Nothing was changed. ${clear}`,
      );
    };

    for (const marker of IN_PROGRESS) {
      const at = await git(checkout, ["rev-parse", "--path-format=absolute", "--git-path", marker.path], left());
      if (existsSync(at)) {
        refuse(
          `it is in the middle of a ${marker.op}`,
          `Finish the ${marker.op}, or run \`${marker.abort}\` in ${checkout}; the next turn then moves it back.`,
        );
      }
    }

    // Moving a branch that another worktree has checked out would move that tree's HEAD under it.
    const worktrees = await git(repo, ["worktree", "list", "--porcelain"], left());
    if (worktrees.split("\n").includes(`branch refs/heads/${branch}`)) {
      refuse(
        `"${branch}" is checked out in another worktree`,
        `Switch that worktree off "${branch}" (\`git worktree list\` names it); the next turn then moves this one back.`,
      );
    }

    const commit = await git(checkout, ["rev-parse", "--verify", "HEAD^{commit}"], left());
    const tip = await git(repo, ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`], left());
    if (tip === commit || (await isAncestor((cwd, args) => git(cwd, args, left()), repo, tip, commit))) {
      // Compare-and-swap, so a branch that moved since the read is not overwritten.
      if (tip !== commit) await git(checkout, ["update-ref", `refs/heads/${branch}`, commit, tip], left());
      await git(checkout, ["symbolic-ref", "HEAD", `refs/heads/${branch}`], left());
      return { from: on, commit, how: tip === commit ? "re-pointed" : "fast-forward" };
    }

    // From here the switch moves files, and uncommitted changes with them.
    if ((await git(checkout, ["status", "--porcelain", "--untracked-files=all"], left())) !== "") {
      return {
        on,
        message:
          `The checkout at ${checkout} is on ${found}, not the run's branch "${branch}", and has ` +
          `uncommitted changes, so it was left as it is. "${on ?? "That commit"}" lacks some of ` +
          `"${branch}"'s commits, so moving back would move those changes. Commit them, stash them or ` +
          `discard them, and the next hand-back moves the checkout back onto "${branch}"; or check out ` +
          `"${branch}" yourself (\`git switch ${branch}\`).`,
      };
    }
    let kept: string | undefined;
    if (on === null && (await git(repo, ["for-each-ref", "--contains", commit, "--format=%(refname)", "refs/heads/"], left())) === "") {
      kept = await keepDetached(commit);
      await git(checkout, ["symbolic-ref", "HEAD", `refs/heads/${kept}`], left());
    }
    // An ignored file here can be a tracked one on the run's branch, and git overwrites it by default.
    try {
      await git(checkout, ["checkout", "--quiet", "--no-overwrite-ignore", branch, "--"], left());
    } catch (err) {
      if ((err as Error).message?.startsWith("provisioning exceeded its budget")) throw err;
      refuse(
        `checking "${branch}" out would overwrite files that are ignored here (${firstLine(err) ?? "git refused"})`,
        `Move those files aside, or delete them if they are not needed, in ${checkout}; the next turn then moves it back.`,
      );
    }
    return { from: on, commit: tip, how: "switched", ...(kept !== undefined ? { kept } : {}) };
  }

  /** Make a new branch at `commit` for a detached HEAD's work. Never an existing name, which may hold other work. */
  async function keepDetached(commit: string): Promise<string> {
    const base = `${branch}-detached-${commit.slice(0, 12)}`;
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? base : `${base}-${n}`;
      try {
        // Create only: an all-zero old value fails when the name is taken.
        await git(checkout, ["update-ref", `refs/heads/${name}`, commit, "0".repeat(commit.length)], left());
        return name;
      } catch (err) {
        if ((err as Error).message?.startsWith("provisioning exceeded its budget")) throw err;
        if (!(await refExists(`refs/heads/${name}`))) throw err;
      }
    }
  }

  /** Whether `ref` exists in the repository; a probe that failed is raised. */
  async function refExists(ref: string): Promise<boolean> {
    try {
      await git(repo, ["show-ref", "--verify", "--quiet", ref], left());
      return true;
    } catch (err) {
      if (gitAnsweredNo(err)) return false;
      throw err;
    }
  }

  /** `true` when the repository holds the branch; a probe that failed is raised, never read as no. */
  async function branchExists(): Promise<boolean> {
    try {
      await git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], left());
      return true;
    } catch (err) {
      if (gitAnsweredNo(err)) return false;
      if ((err as Error).message?.startsWith("provisioning exceeded its budget")) throw err;
      const detail = firstLine(err);
      throw new Error(
        `could not determine whether branch "${branch}" exists in ${repoLabel}: the probe ` +
          `failed for a reason other than the ref being absent${detail ? ` (${detail})` : ""}. ` +
          `Not reporting that as a deleted branch.`,
        { cause: err },
      );
    }
  }

  /**
   * Write the exclude rule, then refuse a checkout whose repository would still commit the
   * caller's files.
   */
  async function assertIgnored(
    ignored: IgnoredDirectory,
    preserved: { checkoutStillAttached: boolean } | undefined,
  ): Promise<void> {
    // From `repo`, never the checkout: a run can rewrite its checkout's `.git` file.
    await writeExcludeRule((args) => git(repo, args, left()), repo, ignored.rule);
    const problem = await ignoredProblem(checkout, ignored, (args) => git(checkout, args, left()));
    if (problem !== undefined) throw new Error(problem + staleBranchRemedy(preserved));
  }

  /**
   * The rest of an ignore refusal's remedy when the branch outlives the refusal. It was cut before
   * the operator's fix, so it would refuse the same way. Git won't delete a branch a worktree has
   * checked out, so a reused tree has to go first.
   */
  function staleBranchRemedy(preserved: { checkoutStillAttached: boolean } | undefined): string {
    if (preserved === undefined) return "";
    const deletion = preserved.checkoutStillAttached
      ? `remove the checkout at ${checkout} first and then delete "${branch}" (git refuses to ` +
        `delete a branch a worktree still has checked out), so the next attempt cuts a new one`
      : `delete "${branch}" so the next attempt cuts a new one`;
    return (
      ` This checkout is on branch "${branch}", which nothing here removes — it may carry ` +
      `work. That branch was cut before the fix, so fixing the repository alone leaves it ` +
      `unchanged and the next attempt reattaches it and refuses the same way: bring ` +
      `"${branch}" up to date, or ${deletion}.`
    );
  }

  /**
   * Undo the checkout this call made, and report whether that finished. The branch goes only when
   * this call created it. Has its own budget, because the provision's may be what ran out. The
   * marker goes back on during the delete, so one cut short can be cleared by the next provision.
   */
  async function discardFresh(preexisted: boolean): Promise<boolean> {
    const deadline = now() + CHECKOUT_CLEANUP_TIMEOUT_MS;
    const cleanupLeft = () => remainingBudget(deadline, now);
    try {
      if (!isStrictlyInside(checkout, request.root)) return false;
      writeFileSync(marker, "");
      rmSync(checkout, { recursive: true, force: true });
      rmSync(marker, { force: true });
      await git(repo, ["worktree", "prune"], cleanupLeft());
      if (!preexisted) await git(repo, ["branch", "-D", branch], cleanupLeft());
      return true;
    } catch {
      return false;
    }
  }

  /** The repository a directory belongs to, through the budgeted git; `undefined` when not in one. */
  async function gitIdentity(dir: string, timeoutMs: number): Promise<string | undefined> {
    if (!existsSync(dir)) return undefined;
    try {
      return identityFromCommonDir(dir, await git(dir, ["rev-parse", "--git-common-dir"], timeoutMs));
    } catch {
      return undefined;
    }
  }
}

/**
 * Why `checkout`'s repository would commit the caller's files under `ignored.dir`, or `undefined`
 * when it would not. Tracked files first, because an ignore rule does not un-track one. Then the
 * directory itself, which git never descends into once excluded. `--no-index`, so a tracked path
 * doesn't read as "not ignored".
 */
export async function ignoredProblem(
  checkout: string,
  ignored: IgnoredDirectory,
  git: (args: string[]) => Promise<string>,
): Promise<string | undefined> {
  const guards = ignored.guards ?? (() => true);
  const tracked = (await git(["ls-files", "--", ignored.dir]))
    .split("\n")
    .filter((line) => line !== "" && guards(line));
  if (tracked.length > 0) {
    return (
      `the repository behind ${checkout} already tracks files under ${ignored.dir}: ` +
      `${tracked.join(", ")}. ${ignored.why} An ignore rule does not un-track a file, so ` +
      `a commit of everything would still pick them up. Remove those files from that ` +
      `repository first.`
    );
  }
  try {
    await git(["check-ignore", "-q", "--no-index", ignored.dir]);
    return undefined;
  } catch (error) {
    if (!gitAnsweredNo(error)) throw error;
  }
  return (
    `the repository behind ${checkout} does not ignore the directory "${ignored.dir}", though ` +
    `the host writes \`${ignored.rule}\` into its info/exclude. ${ignored.why} A .gitignore ` +
    `in the repository outranks info/exclude, so one of them un-ignores it: remove that ` +
    `line. Nothing here can stop a commit of everything from staging a file git does not ignore.`
  );
}

/**
 * Write `rule` as the last line of the `info/exclude` of the repository `git` runs in. Last,
 * because the last matching pattern wins over a negation above it. It goes in the common git
 * directory, which every worktree shares, and is never removed.
 *
 * @param git Runs git in `cwd`; its output trimmed.
 */
export async function writeExcludeRule(git: (args: string[]) => Promise<string>, cwd: string, rule: string): Promise<void> {
  const common = resolve(cwd, await git(["rev-parse", "--git-common-dir"]));
  const file = join(common, "info", "exclude");
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  // The operator's own lines are kept as they are.
  const lines = before.replace(/\n$/, "").split("\n").filter((line) => line !== rule);
  if (lines.length === 1 && lines[0] === "") lines.pop();
  const after = [...lines, rule].join("\n") + "\n";
  if (after === before) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, after);
}

/**
 * Whether this checkout looks like a `git worktree add` killed part-way: no `.git`, or tracked
 * files missing and nothing else changed. A tree git can't answer about doesn't look half-built,
 * because unknown never authorises a delete. An exhausted budget is raised, not read as no.
 */
async function looksHalfBuilt(
  checkout: string,
  left: () => number,
  git: (cwd: string, args: string[], timeoutMs: number) => Promise<string>,
): Promise<boolean> {
  if (!existsSync(join(checkout, ".git"))) return true;
  const forListing = left();
  let missing: string;
  try {
    missing = await git(checkout, ["ls-files", "--deleted"], forListing);
  } catch {
    return false;
  }
  if (missing.length === 0) return false;
  const forStatus = left();
  try {
    return everyChangeIsADeletion(await git(checkout, ["status", "--porcelain", "--untracked-files=all"], forStatus));
  } catch {
    return false;
  }
}

/** The first line git (or node) said about a failure. */
export function firstLine(error: unknown): string | undefined {
  return String((error as { stderr?: unknown })?.stderr || (error as Error)?.message || error)
    .split("\n")
    .find((line) => line.trim() !== "")
    ?.trim();
}
