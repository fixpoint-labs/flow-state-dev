// FIX-2578.
/**
 * The pure and host-side halves of a task waiting on its pull requests
 * (`awaitPullRequests`): which pull requests are the task's, what
 * GitHub says of each, and what that means for the task.
 *
 * The manager decides when (`./manager`, its settle and the wake its wait
 * owes); this module holds the pieces both call, so the two read and decide
 * one way:
 *
 * - {@link taskPullRequests}: the session's pull-request record's rows
 *   stamped with one of the task's requests, in any state.
 * - {@link waitedPullRequests}: the rows a wait names, by key.
 * - {@link readPullRequestStates}: each read from GitHub through the host's
 *   `gh` (`readPullRequest`), inside one deadline, its live state written
 *   back to the record; unreadable when any one can't be read.
 * - {@link refreshRecordedPullRequests}: every entry of the record not yet
 *   ended, read again from GitHub and its state and title written back, for a
 *   screen that lists them after their task's wait (or the task) is gone.
 * - {@link pullRequestsVerdict}: hold, complete, or cancel.
 */
import {
  OBSERVED_PULL_REQUESTS,
  pullRequestKey,
  writePullRequests,
  type PullRequestCollection,
  type RecordedPullRequest,
} from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import { readPullRequest } from "@flow-state-dev/workspace";
import { isIP } from "node:net";

/** The reason a task whose pull requests all closed without merging is cancelled with (D2). */
export const CLOSED_WITHOUT_MERGING = "its pull request was closed without merging";

/** One pull request a task opened, as the session's record keeps it. */
export interface TaskPullRequest {
  /** Its key in the record (`pullRequestKey`). */
  readonly key: string;
  readonly host: string;
  /** `owner/name`. */
  readonly repository: string;
  readonly number: number;
  readonly url: string | null;
  readonly title: string | null;
}

/** A task's pull request as GitHub has it now. */
export interface PullRequestRead extends TaskPullRequest {
  readonly state: "open" | "merged" | "closed";
  // FIX-3022.
  /** The commit at its head when read, as GitHub names it; `null` when it named none. */
  readonly head: string | null;
  /** The branch its work is on, and the one it merges into, as GitHub names them; `null` when it named none. */
  readonly branch: string | null;
  readonly base: string | null;
  /** When it merged, as GitHub's ISO time; `null` when it hasn't, or GitHub named no time. */
  readonly mergedAt: string | null;
}

/** What the record's collection ref offers here: the write path's slice, and a listing. */
type RecordCollection = PullRequestCollection & {
  list(prefix?: string): Promise<ReadonlyArray<{ readonly state: Record<string, unknown> }>>;
};

function recordOf(ctx: Pick<BlockContext, "resources">): RecordCollection | undefined {
  const collection = ctx.resources?.[OBSERVED_PULL_REQUESTS] as RecordCollection | undefined;
  return typeof collection?.list === "function" && typeof collection.getOptional === "function" ? collection : undefined;
}

/** A record row as a task pull request, or `undefined` when it names no host, repository or number. */
function pullRequestOf(state: Record<string, unknown>): TaskPullRequest | undefined {
  const { host, repository, number, url, title } = state;
  if (typeof host !== "string" || typeof repository !== "string" || typeof number !== "number") return undefined;
  const [owner, name] = repository.split("/");
  if (owner === undefined || name === undefined || owner === "" || name === "") return undefined;
  return {
    key: pullRequestKey({ host, owner, name, number }),
    host,
    repository,
    number,
    url: typeof url === "string" ? url : null,
    title: typeof title === "string" ? title : null,
  };
}

/**
 * The task's pull requests: every row of the session's record stamped with
 * one of `requestIds`, whatever state it was seen in, oldest first. A
 * session is shared by a task and its follow-ups, so the stamp, not the
 * session, says whose a pull request is. `[]` when the record isn't
 * registered.
 */
export async function taskPullRequests(ctx: Pick<BlockContext, "resources">, requestIds: readonly string[]): Promise<TaskPullRequest[]> {
  const record = recordOf(ctx);
  if (record === undefined || requestIds.length === 0) return [];
  const mine = new Set(requestIds);
  // The record is the session's and small; it has no index by request to read through.
  const rows = (await record.list())
    .map((ref) => ref.state)
    .filter((state) => typeof state.requestId === "string" && mine.has(state.requestId))
    .sort((a, b) => Number(a.firstSeenAt ?? 0) - Number(b.firstSeenAt ?? 0));
  return rows.map(pullRequestOf).filter((pr): pr is TaskPullRequest => pr !== undefined);
}

// FIX-3008.
/**
 * The session's recorded pull requests a run follows again: every row, whoever
 * recorded it, not seen merged or closed. A follow-up task shares its session
 * with the task before it, and a follow is bound to the task that made it, so
 * each run re-follows them for its own task. `[]` when the record isn't
 * registered.
 */
export async function sessionPullRequestsToFollow(ctx: Pick<BlockContext, "resources">): Promise<RecordedPullRequest[]> {
  const record = recordOf(ctx);
  if (record === undefined) return [];
  return (await record.list())
    .map((ref) => ref.state)
    .filter((state) => state.state !== "merged" && state.state !== "closed")
    .flatMap((state): RecordedPullRequest[] => {
      const pr = pullRequestOf(state);
      if (pr === undefined || pr.url === null) return [];
      const [owner, name] = pr.repository.split("/") as [string, string];
      return [
        {
          key: pr.key,
          host: pr.host,
          owner,
          name,
          number: pr.number,
          url: pr.url,
          title: pr.title,
          state: typeof state.state === "string" ? state.state : null,
          branch: typeof state.branch === "string" ? state.branch : null,
        },
      ];
    });
}

/** The record's rows for `keys`, the pull requests a wait names, in its order; a key with no row is left out. */
export async function waitedPullRequests(ctx: Pick<BlockContext, "resources">, keys: readonly string[]): Promise<TaskPullRequest[]> {
  const record = recordOf(ctx);
  if (record === undefined) return [];
  const found: TaskPullRequest[] = [];
  for (const key of keys) {
    const state = (await record.getOptional(key))?.state;
    const pr = state === undefined ? undefined : pullRequestOf(state);
    if (pr !== undefined) found.push(pr);
  }
  return found;
}

/**
 * Read each of `prs` from GitHub, through the host's `gh`, inside one
 * deadline of `timeoutMs`. Each read state is written back to the record, so a
 * screen shows *merged* once it was read merged. Any one that can't be read
 * makes the whole read `unreadable`: a task never settles on part of its
 * pull requests. One whose host isn't `github.com` or the operator's
 * `GH_HOST` is never asked, and is unreadable.
 */
export async function readPullRequestStates(
  ctx: Pick<BlockContext, "resources">,
  prs: readonly TaskPullRequest[],
  options: { readonly cwd: string; readonly timeoutMs: number },
): Promise<{ readonly read: PullRequestRead[] } | { readonly unreadable: string }> {
  const deadline = Date.now() + options.timeoutMs;
  const read: PullRequestRead[] = [];
  for (const pr of prs) {
    try {
      read.push(await readOne(pr, { cwd: options.cwd, timeoutMs: Math.max(1, deadline - Date.now()) }));
    } catch (error) {
      return { unreadable: reasonOf(error) };
    }
  }
  await writeReads(ctx, read);
  return { read };
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * `pr` as GitHub has it now, through the host's `gh`; throws when `gh` can't
 * say, or when its host isn't one `gh` may be asked (see `askableHost`). Both
 * readers of the record go through here, so neither hands an agent-written
 * host the host's credentials.
 */
async function readOne(pr: TaskPullRequest, options: { readonly cwd: string; readonly timeoutMs: number; readonly signal?: AbortSignal }): Promise<PullRequestRead> {
  if (!askableHost(pr.host)) throw new Error(`${pr.host} is not GitHub's host, so it isn't asked.`);
  const now = await readPullRequest({ ...options, number: pr.number, repository: pr.repository, host: pr.host });
  return { ...pr, url: now.url ?? pr.url, title: now.title ?? pr.title, state: now.merged ? "merged" : now.state, head: now.commit, branch: now.branch, base: now.base, mergedAt: now.mergedAt };
}

/**
 * Write each of `read`'s states back to the session's record, in one pass. A
 * title GitHub named fills an entry recorded without one (from a bare link); the
 * write path never replaces one already there.
 */
async function writeReads(ctx: Pick<BlockContext, "resources">, read: readonly PullRequestRead[]): Promise<void> {
  const record = recordOf(ctx);
  if (record === undefined || read.length === 0) return;
  const refs = read.map((pr) => {
    const [owner, name] = pr.repository.split("/") as [string, string];
    return { host: pr.host, owner, name, number: pr.number, url: pr.url ?? `https://${pr.host}/${pr.repository}/pull/${pr.number}`, title: pr.title, state: pr.state };
  });
  // Bookkeeping: a record that fails to take the state never changes what the read decided.
  await writePullRequests(record, refs, { source: "branch", requestId: null }).catch(() => undefined);
}

/**
 * Whether a recorded entry's `host` may be asked through the host's `gh`, which
 * carries its GitHub credentials: `github.com`, or exactly the Enterprise host
 * the operator set as `GH_HOST`; never an address or `localhost`. An entry's host
 * is whatever link a run's tool output named, so any other host is a server an
 * agent, or a repository it read, chose.
 */
function askableHost(host: string): boolean {
  const name = host.toLowerCase();
  if (isIP(name) !== 0 || name === "localhost" || name.endsWith(".localhost")) return false;
  return name === "github.com" || name === process.env.GH_HOST?.toLowerCase();
}

/** What {@link refreshRecordedPullRequests} came to: the entries it read, and the ones GitHub couldn't be asked about. */
export interface RecordedPullRequestsRefresh {
  readonly read: readonly PullRequestRead[];
  /** Each entry that couldn't be read, by key, with why; its record keeps what it had. */
  readonly unreadable: ReadonlyArray<{ readonly key: string; readonly reason: string }>;
}

// FIX-2990.
/**
 * Read again from GitHub every pull request the session's record still holds
 * as not ended (`open`, a draft, or no state named), and write each one's
 * state, and its title when the entry has none, back. The record is otherwise
 * written only when a run sees a pull request or a task's wait on it wakes,
 * so a pull request merged after its task ended would read `open` for good.
 * Entries already `merged` or `closed` are never asked about again: neither
 * comes back. Each is read on its own (one that can't be read leaves the
 * others' reads standing), inside one deadline of `timeoutMs`, and the reads
 * are written back in one pass.
 *
 * It only reads and writes the record: it records no pull request the record
 * didn't hold, so it makes no follow and never wakes a task.
 *
 * Only an entry on `github.com`, or on the operator's `GH_HOST`, is asked about
 * (see `askableHost`); any other is listed unreadable without a `gh` call.
 * Once `signal` aborts, the `gh` call in flight ends and no other entry is asked.
 */
export async function refreshRecordedPullRequests(
  ctx: Pick<BlockContext, "resources">,
  options: { readonly cwd: string; readonly timeoutMs: number; readonly signal?: AbortSignal },
): Promise<RecordedPullRequestsRefresh> {
  const record = recordOf(ctx);
  if (record === undefined) return { read: [], unreadable: [] };
  const live = (await record.list())
    .map((ref) => ref.state)
    .filter((state) => state.state !== "merged" && state.state !== "closed")
    .map(pullRequestOf)
    .filter((pr): pr is TaskPullRequest => pr !== undefined);
  const deadline = Date.now() + options.timeoutMs;
  const read: PullRequestRead[] = [];
  const unreadable: Array<{ key: string; reason: string }> = [];
  for (const pr of live) {
    if (options.signal?.aborted) break;
    try {
      read.push(await readOne(pr, { cwd: options.cwd, timeoutMs: Math.max(1, deadline - Date.now()), ...(options.signal ? { signal: options.signal } : {}) }));
    } catch (error) {
      unreadable.push({ key: pr.key, reason: reasonOf(error) });
    }
  }
  await writeReads(ctx, read);
  return { read, unreadable };
}

// FIX-2578.
/**
 * What a task's pull requests, as read, mean for it: `hold` while
 * any is open; `complete` when none is open and at least one merged (a closed
 * one beside it is noted on the output); `cancel` when every one closed
 * without merging (D2). Never called on an empty list.
 */
export function pullRequestsVerdict(read: readonly PullRequestRead[]): "hold" | "complete" | "cancel" {
  if (read.some((pr) => pr.state === "open")) return "hold";
  return read.some((pr) => pr.state === "merged") ? "complete" : "cancel";
}

/** The words a task's wait on `prs` is shown with: on its row, and as a status note. */
export function pullRequestWaitPrompt(prs: readonly TaskPullRequest[]): string {
  const named = prs.map((pr) => `#${pr.number}`).join(", ");
  return `Waiting for pull request${prs.length === 1 ? "" : "s"} ${named} to merge or close. A message in this task's thread wakes it to check.`;
}
