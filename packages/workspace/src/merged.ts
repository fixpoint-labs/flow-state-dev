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
 * host lists, every removal goes through `remove` with its refusals, and the
 * branch is always kept, so a later turn can cut the worktree again. It takes
 * no rows; a removed worktree's row is marked `lost` by its next read.
 */
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { BRANCH_PULL_REQUESTS_TIMEOUT_MS, listBranchPullRequests, type ListedPullRequest } from "./branch-pull-requests";
import { HOST_GIT_PASS, HOST_REMOTE_PASS } from "./child-env";
import { run } from "./exec";
import { scratchDir } from "./held-work";
import { repoOf } from "./land";
import { fetchedFile, type LeftBehind, type ListedWorktree, type WorkspaceHost } from "./local-host";
import { worktreeLockPath } from "./occupancy";
import { WorkspaceRefusedError } from "./refused";
import { pinFetchSettings, type KeptFetchPins } from "./repository";
import { checkRemoteShape } from "./remotes";
import { firstLine, isAncestor, isStrictlyInside, NO_HOOKS, remoteCallConfig } from "./worktree";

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

/** The commit the branch was created at, from its first reflog entry; `undefined` when the reflog doesn't say. */
async function reflogCut(git: Git, branch: string): Promise<string | undefined> {
  const entries = (await git(["reflog", "show", "--format=%H%x09%gs", `refs/heads/${branch}`]).catch(() => "")).split("\n").filter(Boolean);
  const first = entries.at(-1);
  if (first === undefined) return undefined;
  const [commit, subject = ""] = first.split("\t");
  // An expired reflog's oldest entry is some later move, not the cut.
  return subject.startsWith("branch: Created from") ? commit : undefined;
}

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
  const git: Git = async (args) =>
    (await run("git", [...NO_HOOKS, ...args], { cwd: options.repository, timeoutMs, pass: HOST_GIT_PASS })).stdout.trim();
  const ancestor = (a: string, b: string) => isAncestor((_cwd, args) => git(args), options.repository, a, b, timeoutMs);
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
    if (defaultRef !== undefined && (await git(["rev-parse", "--verify", "--quiet", `${defaultRef}^{commit}`]).then(() => true, () => false))) {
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
  const git = async (args: string[]) => (await run("git", [...NO_HOOKS, ...args], { cwd: repository, timeoutMs, pass: HOST_GIT_PASS })).stdout.trim();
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
  const names = [...pins.remotes.keys()];
  const remote = names.includes("origin") ? "origin" : names.length === 1 ? names[0] : undefined;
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
  const scratch = scratchDir();
  try {
    const { branch, commit } = await readRemoteHead(scratch, shape, pins.credentialHelpers, timeoutMs);
    if (branch === undefined || commit === undefined) {
      return { commit: null, defaultRef: `no default branch: ${[...unread, `${remote} names none`].join("; ")}`, github };
    }
    return judged(commit, `${remote}/${branch}`, github);
  } catch (error) {
    return { commit: null, defaultRef: `no default branch: ${[...unread, `${remote} could not be read (${firstLine(error)})`].join("; ")}`, github };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * The remote's own `HEAD`, asked with `ls-remote --symref` from the empty
 * repository `scratch`, so nothing in the repository's shared config (which
 * every run can write) is read.
 */
async function readRemoteHead(
  scratch: string,
  shape: Exclude<ReturnType<typeof checkRemoteShape>, { reason: unknown }>,
  credentialHelpers: ReadonlyArray<readonly [string, string]>,
  timeoutMs: number,
): Promise<{ branch: string | undefined; commit: string | undefined }> {
  const env = { GIT_DIR: scratch, GIT_ALLOW_PROTOCOL: shape.scheme, GIT_SSH_COMMAND: "ssh", GIT_TERMINAL_PROMPT: "0" };
  await run("git", ["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs, env, pass: HOST_GIT_PASS });
  const { stdout } = await run("git", [...remoteCallConfig(shape.scheme, credentialHelpers), "ls-remote", "--symref", "--", shape.url, "HEAD"], {
    cwd: scratch,
    timeoutMs,
    env,
    pass: HOST_REMOTE_PASS,
    gitCredentials: true,
  });
  return {
    branch: /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(stdout)?.[1],
    commit: /^([0-9a-f]{40}(?:[0-9a-f]{24})?)\tHEAD$/m.exec(stdout)?.[1],
  };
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

/**
 * {@link remoteDefaultBranch}, from pins the caller already holds: a host
 * reads the ones it pinned when it started, so nothing a run wrote to the
 * repository's config since is pinned or asked.
 */
export async function pinnedDefaultBranch(
  pins: Pick<KeptFetchPins, "remotes" | "credentialHelpers">,
  repository: string,
  options: { timeoutMs?: number } = {},
): Promise<string | undefined> {
  const names = [...pins.remotes.keys()];
  const remote = names.includes("origin") ? "origin" : names.length === 1 ? names[0] : undefined;
  if (remote === undefined) return undefined;
  const shape = checkRemoteShape(pins.remotes.get(remote)!);
  if ("reason" in shape) throw new Error(`${repository}: the ${remote} remote can't be asked for its default branch (${shape.message}).`);
  const scratch = scratchDir();
  try {
    const { branch } = await readRemoteHead(scratch, shape, pins.credentialHelpers, options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS);
    if (branch === undefined) throw new Error("it names no default branch");
    return `${remote}/${branch}`;
  } catch (error) {
    throw new Error(`${repository}: the ${remote} remote didn't name its default branch (${firstLine(error) ?? "no reason given"}), so there is no base to cut runs from.`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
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
}

/** One worktree as {@link removeMergedWorktrees} judged it. */
export interface SweptWorktree {
  readonly worktree: ListedWorktree;
  /** `failed`: proven merged, and the removal failed for a reason other than one of `remove`'s refusals. */
  readonly outcome: "removed" | "would-remove" | "kept" | "failed";
  /** What decided it: an {@link UnmergedCode}, a refusal of `remove`'s, or why it was never a candidate. */
  readonly code: UnmergedCode | "proven" | "excluded" | "detached" | "primary-checkout" | "uncommitted-work" | (string & {});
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
  /** Each repository the host listed, and what its worktrees were judged against. */
  readonly judgedAgainst: ReadonlyArray<{ readonly repository: string } & MergeTarget>;
  /** How many kept worktrees GitHub was not asked about, whose answer might have proven them. */
  readonly githubUnread: number;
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
  const listed = await host.list();
  const targets = new Map<string, MergeTarget>();
  for (const repository of new Set(listed.map((entry) => entry.repository))) {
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
  for (const worktree of listed) {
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
    if (!proof.merged) {
      keep(proof.code, proof.reason, proof);
      continue;
    }
    if (options.dryRun === true) {
      // Two of `remove`'s refusals, read without taking its locks: uncommitted changes and a held in-use lock.
      // A provision running at this moment (`place-busy`) is not checked; the real run's `remove` is the authority.
      if (worktree.dirty === true) keep("uncommitted-work", `${provenBy(proof)}, but it holds uncommitted changes`, proof);
      else if (existsSync(worktreeLockPath(worktree.cwd))) keep("in-use", `${provenBy(proof)}, but a run is working in it`, proof);
      else swept.push({ worktree, outcome: "would-remove", code: "proven", reason: provenBy(proof), proof });
      continue;
    }
    try {
      const removed = await host.remove({ cwd: worktree.cwd }, { deleteBranch: false });
      swept.push({ worktree, outcome: "removed", code: "proven", reason: provenBy(proof), proof, leftBehind: removed.leftBehind });
    } catch (error) {
      if (error instanceof WorkspaceRefusedError) keep(error.reason, `${provenBy(proof)}, but ${error.message}`, proof);
      else swept.push({ worktree, outcome: "failed", code: "remove-failed", reason: `${provenBy(proof)}, but removing it failed: ${(error as Error).message}`, proof });
    }
  }
  return {
    worktrees: swept,
    judgedAgainst: [...targets].map(([repository, target]) => ({ repository, ...target })),
    githubUnread: swept.filter((entry) => entry.outcome === "kept" && entry.proof?.merged === false && entry.proof.githubUnread).length,
  };
}
