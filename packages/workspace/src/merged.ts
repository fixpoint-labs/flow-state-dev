/**
 * Whether a worktree's work has merged, and the sweep that removes the
 * worktrees whose work has.
 *
 * **The proof** ({@link workMerged}) is the one answer to "did this branch's
 * work merge?". Unproven means kept: a worktree is only ever taken on positive
 * evidence, never because git finds its tip reachable from the default branch
 * (a worker that has just started has an empty branch at the base, which is
 * reachable, and a squash merge never is). Three gates, all of them:
 *
 * 1. **A commit of its own.** The branch has commits past where it was cut:
 *    the cut point the caller knows (a row's `baseCommit`), else the branch's
 *    first reflog entry. No cut point to read is unproven. Without this, a
 *    branch cut at another branch's tip reads as merged once that branch does.
 * 2. **The merge is seen.** Git: the tip is reachable from the default
 *    branch's tip, as a source no run can write reports it, and is not on
 *    its first-parent line, so a merge brought it in as its second parent. Or GitHub: a pull request on the branch merged into
 *    the repository's default branch, and the tip is its head or older. A
 *    fast-forward leaves no merge to see, so it is never proven.
 * 3. **Nothing open.** No pull request on the branch is still open.
 *
 * GitHub is asked through the host's `gh`, in an empty directory of its own
 * with the repository named (`host/owner/name`), as `land` asks it, so a
 * checkout's own remotes never pick the repository. A failed read is never
 * proof: the git half still stands, and the answer says GitHub was not asked.
 *
 * **The sweep** ({@link removeMergedWorktrees}) is a function over a host's
 * `list` and `remove`, not a member of the host: candidates are only what the
 * host lists, narrowed by the caller's `finished` when it knows who each was
 * made for, every removal goes through `remove` with its refusals, and the
 * branch is always kept, so a later turn can cut the worktree again. Handed
 * no rows, it leaves a removed worktree's row to be marked `lost` by its next read.
 */
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { BRANCH_PULL_REQUESTS_TIMEOUT_MS, listBranchPullRequests, type ListedPullRequest } from "./branch-pull-requests";
import { HOST_REMOTE_PASS } from "./child-env";
import { handMadeIgnored } from "./hand-made-ignored";
import { run } from "./exec";
import { scratchDir } from "./held-work";
import { isCommit, repoOf } from "./land";
import { fetchedFile, type LeftBehind, type ListedWorktree, type RemoveOptions, type WorkspaceHost } from "./local-host";
import { worktreeLockPath } from "./occupancy";
import { WorkspaceRefusedError } from "./refused";
import { pinnedDefaultBranch, readRemoteHead, singleRemote } from "./remote-default";
import { pinFetchSettings } from "./repository";
import { checkRemoteShape } from "./remotes";
import { hostGitText } from "./host-git";
import { firstLine, isAncestor, isStrictlyInside, reflogCut } from "./worktree";

/** Options for {@link workMerged}. */
export interface WorkMergedOptions {
  /** Any directory of the repository: a checkout of it, or its git directory. */
  readonly repository: string;
  /** The local branch whose work is judged. */
  readonly branch: string;
  /**
   * The default branch's tip the git half judges against: a commit from a
   * source no run can write ({@link mergeTarget}'s `commit`), not a ref in a
   * git directory every worktree shares, which a run can move onto a merge
   * of its own making. `null` or absent: the git half is skipped, and only
   * GitHub can prove a merge.
   */
  readonly defaultRef?: string | null;
  /**
   * Where the branch was cut, when the caller knows it (a worktree row's
   * `baseCommit`). Absent: the commit the branch's first reflog entry
   * created it at. Neither: unproven.
   */
  readonly cutPoint?: string | null;
  /**
   * The GitHub repository to ask, as `host/owner/name` (`gh`'s `--repo`),
   * with the `gh` to ask it through. `null` or absent: GitHub is not asked.
   */
  readonly github?: {
    readonly repository: string;
    /** The `gh` to run. Default `"gh"` on `PATH`. */
    readonly gh?: string;
    /** The environment names `gh` may see. Default `HOST_REMOTE_PASS`. */
    readonly pass?: readonly string[];
  } | null;
  /** The wall clock for each git and `gh` call. Default {@link BRANCH_PULL_REQUESTS_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
}

/** Why {@link workMerged} kept a branch: each case its own code, with a sentence for a person. */
export type UnmergedCode =
  | "branch-gone"
  | "no-cut-point"
  | "no-own-commit"
  | "open-pull-request"
  | "past-merged-head"
  | "fast-forward"
  | "not-merged";

/** What {@link workMerged} answered. */
export type MergedProof =
  | { readonly merged: true; readonly by: "pull-request"; readonly number: number; readonly url: string | null }
  | { readonly merged: true; readonly by: "merge-commit"; readonly commit: string }
  | {
      readonly merged: false;
      readonly code: UnmergedCode;
      readonly reason: string;
      /** GitHub was not asked (none named, or the read failed), and its answer might have proven the merge. */
      readonly githubUnread: boolean;
    };

type Git = (args: string[]) => Promise<string>;

/**
 * Whether `branch`'s work has merged, by the three gates in this file's
 * header. Never throws: what can't be read is unproven, with the reason.
 *
 * ```ts
 * const proof = await workMerged({ repository, branch: "feat/export", defaultRef: "refs/remotes/origin/main", github: { repository: "github.com/acme/app" } });
 * if (proof.merged) console.log(proof.by === "pull-request" ? `PR #${proof.number}` : `merge ${proof.commit}`);
 * ```
 */
export async function workMerged(options: WorkMergedOptions): Promise<MergedProof> {
  const timeoutMs = options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS;
  const git: Git = (args) => hostGitText(() => timeoutMs)(options.repository, args);
  const ancestor = (a: string, b: string) => isAncestor((_cwd, args) => git(args), options.repository, a, b);
  const kept = (code: UnmergedCode, reason: string, githubUnread = false): MergedProof => ({ merged: false, code, reason, githubUnread });
  const { branch } = options;

  try {
    let tip: string;
    try {
      tip = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    } catch {
      return kept("branch-gone", `branch ${branch} is not in the repository`);
    }

    // Gate 1: a commit of its own past where it was cut.
    const cut = options.cutPoint ?? (await reflogCut(git, branch));
    if (cut === undefined) return kept("no-cut-point", `nothing records where ${branch} was cut, so its own commits can't be told`);
    const own = Number(await git(["rev-list", "--count", `${cut}..${tip}`]).catch(() => "NaN"));
    if (Number.isNaN(own)) return kept("no-cut-point", `${branch}'s cut point ${cut.slice(0, 12)} can't be read`);
    if (own === 0) return kept("no-own-commit", `no commit of its own since it was cut at ${cut.slice(0, 12)}`);

    // GitHub, when named: what is open, and what merged.
    let listed: ListedPullRequest[] | undefined;
    let unread: string | undefined;
    if (options.github == null) {
      unread = "no GitHub repository is named for it";
    } else {
      const ghDir = scratchDir();
      try {
        listed = await listBranchPullRequests({
          cwd: ghDir,
          branch,
          repository: options.github.repository,
          timeoutMs,
          ...(options.github.gh !== undefined ? { gh: options.github.gh } : {}),
          pass: options.github.pass ?? HOST_REMOTE_PASS,
          // gh never looks for a repository above its own empty directory.
          env: { GIT_CEILING_DIRECTORIES: dirname(ghDir) },
        });
      } catch (error) {
        const stderr = (error as { stderr?: unknown }).stderr;
        unread = `GitHub could not be asked: ${(typeof stderr === "string" && stderr.trim() !== "" ? stderr.trim().split("\n")[0] : (error as Error).message) ?? "no answer"}`;
      } finally {
        rmSync(ghDir, { recursive: true, force: true });
      }
    }

    // Gate 3: nothing open.
    const open = listed?.find((pr) => pr.state === "open");
    if (open !== undefined) return kept("open-pull-request", `pull request #${String(open.number)} is still open`);

    // Gate 2, git: brought in as a merge's second parent, judged against one ref both times.
    const defaultRef = options.defaultRef ?? undefined;
    let fastForward = false;
    if (defaultRef !== undefined && (await isCommit((_cwd, args) => git(args), options.repository, defaultRef))) {
      if (await ancestor(tip, defaultRef)) {
        // The first-parent line newer than the tip's parents: the tip is on it only if it was never a side of a merge.
        const line = (await git(["rev-list", "--first-parent", defaultRef, "--not", `${tip}^@`])).split("\n");
        if (line.includes(tip)) {
          fastForward = true;
        } else {
          const merge = (await git(["rev-list", "--first-parent", "--ancestry-path", "--reverse", `${tip}..${defaultRef}`])).split("\n")[0];
          return { merged: true, by: "merge-commit", commit: merge || tip };
        }
      }
    }

    // Gate 2, GitHub: merged into the default branch, the tip its head or older.
    let pastHead: { number: unknown; count: number } | undefined;
    let otherBase: { number: unknown; base: string } | undefined;
    for (const pr of listed ?? []) {
      if (typeof pr.merged_at !== "string") continue;
      const head = typeof pr.head?.sha === "string" ? pr.head.sha : undefined;
      const base = typeof pr.base?.ref === "string" ? pr.base.ref : undefined;
      const defaultBranch = typeof pr.base?.repo?.default_branch === "string" ? pr.base.repo.default_branch : undefined;
      if (base === undefined || base !== defaultBranch) {
        otherBase ??= { number: pr.number, base: base ?? "an unnamed branch" };
        continue;
      }
      // A head the local objects lack can't be compared: unproven.
      if (head === undefined || !(await git(["cat-file", "-e", `${head}^{commit}`]).then(() => true, () => false))) continue;
      if (tip === head || (await ancestor(tip, head))) {
        return { merged: true, by: "pull-request", number: Number(pr.number), url: typeof pr.html_url === "string" ? pr.html_url : null };
      }
      pastHead ??= { number: pr.number, count: Number(await git(["rev-list", "--count", `${head}..${tip}`]).catch(() => "0")) };
    }

    if (pastHead !== undefined) {
      return kept("past-merged-head", `${pastHead.count} commit${pastHead.count === 1 ? "" : "s"} past merged pull request #${String(pastHead.number)}'s head`);
    }
    if (fastForward) {
      return kept(
        "fast-forward",
        `on ${defaultRef}'s first-parent line: a fast-forward leaves no merge to see` + (unread === undefined ? "" : `, and ${unread}`),
        unread !== undefined,
      );
    }
    if (otherBase !== undefined) {
      return kept("not-merged", `pull request #${String(otherBase.number)} merged into ${otherBase.base}, not the default branch`);
    }
    const against = defaultRef === undefined ? "no default branch to judge against" : `not merged into ${defaultRef} by a merge commit`;
    return unread === undefined
      ? kept("not-merged", `no merged pull request, and ${against}`)
      : kept("not-merged", `${against}, and ${unread}`, true);
  } catch (error) {
    return kept("not-merged", `git could not be read: ${(error as Error).message.split("\n")[0]}`);
  }
}

/** What a host's repository is judged against, as {@link mergeTarget} reads it. */
export interface MergeTarget {
  /**
   * The commit the git half judges against: the tip of the default branch as
   * a source no run can write reports it. `null` when there is none, and the
   * git half proves nothing.
   */
  readonly commit: string | null;
  /** The default branch that commit is the tip of, for a person (`origin/main`), or why there is none. */
  readonly defaultRef: string;
  /** The GitHub repository (`host/owner/name`) its pinned remote names; `null` when it names none. */
  readonly github: string | null;
}

/**
 * What `repository`, one a host on `root` cuts worktrees from, is judged
 * against.
 *
 * Never a ref in the repository: every run's worktree shares its git
 * directory, and a run can move `refs/remotes/origin/main` onto a merge it
 * made of another worktree's tip. A host's clone: the tip its last fetch
 * stamped beside it, in the host's root, and no GitHub repository (a clone
 * keeps no pinned remote). A listed repository: its pinned remote (`origin`,
 * or the only one) and the GitHub repository that remote's URL names; the
 * default branch's tip as GitHub reports it, else as the pinned URL does
 * (`ls-remote` from an empty repository of its own, so the repository's
 * config is never read). A tip this repository hasn't fetched, or a remote
 * that doesn't answer, is no commit. Nothing is fetched.
 */
export async function mergeTarget(
  root: string,
  repository: string,
  options: { timeoutMs?: number; gh?: string } = {},
): Promise<MergeTarget> {
  const timeoutMs = options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS;
  const git = (args: string[]) => hostGitText(() => timeoutMs)(repository, args);
  const isCommitId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(value);
  const judged = async (commit: string, name: string, github: string | null): Promise<MergeTarget> =>
    (await git(["cat-file", "-e", `${commit}^{commit}`]).then(() => true, () => false))
      ? { commit, defaultRef: name, github }
      : { commit: null, defaultRef: `${name} at ${commit.slice(0, 12)}, which this repository hasn't fetched`, github };

  if ((await git(["rev-parse", "--is-bare-repository"]).catch(() => "")) === "true") {
    let stamp: { branch?: unknown; commit?: unknown } = {};
    try {
      stamp = JSON.parse(readFileSync(fetchedFile(repository), "utf8")) as typeof stamp;
    } catch {}
    if (typeof stamp.branch !== "string" || !isCommitId(stamp.commit)) {
      return { commit: null, defaultRef: "no default branch: the clone's last fetch recorded no tip", github: null };
    }
    return judged(stamp.commit, `origin/${stamp.branch} as last fetched`, null);
  }

  const pins = pinFetchSettings(root, repository);
  const remote = singleRemote(pins);
  if (remote === undefined) return { commit: null, defaultRef: "no default branch: no single pinned remote", github: null };
  const url = pins.remotes.get(remote)!;
  const github = repoOf(url) ?? null;
  const unread: string[] = [];

  if (github !== null) {
    const [host, owner, name] = github.split("/");
    const ghDir = scratchDir();
    try {
      const { stdout } = await run(options.gh ?? "gh", ["api", "--hostname", host!, `repos/${owner}/${name}/commits/HEAD`], {
        cwd: ghDir,
        timeoutMs,
        env: { GH_PROMPT_DISABLED: "1", GIT_CEILING_DIRECTORIES: dirname(ghDir) },
        pass: HOST_REMOTE_PASS,
        gitCredentials: true,
      });
      const sha = (JSON.parse(stdout) as { sha?: unknown }).sha;
      if (isCommitId(sha)) return judged(sha, `${github}'s default branch`, github);
      unread.push("GitHub named no default-branch commit");
    } catch (error) {
      unread.push(`GitHub could not be read (${firstLine(error)})`);
    } finally {
      rmSync(ghDir, { recursive: true, force: true });
    }
  }

  const shape = checkRemoteShape(url);
  if ("reason" in shape) return { commit: null, defaultRef: `no default branch: ${[...unread, shape.message].join("; ")}`, github };
  try {
    const { branch, commit } = await readRemoteHead(shape, { credentialHelpers: pins.credentialHelpers, left: () => timeoutMs });
    if (branch === undefined || commit === undefined) {
      return { commit: null, defaultRef: `no default branch: ${[...unread, `${remote} names none`].join("; ")}`, github };
    }
    return judged(commit, `${remote}/${branch}`, github);
  } catch (error) {
    return { commit: null, defaultRef: `no default branch: ${[...unread, `${remote} could not be read (${firstLine(error)})`].join("; ")}`, github };
  }
}

/**
 * The base a host cuts runs from, rather than whatever the repository has
 * checked out (a `preview/<user>` branch merging every run in flight, say):
 * the pinned remote's default branch, as the remote names it now, spelled
 * `<remote>/<branch>`, so the host fetches it fresh before each cut and never
 * reads a tracking ref a run can move. `refs/remotes/origin/HEAD` is not read:
 * any worktree can repoint or delete it.
 *
 * `undefined` when the repository pins no single remote (`origin`, or the only
 * one): there is nothing to fetch, and the host keeps cutting from `HEAD`.
 *
 * @throws When the repository pins a remote that doesn't name its default
 *   branch: starting on `HEAD` then would cut from whatever is checked out.
 */
export async function remoteDefaultBranch(root: string, repository: string, options: { timeoutMs?: number } = {}): Promise<string | undefined> {
  return await pinnedDefaultBranch(pinFetchSettings(root, repository), repository, options);
}

/** Options for {@link removeMergedWorktrees}. */
export interface RemoveMergedOptions {
  /** Judge and report, removing nothing. */
  readonly dryRun?: boolean;
  /** The `gh` to ask GitHub through. Default `"gh"` on `PATH`. */
  readonly gh?: string;
  /** Directories never taken, with every worktree they sit in: the caller's own working directory, say. */
  readonly exclude?: readonly string[];
  /** The wall clock for each git and `gh` call. */
  readonly timeoutMs?: number;
  /** The proof each worktree is judged by. Default {@link workMerged}; a goal's control swaps it. */
  readonly prove?: (options: WorkMergedOptions) => Promise<MergedProof>;
  /**
   * Whether whoever the worktree was made for is done with it. Asked before a
   * worktree is judged, and again under the host's locks just before it is
   * removed (`RemoveOptions.confirm`). `false` keeps it, `still-needed`.
   * Absent: every worktree is judged on its work alone.
   */
  readonly finished?: (worktree: ListedWorktree) => Promise<boolean>;
  /**
   * Take a worktree whose branch has no commit of its own, too: there is
   * nothing in it to merge. Needs `finished`, since a run that has just
   * started looks the same.
   */
  readonly takeUnchanged?: boolean;
  /**
   * Folders (from each worktree's root, `/` between names) the caller's own app
   * writes and makes again, which go with a worktree beside the output a build
   * or an install makes (`node_modules`, `dist`, `.next` and the like).
   * A worktree holding any other file git ignores, a design mockup say, is
   * kept, and so is one whose ignored files can't be read.
   */
  readonly rebuildable?: readonly string[];
  /** Handed to each removal: the user's rows, and whether harnesses keep their conversations (`RemoveOptions`). */
  readonly removal?: Pick<RemoveOptions, "worktrees" | "keepHarnessState">;
}

/** One worktree as {@link removeMergedWorktrees} judged it. */
export interface SweptWorktree {
  readonly worktree: ListedWorktree;
  /** `failed`: proven merged, and the removal failed for a reason other than one of `remove`'s refusals. */
  readonly outcome: "removed" | "would-remove" | "kept" | "failed";
  /** What decided it: an {@link UnmergedCode}, a refusal of `remove`'s, or why it was never a candidate. */
  readonly code: UnmergedCode | "proven" | "excluded" | "still-needed" | "unchanged" | "hand-made-ignored" | "detached" | "primary-checkout" | "uncommitted-work" | (string & {});
  /** A sentence for a person: the pull request or merge commit that proved it, or why it was kept. */
  readonly reason: string;
  /** The proof, for a worktree that was judged. */
  readonly proof?: MergedProof;
  /** For a removed worktree: what the host's removal hooks kept for it and could not take. */
  readonly leftBehind?: readonly LeftBehind[];
}

/** What {@link removeMergedWorktrees} did. */
export interface RemoveMergedReport {
  readonly worktrees: readonly SweptWorktree[];
  /** Each repository with a worktree to judge, and what its worktrees were judged against. */
  readonly judgedAgainst: ReadonlyArray<{ readonly repository: string } & MergeTarget>;
  /** How many kept worktrees GitHub was not asked about, whose answer might have proven them. */
  readonly githubUnread: number;
}

/** The first few of `paths`, for a sentence. */
function named(paths: readonly string[]): string {
  return paths.length <= 3 ? paths.join(", ") : `${paths.slice(0, 3).join(", ")} and ${paths.length - 3} more`;
}

/** What proved a merge, for a person. */
function provenBy(proof: Extract<MergedProof, { merged: true }>): string {
  return proof.by === "pull-request" ? `pull request #${proof.number} merged, nothing past its head` : `merged by ${proof.commit.slice(0, 12)}`;
}

/**
 * Remove every worktree `host` lists whose work has merged ({@link workMerged}),
 * through `host.remove`, keeping each branch. Every other worktree is kept and
 * named with its reason; a refusal of `remove`'s (uncommitted work, a run in
 * it, a provision of it) keeps that one and the sweep goes on. Never takes a
 * detached HEAD, a repository's own checkout, or a worktree an `exclude`
 * directory is in.
 *
 * ```ts
 * const report = await removeMergedWorktrees(host, { dryRun: true, exclude: [process.cwd()] });
 * for (const swept of report.worktrees) console.log(swept.outcome, swept.worktree.cwd, swept.reason);
 * ```
 */
export async function removeMergedWorktrees(host: WorkspaceHost, options: RemoveMergedOptions = {}): Promise<RemoveMergedReport> {
  if (host.list === undefined || host.remove === undefined) {
    throw new Error("this workspace host can't list or remove worktrees, so none can be swept.");
  }
  const prove = options.prove ?? workMerged;
  const timing = options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {};
  const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);
  const exclude = (options.exclude ?? []).map(real);
  if (options.takeUnchanged === true && options.finished === undefined) {
    throw new Error("`takeUnchanged` needs `finished`: a worktree whose run has just started has no commit either.");
  }
  const { finished } = options;
  /** Why the files git ignores in `cwd` keep it, or `undefined` when none do: asked before a removal and again under the host's locks. */
  const ignoredKeeps = async (cwd: string): Promise<string | undefined> => {
    if (!existsSync(cwd)) return undefined;
    const held = await handMadeIgnored(cwd, { ...timing, ...(options.rebuildable !== undefined ? { rebuildable: options.rebuildable } : {}) });
    if (held === null) return "the files git ignores in it couldn't be read, so none are known to be rebuildable";
    return held.length > 0 ? `it holds files git ignores that nothing rebuilds: ${named(held)}` : undefined;
  };
  const listed: Array<ListedWorktree & { needed?: true }> = [];
  for (const worktree of await host.list()) listed.push(finished === undefined || (await finished(worktree)) ? worktree : { ...worktree, needed: true });
  const targets = new Map<string, MergeTarget>();
  for (const repository of new Set(listed.filter((entry) => entry.needed !== true).map((entry) => entry.repository))) {
    targets.set(
      repository,
      await mergeTarget(host.root, repository, { ...timing, ...(options.gh !== undefined ? { gh: options.gh } : {}) }).catch((error: Error) => ({
        commit: null,
        defaultRef: `no default branch: ${error.message.split("\n")[0]}`,
        github: null,
      })),
    );
  }

  const swept: SweptWorktree[] = [];
  for (const { needed, ...worktree } of listed) {
    const keep = (code: SweptWorktree["code"], reason: string, proof?: MergedProof) =>
      swept.push({ worktree, outcome: "kept", code, reason, ...(proof !== undefined ? { proof } : {}) });
    if (exclude.some((dir) => dir === worktree.cwd || isStrictlyInside(dir, worktree.cwd))) {
      keep("excluded", "the command runs from inside it");
      continue;
    }
    if (worktree.cwd === real(worktree.repository)) {
      keep("primary-checkout", "it is the repository's own checkout");
      continue;
    }
    if (needed === true) {
      keep("still-needed", "what it was made for isn't done with it");
      continue;
    }
    if (worktree.branch === null) {
      keep("detached", "detached HEAD: no branch to prove merged");
      continue;
    }
    const target = targets.get(worktree.repository)!;
    const proof = await prove({
      repository: worktree.repository,
      branch: worktree.branch,
      defaultRef: target.commit,
      github: target.github === null ? null : { repository: target.github, ...(options.gh !== undefined ? { gh: options.gh } : {}) },
      ...timing,
    });
    const unchanged = !proof.merged && proof.code === "no-own-commit" && options.takeUnchanged === true;
    if (!proof.merged && !unchanged) {
      keep(proof.code, proof.reason, proof);
      continue;
    }
    const why = proof.merged ? provenBy(proof) : proof.reason;
    const code = proof.merged ? "proven" : "unchanged";
    const keeps = await ignoredKeeps(worktree.cwd);
    if (keeps !== undefined) {
      keep("hand-made-ignored", `${why}, but ${keeps}`, proof);
      continue;
    }
    if (options.dryRun === true) {
      // Two of `remove`'s refusals, read without taking its locks: uncommitted changes and a held in-use lock.
      // A provision running at this moment (`place-busy`) is not checked; the real run's `remove` is the authority.
      if (worktree.dirty === true) keep("uncommitted-work", `${why}, but it holds uncommitted changes`, proof);
      else if (existsSync(worktreeLockPath(worktree.cwd))) keep("in-use", `${why}, but a run is working in it`, proof);
      else if (worktree.locked) keep("locked", `${why}, but git has it locked`, proof);
      else swept.push({ worktree, outcome: "would-remove", code, reason: why, proof });
      continue;
    }
    // What `confirm` found, set inside the host's call (a holder, as a closure's assignment doesn't narrow).
    const asked: { keeps?: string } = {};
    try {
      const removed = await host.remove(
        { cwd: worktree.cwd },
        {
          ...options.removal,
          deleteBranch: false,
          // The proof is of the commit listed: one made since (a message to an ended run) is not proven.
          // A file written since the sweep looked (a message to an ended run) is not judged either.
          confirm: async (now) => {
            if (now.branch !== worktree.branch || now.head !== worktree.head || (finished !== undefined && !(await finished(worktree)))) return false;
            asked.keeps = await ignoredKeeps(worktree.cwd);
            return asked.keeps === undefined;
          },
        },
      );
      swept.push({ worktree, outcome: "removed", code, reason: why, proof, leftBehind: removed.leftBehind });
    } catch (error) {
      if (error instanceof WorkspaceRefusedError) {
        // `confirm` answered no because of what it found in the ignored files: say that, not "needed again".
        if (asked.keeps !== undefined) keep("hand-made-ignored", `${why}, but ${asked.keeps}`, proof);
        else keep(error.reason, `${why}, but ${error.message}`, proof);
      } else swept.push({ worktree, outcome: "failed", code: "remove-failed", reason: `${why}, but removing it failed: ${(error as Error).message}`, proof });
    }
  }
  return {
    worktrees: swept,
    judgedAgainst: [...targets].map(([repository, target]) => ({ repository, ...target })),
    githubUnread: swept.filter((entry) => entry.outcome === "kept" && entry.proof?.merged === false && entry.proof.githubUnread).length,
  };
}
