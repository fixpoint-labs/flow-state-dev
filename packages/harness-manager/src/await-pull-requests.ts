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
 * - {@link readClosedPullRequest}: one entry read again when the close of a
 *   pull request the session follows is heard, its state and title written back.
 * - {@link refreshOpenPullRequests}: every not-ended entry of every one of the
 *   user's sessions read again, for a missed close (the Workstation list's refresh).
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
import { errorText } from "@flow-state-dev/core/helpers";

/** The reason a task whose pull requests all closed without merging is cancelled with. */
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
      return { unreadable: errorText(error) };
    }
  }
  await writeReads(ctx, read);
  return { read };
}

/**
 * `pr` as GitHub has it now, through the host's `gh`; throws when `gh` can't
 * say, or when its host isn't one `gh` may be asked (see `askableHost`). Every
 * read of a recorded pull request goes through here, so none hands an
 * agent-written host the host's credentials.
 */
async function readOne(pr: TaskPullRequest, options: { readonly cwd: string; readonly timeoutMs: number }): Promise<PullRequestRead> {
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

/**
 * Read the session's recorded pull request `key` from GitHub and write its
 * state, and its title when the entry has none, back to the record: what a
 * coding session does with the close of a pull request it follows (heard
 * through its subscription, on the routines' poll or the webhook), so one
 * merged or closed after its task ended stops reading open. A key the record
 * doesn't hold reads nothing, so nothing new is recorded or followed.
 *
 * `outcome` is how the close said it ended (`merged` or `closed`), when it
 * said: a read that fails still writes it, so the record never stays `open`
 * after its close was heard. Without one, a read that fails throws, and the
 * record keeps what it had.
 */
export async function readClosedPullRequest(
  ctx: Pick<BlockContext, "resources">,
  key: string,
  options: { readonly cwd: string; readonly timeoutMs: number; readonly outcome?: string },
): Promise<void> {
  const prs = await waitedPullRequests(ctx, [key]);
  if (prs.length === 0) return;
  const read = await readPullRequestStates(ctx, prs, options);
  if (!("unreadable" in read)) return;
  const outcome = options.outcome === "merged" || options.outcome === "closed" ? options.outcome : undefined;
  if (outcome === undefined) throw new Error(read.unreadable);
  await writeOutcome(ctx, prs[0]!, outcome);
}

/** What {@link refreshOpenPullRequests} came to: how many entries it read, and how many GitHub couldn't be asked about. */
export interface OpenPullRequestsRefresh {
  readonly read: number;
  readonly unreadable: number;
}

/** The slice of `ctx.resources` {@link refreshOpenPullRequests} reads every session's record through, and writes one session's. */
type AcrossRecords = {
  acrossSessions(): Record<string, { list(query?: { after?: string }): Promise<{ entries: ReadonlyArray<{ session: string; value: Record<string, unknown> }>; next?: string }> } | undefined>;
  at(target: { session: string }): BlockContext["resources"];
};

// FIX-3442.
/**
 * Read again from GitHub every pull request any of the user's run sessions
 * still records as not ended (`open`, a draft, or no state named), and write
 * each one's state back to its own session's record. A close the follow heard
 * but couldn't deliver, or one that came while nothing was listening, otherwise
 * leaves the entry `open` for good. Entries already `merged` or `closed` are
 * never asked about: neither comes back. Reads run one after another inside
 * one deadline of `timeoutMs`; one that can't be read is counted and leaves its
 * entry as it was. Only `github.com` or the operator's `GH_HOST` is asked
 * (`askableHost`). It records nothing the record didn't hold, so it follows
 * nothing and wakes no task.
 */
export async function refreshOpenPullRequests(
  ctx: Pick<BlockContext, "resources">,
  options: { readonly cwd: string; readonly timeoutMs: number; readonly signal?: AbortSignal },
): Promise<OpenPullRequestsRefresh> {
  const resources = ctx.resources as unknown as AcrossRecords;
  const records = resources.acrossSessions()[OBSERVED_PULL_REQUESTS];
  if (records === undefined) return { read: 0, unreadable: 0 };
  const open: Array<{ session: string; pr: TaskPullRequest }> = [];
  let after: string | undefined;
  do {
    const page = await records.list(after === undefined ? {} : { after });
    for (const entry of page.entries) {
      if (entry.value.state === "merged" || entry.value.state === "closed") continue;
      const pr = pullRequestOf(entry.value);
      if (pr !== undefined) open.push({ session: entry.session, pr });
    }
    after = page.next;
  } while (after !== undefined);
  const deadline = Date.now() + options.timeoutMs;
  const bySession = new Map<string, PullRequestRead[]>();
  let read = 0;
  let unreadable = 0;
  for (const { session, pr } of open) {
    if (options.signal?.aborted || Date.now() >= deadline) {
      unreadable += 1;
      continue;
    }
    try {
      const now = await readOne(pr, { cwd: options.cwd, timeoutMs: Math.max(1, deadline - Date.now()) });
      bySession.set(session, [...(bySession.get(session) ?? []), now]);
      read += 1;
    } catch {
      unreadable += 1;
    }
  }
  for (const [session, reads] of bySession) await writeReads({ resources: resources.at({ session }) }, reads);
  return { read, unreadable };
}

/** `pr`'s state as its close named it, written to the record with nothing GitHub said: no title, no head. */
async function writeOutcome(ctx: Pick<BlockContext, "resources">, pr: TaskPullRequest, state: "merged" | "closed"): Promise<void> {
  const record = recordOf(ctx);
  if (record === undefined) return;
  const [owner, name] = pr.repository.split("/") as [string, string];
  await writePullRequests(record, [{ host: pr.host, owner, name, number: pr.number, url: pr.url ?? `https://${pr.host}/${pr.repository}/pull/${pr.number}`, state }], {
    source: "branch",
    requestId: null,
  });
}

/**
 * What a task's pull requests, as read, mean for it: `hold` while
 * any is open; `complete` when none is open and at least one merged (a closed
 * one beside it is noted on the output); `cancel` when every one closed
 * without merging. Never called on an empty list.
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
