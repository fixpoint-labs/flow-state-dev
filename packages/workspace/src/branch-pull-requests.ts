/**
 * The host's turn-end check for pull requests: ask GitHub, through the host's
 * signed-in `gh`, which pull requests a checkout's branch has, and write the
 * ones the session's record lacks.
 *
 * It is the backstop for core's in-turn recorder, which reads only create
 * calls it understands. A pull request an agent opened another way (a raw API
 * call, an unfamiliar tool) is still on the session's branch, and the session's
 * own branch is by construction the session's work. Rows go through core's one
 * writer, `writePullRequests`, as `source: "branch"`, so a row the recorder
 * already wrote stays one row and keeps the turn that opened it.
 *
 * Only a pull request opened since `openedSince` counts, when the host passes
 * it: a branch an agent switched to may carry pull requests from before the
 * turn, and those are not the turn's.
 *
 * `readPullRequest` is the other question asked here: one pull request, as
 * GitHub has it now (its state, whether it merged, its head). `pullRequestHead`
 * asks it to learn which branch a pull request's work is on, so a run can be
 * started on it, and refuses a fork's; a waiting task asks it whether its pull
 * request merged, a fork's included.
 *
 * Host-side only: this is where the framework talks to GitHub. It never throws.
 * A missing or signed-out `gh`, no repository to ask, or a store that fails
 * comes back as `unavailable` with the reason, for the host to show as a note;
 * it never fails the turn it runs after.
 *
 * The turn-end check's `gh` holds the host's credentials, so it never runs in
 * the run's checkout, whose remotes and config the run can write: it runs in
 * an empty directory and is told the repository (`repository`, from the
 * host's pinned remote, `WorkspaceHost.pullRequestRepository`), as `land`
 * does.
 */
import {
  OBSERVED_PULL_REQUESTS,
  pullRequestRefFromUrl,
  pullRequestRecordedOf,
  pullRequestWritesSettled,
  writePullRequests,
  type PullRequestCollection,
  type PullRequestRef,
} from "@flow-state-dev/core/harness";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import { HOST_REMOTE_PASS } from "./child-env";
import { run } from "./exec";
import { hostGit } from "./host-git";
import { scratchDir } from "./held-work";
import { addWorktreePullRequests, type WorktreeCollection } from "./worktrees";
import { WorkspaceRefusedError } from "./refused";
import { errorText } from "@flow-state-dev/core/helpers";

/** How long the whole check may take, by default: every command it runs shares this one deadline. */
export const BRANCH_PULL_REQUESTS_TIMEOUT_MS = 30_000;

/** Options for {@link recordBranchPullRequests}. */
export interface RecordBranchPullRequestsOptions {
  /** The checkout whose current branch is checked. Only git reads it; `gh` never runs there. */
  readonly cwd: string;
  /**
   * The GitHub repository to ask, as `host/owner/name` (the slug `gh --repo` takes; `gh api` gets it as `--hostname` and the path): the
   * one the host pinned for the checkout (`WorkspaceHost.pullRequestRepository`),
   * never read from the checkout. Absent, nothing is asked and the check is
   * `unavailable`.
   */
  readonly repository?: string;
  /**
   * More branches to check beside the checkout's current one: the branch the
   * host made for the session, which an agent may have left with
   * `git checkout -b`.
   */
  readonly branches?: readonly string[];
  /** The request the rows are stamped with when new. Default: the context's. */
  readonly requestId?: string | null;
  /**
   * Only pull requests GitHub says were created at or after this time (epoch
   * ms) are written; older ones on the branch are left out. Pass the start of
   * the turn or run the check follows. Unset, every pull request on the
   * branches is written.
   */
  readonly openedSince?: number;
  /** The whole check's wall clock, shared by every command it runs. Its own budget, never the turn's abort signal. */
  readonly timeoutMs?: number;
  /** The `gh` to run. Default `"gh"` on `PATH`. */
  readonly gh?: string;
  /**
   * The worktree's row in the user's list (`./worktrees`): what is found is
   * added to its `pullRequests` too. `startedOn` is the pull request the
   * session started on (`start: { pullRequest }`): opened before any turn, it
   * is added to the row whatever `openedSince` says, though not to the
   * session's record.
   */
  readonly worktree?: { readonly collection: WorktreeCollection; readonly key: string; readonly startedOn?: number };
}

/** How a {@link recordBranchPullRequests} call ended. */
export type BranchPullRequestsResult =
  | { readonly status: "recorded"; readonly branches: readonly string[]; readonly pullRequests: readonly PullRequestRef[] }
  | { readonly status: "unavailable"; readonly reason: string };

/** What the check reads off a block's context. */
export interface BranchPullRequestsContext {
  readonly resources?: unknown;
  readonly request?: { readonly identity: { readonly id: string } };
  /** The request's response: the check waits for its in-turn recorder's writes before writing. */
  readonly response?: unknown;
}

/** One pull request as GitHub's REST list returns it; only what is read. */
export interface ListedPullRequest {
  number?: unknown;
  html_url?: unknown;
  title?: unknown;
  state?: unknown;
  draft?: unknown;
  created_at?: unknown;
  merged_at?: unknown;
  head?: { ref?: unknown; sha?: unknown };
  base?: { ref?: unknown; repo?: { default_branch?: unknown } | null };
}

/** Where {@link listBranchPullRequests} asks, and with what. */
export interface ListBranchPullRequestsOptions {
  /** Where `gh` runs. Without {@link repository}, a checkout whose remote `gh` resolves the repository from. */
  readonly cwd: string;
  /** The branch whose pull requests are listed. */
  readonly branch: string;
  /**
   * The repository, as `host/owner/name`, when the caller names it: asked
   * directly, so no checkout's remotes pick it. Absent, `gh` fills it from
   * the remote of the checkout at {@link cwd}.
   */
  readonly repository?: string;
  readonly timeoutMs: number;
  /** The `gh` to run. Default `"gh"` on `PATH`. */
  readonly gh?: string;
  /** The environment names `gh` may see. Default `HOST_REMOTE_PASS`. */
  readonly pass?: readonly string[];
  /** More environment for `gh`. */
  readonly env?: Record<string, string>;
}

/**
 * The pull requests on one branch, open or closed, as GitHub's REST list
 * returns them (`repos/<repo>/pulls?head=<owner>:<branch>&state=all`): the one
 * by-branch read, which the turn-end check and the proof that a worktree's
 * work merged (`./merged`) both make. Only the repository's own branch is
 * matched, so a fork's pull request of the same branch name is never listed.
 *
 * @throws when `gh` fails or answers something that is not a list.
 */
export async function listBranchPullRequests(options: ListBranchPullRequestsOptions): Promise<ListedPullRequest[]> {
  const named = options.repository === undefined ? undefined : /^([^/]+)\/([^/]+)\/([^/]+)$/.exec(options.repository);
  if (options.repository !== undefined && named === null) {
    throw new Error(`${JSON.stringify(options.repository)} is not a repository as host/owner/name.`);
  }
  // Unnamed, `gh` fills `{owner}` and `{repo}` from the checkout's remote.
  const [host, owner, name] = named === undefined || named === null ? [undefined, "{owner}", "{repo}"] : [named[1], named[2], named[3]];
  const { stdout } = await run(
    options.gh ?? "gh",
    [
      "api",
      ...(host === undefined ? [] : ["--hostname", host]),
      `repos/${owner}/${name}/pulls?head=${owner}:${encodeURIComponent(options.branch)}&state=all&per_page=20`,
    ],
    {
      cwd: options.cwd,
      timeoutMs: options.timeoutMs,
      env: { GH_PROMPT_DISABLED: "1", ...options.env },
      pass: options.pass ?? HOST_REMOTE_PASS,
      gitCredentials: true,
    },
  );
  const listed = JSON.parse(stdout) as unknown;
  if (!Array.isArray(listed)) throw new Error("GitHub's answer is not a list of pull requests");
  return listed as ListedPullRequest[];
}

/** How far GitHub's clock may run behind this host's before a pull request opened in the turn reads as older. */
const CLOCK_SLACK_MS = 60_000;

function reasonOf(err: unknown): string {
  const stderr = (err as { stderr?: unknown }).stderr;
  if (typeof stderr === "string" && stderr.trim() !== "") return stderr.trim().split("\n")[0] ?? stderr.trim();
  return errorText(err);
}

/** `host/owner/name` split, or `null` when it is absent or not that shape. */
function repositoryParts(repository: string | undefined): { host: string; owner: string; name: string } | null {
  const parts = repository?.split("/") ?? [];
  if (parts.length !== 3 || parts.some((part) => part === "")) return null;
  const [host, owner, name] = parts as [string, string, string];
  return { host, owner, name };
}

/** A listed pull request as a ref, or `null` when its link is not a pull request's. */
function refOf(listed: ListedPullRequest): PullRequestRef | null {
  const link = typeof listed.html_url === "string" ? pullRequestRefFromUrl(listed.html_url) : null;
  if (link === null) return null;
  const state =
    typeof listed.merged_at === "string" ? "merged" : listed.draft === true && listed.state === "open" ? "draft" : listed.state;
  return {
    ...link,
    title: typeof listed.title === "string" ? listed.title : null,
    state: typeof state === "string" ? state : null,
    branch: typeof listed.head?.ref === "string" ? listed.head.ref : null,
  };
}

/**
 * Find the pull requests on a checkout's branches and write the ones the
 * session's record lacks.
 *
 * The branches are the checkout's current one (unless it is detached) and
 * `options.branches`. Each is asked of GitHub's REST API through `gh api`,
 * in `options.repository`, open or closed, all at once, from an empty
 * directory. Before writing, it waits for the request's in-turn recorder to
 * finish its writes, so a pull request seen in a create call keeps
 * `source: "tool"`.
 *
 * ```ts
 * const repository = await host.pullRequestRepository?.({ cwd: worktree, baseRef });
 * const result = await recordBranchPullRequests(ctx, { cwd: worktree, branches: [sessionBranch], repository });
 * if (result.status === "unavailable") ctx.emit.status(`Pull requests on the branch were not checked: ${result.reason}`);
 * ```
 */
export async function recordBranchPullRequests(
  ctx: BranchPullRequestsContext,
  options: RecordBranchPullRequestsOptions,
): Promise<BranchPullRequestsResult> {
  const collection = (ctx.resources as Record<string, unknown> | undefined)?.[OBSERVED_PULL_REQUESTS] as
    | PullRequestCollection
    | undefined;
  if (typeof collection?.upsert !== "function" || typeof collection.getOptional !== "function") {
    return { status: "unavailable", reason: `the "${OBSERVED_PULL_REQUESTS}" collection is not registered on this flow` };
  }
  const deadline = Date.now() + (options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS);
  // What is left of the one budget, for the next command.
  const left = () => Math.max(1, deadline - Date.now());
  const gh = options.gh ?? "gh";

  const branches = new Set<string>();
  try {
    const head = (await hostGit(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: options.cwd, timeoutMs: left() })).stdout.trim();
    if (head !== "" && head !== "HEAD") branches.add(head);
  } catch (err) {
    return { status: "unavailable", reason: `the checkout's branch can't be read: ${reasonOf(err)}` };
  }
  for (const branch of options.branches ?? []) if (branch !== "") branches.add(branch);
  if (branches.size === 0) return { status: "recorded", branches: [], pullRequests: [] };

  if (repositoryParts(options.repository) === null) {
    return { status: "unavailable", reason: "no GitHub repository is pinned for this checkout, so GitHub was not asked" };
  }
  // An empty directory, so `gh` reads no repository the run can configure; the ceiling keeps it from climbing out.
  let ghDir: string;
  try {
    ghDir = scratchDir();
  } catch (err) {
    return { status: "unavailable", reason: `no empty directory could be made to run gh in: ${reasonOf(err)}` };
  }
  let asked: Array<{ branch: string; listed: ListedPullRequest[] } | { branch: string; error: string }>;
  try {
    asked = await Promise.all(
      [...branches].map(async (branch) => {
        try {
          const listed = await listBranchPullRequests({
            cwd: ghDir,
            branch,
            repository: options.repository,
            timeoutMs: left(),
            gh,
            env: { GIT_CEILING_DIRECTORIES: dirname(ghDir) },
          });
          return { branch, listed };
        } catch (err) {
          return { branch, error: reasonOf(err) };
        }
      }),
    );
  } finally {
    try {
      rmSync(ghDir, { recursive: true, force: true });
    } catch {}
  }
  const found: PullRequestRef[] = [];
  // Every pull request GitHub listed, before the turn cutoff: the row's known
  // ones are refreshed from it, so a merge or close a later turn sees lands.
  const listed: PullRequestRef[] = [];
  for (const answer of asked) {
    if ("error" in answer) {
      return { status: "unavailable", reason: `GitHub could not be asked about branch ${answer.branch}: ${answer.error}` };
    }
    for (const entry of answer.listed) {
      const ref = refOf(entry);
      if (ref === null) continue;
      listed.push(ref);
      const created = typeof entry.created_at === "string" ? Date.parse(entry.created_at) : Number.NaN;
      if (options.openedSince !== undefined && !(created >= options.openedSince - CLOCK_SLACK_MS)) continue;
      found.push(ref);
    }
  }

  await pullRequestWritesSettled(ctx.response);
  try {
    await writePullRequests(collection, found, {
      source: "branch",
      requestId: options.requestId === undefined ? (ctx.request?.identity.id ?? null) : options.requestId,
      onRecorded: pullRequestRecordedOf(ctx.response),
    });
    if (options.worktree !== undefined) {
      const summary = (ref: PullRequestRef) => ({ url: ref.url, number: ref.number, state: ref.state ?? null, title: ref.title ?? null });
      const startedOn = options.worktree.startedOn;
      const seeded = startedOn === undefined ? [] : listed.filter((ref) => ref.number === startedOn && !found.includes(ref));
      await addWorktreePullRequests(options.worktree.collection, options.worktree.key, [...found, ...seeded].map(summary), listed.map(summary));
    }
  } catch (err) {
    return { status: "unavailable", reason: `the pull requests could not be recorded: ${reasonOf(err)}` };
  }
  return { status: "recorded", branches: [...branches], pullRequests: found };
}

/** Options for {@link readPullRequest}. */
export interface ReadPullRequestOptions {
  /**
   * Where `gh` runs. Without {@link repository}, a checkout of the repository
   * the pull request is in: `gh` resolves the repository from its remote.
   */
  readonly cwd: string;
  /** The pull request's number. */
  readonly number: number;
  /** `owner/name`, when known: asked directly, with no remote to resolve. */
  readonly repository?: string;
  /** The forge's host (`github.com`, or a GitHub Enterprise host), passed to `gh` as `--hostname`. Absent, `gh` picks its own default. */
  readonly host?: string;
  /** The wall clock for the one `gh` call. Default {@link BRANCH_PULL_REQUESTS_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /** The `gh` to run. Default `"gh"` on `PATH`. */
  readonly gh?: string;
  /** The GitHub token `gh` asks with (`GH_TOKEN`). Default: the host's own login. */
  readonly token?: string;
}

/** One pull request, as {@link readPullRequest} read it. */
export interface PullRequestRead {
  readonly number: number;
  readonly url: string | null;
  readonly title: string | null;
  /** GitHub's own state: `open` or `closed`. A merged pull request is `closed`, with {@link merged} set. */
  readonly state: "open" | "closed";
  /** Whether it was merged. */
  readonly merged: boolean;
  // FIX-3022.
  /** When it was merged, as GitHub's ISO time; `null` when it wasn't, or GitHub named no time. */
  readonly mergedAt: string | null;
  /** The branch its work is on. */
  readonly branch: string | null;
  /** The branch it merges into; `null` when GitHub named none. */
  readonly base: string | null;
  /** The commit at its head when asked. */
  readonly commit: string | null;
  /** `owner/name` of the repository its head is in; another repository's for a fork's. `null` once that repository is gone. */
  readonly headRepository: string | null;
  /** `owner/name` of the repository it merges into. */
  readonly baseRepository: string | null;
  /** The login that opened it; `null` once that account is gone. */
  readonly author: string | null;
}

/** What GitHub answered for one pull request; `state` is `null` when it named none. */
type FetchedPullRequest = Omit<PullRequestRead, "state"> & { readonly state: PullRequestRead["state"] | null };

/** The one `gh` call both readers make: `repos/<repo>/pulls/<n>`, never refusing a fork's. */
async function fetchPullRequest(options: ReadPullRequestOptions): Promise<FetchedPullRequest> {
  if (!Number.isInteger(options.number) || options.number < 1) {
    throw new WorkspaceRefusedError("pull-request-unreadable", `${JSON.stringify(options.number)} is not a pull request number.`);
  }
  let answer: {
    html_url?: unknown;
    title?: unknown;
    user?: { login?: unknown } | null;
    state?: unknown;
    merged?: unknown;
    merged_at?: unknown;
    head?: { ref?: unknown; sha?: unknown; repo?: { full_name?: unknown } | null };
    base?: { ref?: unknown; repo?: { full_name?: unknown } | null };
  };
  const repo = options.repository ?? "{owner}/{repo}";
  // Named, it is passed on even when it is github.com: left to gh, a `GH_HOST` set for an Enterprise host would win.
  const host = options.host !== undefined ? ["--hostname", options.host] : [];
  try {
    const { stdout } = await run(options.gh ?? "gh", ["api", ...host, `repos/${repo}/pulls/${options.number}`], {
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS,
      env: { GH_PROMPT_DISABLED: "1", ...(options.token === undefined ? {} : { GH_TOKEN: options.token }) },
      pass: HOST_REMOTE_PASS, gitCredentials: true,
    });
    answer = JSON.parse(stdout) as typeof answer;
  } catch (err) {
    throw new WorkspaceRefusedError("pull-request-unreadable", `GitHub could not be asked about pull request #${options.number}: ${reasonOf(err)}`);
  }
  const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);
  return {
    number: options.number,
    url: text(answer.html_url),
    title: text(answer.title),
    state: answer.state === "open" || answer.state === "closed" ? answer.state : null,
    merged: answer.merged === true || typeof answer.merged_at === "string",
    mergedAt: text(answer.merged_at),
    branch: text(answer.head?.ref),
    base: text(answer.base?.ref),
    commit: text(answer.head?.sha),
    headRepository: text(answer.head?.repo?.full_name),
    baseRepository: text(answer.base?.repo?.full_name),
    author: text(answer.user?.login),
  };
}

/** The login `gh` asks GitHub as (`gh api user`). Rejects when it can't say: signed out, or a token of no user. */
export async function gitHubLogin(options: Pick<ReadPullRequestOptions, "cwd" | "host" | "gh" | "token" | "timeoutMs">): Promise<string> {
  const { stdout } = await run(options.gh ?? "gh", ["api", ...(options.host === undefined ? [] : ["--hostname", options.host]), "user"], {
    cwd: options.cwd,
    timeoutMs: options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS,
    env: { GH_PROMPT_DISABLED: "1", ...(options.token === undefined ? {} : { GH_TOKEN: options.token }) },
    pass: HOST_REMOTE_PASS, gitCredentials: true,
  });
  const { login } = JSON.parse(stdout) as { login?: unknown };
  if (typeof login !== "string" || login === "") throw new Error("GitHub named no login.");
  return login;
}

/**
 * One pull request, asked of GitHub through the host's `gh`
 * (`repos/<owner>/<repo>/pulls/<n>`): its state, whether it merged, and its
 * head. A fork's pull request reads like any other.
 *
 * Throws `pull-request-unreadable` when `gh` can't say: missing, signed out,
 * timed out, or an answer that names no state. The caller decides what an
 * unreadable pull request means.
 */
export async function readPullRequest(options: ReadPullRequestOptions): Promise<PullRequestRead> {
  const read = await fetchPullRequest(options);
  if (read.state === null) {
    throw new WorkspaceRefusedError("pull-request-unreadable", `GitHub named no state for pull request #${options.number}.`);
  }
  return { ...read, state: read.state };
}

// FIX-3022.
/** Options for {@link commitInPullRequestHead}. */
export interface CommitInPullRequestHeadOptions {
  /** Where `gh` runs; with no `repository`, `gh` resolves it from this checkout's remote. */
  readonly cwd: string;
  /** `owner/name`, when known. */
  readonly repository?: string;
  /** The forge's host, passed to `gh` as `--hostname`. */
  readonly host?: string;
  /** The pull request's head commit, as GitHub read it. */
  readonly head: string;
  /** The commit asked about. */
  readonly commit: string;
  /** The wall clock for the one `gh` call. Default {@link BRANCH_PULL_REQUESTS_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /** The `gh` to run. Default `"gh"` on `PATH`. */
  readonly gh?: string;
}

/** A full commit id, the only kind a head or a commit is compared by. */
const COMMIT_ID = /^[0-9a-f]{40}$/;

/**
 * Whether a pull request's head holds `commit` in its history, asked of GitHub
 * (`repos/<repo>/compare/<head>...<commit>`), which has every commit pushed to
 * it, those a checkout never fetched included. `true` when GitHub says the two
 * are the same or `commit` is behind the head, `false` when it says `commit`
 * has history the head lacks, and `null` when it can't say (`gh` failed, an
 * answer with no status, or either side not a full commit id).
 */
export async function commitInPullRequestHead(options: CommitInPullRequestHeadOptions): Promise<boolean | null> {
  if (!COMMIT_ID.test(options.head) || !COMMIT_ID.test(options.commit)) return null;
  const repo = options.repository ?? "{owner}/{repo}";
  const host = options.host !== undefined ? ["--hostname", options.host] : [];
  try {
    const { stdout } = await run(options.gh ?? "gh", ["api", ...host, `repos/${repo}/compare/${options.head}...${options.commit}`], {
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS,
      env: { GH_PROMPT_DISABLED: "1" },
      pass: HOST_REMOTE_PASS, gitCredentials: true,
    });
    const status = (JSON.parse(stdout) as { status?: unknown }).status;
    if (status === "identical" || status === "behind") return true;
    if (status === "ahead" || status === "diverged") return false;
    return null;
  } catch {
    return null;
  }
}

/** Options for {@link pullRequestHead}. */
export interface PullRequestHeadOptions {
  /** A checkout of the repository the pull request is in; `gh` resolves the repository from its remote. */
  readonly cwd: string;
  /** The pull request's number. */
  readonly number: number;
  /** The wall clock for the one `gh` call. Default {@link BRANCH_PULL_REQUESTS_TIMEOUT_MS}. */
  readonly timeoutMs?: number;
  /** The `gh` to run. Default `"gh"` on `PATH`. */
  readonly gh?: string;
}

/** A pull request's head, as {@link pullRequestHead} resolves it. */
export interface PullRequestHead {
  /** The branch the pull request's work is on, in the same repository. */
  readonly branch: string;
  /** The commit at its head when asked. */
  readonly commit: string | null;
  readonly url: string | null;
  /** GitHub's state when asked: `open` or `closed`; `null` when it named none. */
  readonly state: "open" | "closed" | null;
  /** Whether it was merged. */
  readonly merged: boolean;
}

/**
 * The branch a pull request's work is on, asked of GitHub through the host's
 * `gh` (the call {@link readPullRequest} makes), so a run can work on it
 * (`PlaceRequest.existing`) and its commits land where the pull request sees
 * them once pushed.
 *
 * Unlike the turn-end check, this one throws: the run cannot start without
 * an answer. Refused, `pull-request-unreadable`, when `gh` can't say, and
 * `pull-request-from-fork` when the head is in another repository, whose
 * branch is not on this one's remote.
 */
export async function pullRequestHead(options: PullRequestHeadOptions): Promise<PullRequestHead> {
  const read = await fetchPullRequest(options);
  const branch = read.branch;
  if (branch === null) {
    throw new WorkspaceRefusedError("pull-request-unreadable", `GitHub named no head branch for pull request #${options.number}.`);
  }
  const head = read.headRepository;
  const base = read.baseRepository;
  if (head === null || head !== base) {
    throw new WorkspaceRefusedError(
      "pull-request-from-fork",
      `pull request #${options.number} comes from ${head ?? "a repository that no longer exists"}, ` +
        `not ${String(base)}: its branch "${branch}" is not on this repository's remote, so a run can't work on it here.`,
    );
  }
  return { branch, commit: read.commit, url: read.url, state: read.state, merged: read.merged };
}
