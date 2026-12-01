/**
 * A teammate's pull requests: the ones the runs of the tasks its conversation
 * filed recorded opening. So a coordinator's are the pull requests of the
 * coding tasks it handed out, and a coding worker's are those of the tasks its
 * own conversation filed. Read through harness-manager's
 * `readSessionPullRequests`, one read per run session, never GitHub itself:
 * each entry is the run session's own record, its state as last seen there. A
 * run session's follow writes a pull request's merge or close to that record
 * when it hears it, so a session still holding an open one is read again on
 * the app's poll until none is.
 */
import { useEffect, useMemo, useState } from "react";
import { readSessionPullRequests, type CodingBoardTask, type SessionPullRequest } from "@flow-state-dev/harness-manager/browser";
// The provider and not the app's index: the conversation's lines read this, and the index imports them.
import { useAppClient } from "../app/provider";

/** One pull request a teammate's task opened, with the task. */
export interface TeammatePullRequest {
  number: number;
  /** Its link: only an `https://github.com/…` address, else `null` (see {@link safePullRequestUrl}). */
  url: string | null;
  title: string | null;
  repository: string | null;
  /** `open`, `draft`, `merged` or `closed`: the record's last sighting, `open` when none named one. */
  state: string;
  /** The task whose run recorded it. */
  task: CodingBoardTask;
}

/** The one host a pull request links to: the lab configures no other GitHub host. */
const GITHUB_HOST = "github.com";

/**
 * `url` when it is an `https:` address on github.com, else `null`. The record's
 * link comes from what a run's tools returned, which an agent can steer, so a
 * `javascript:` link or another site's never reaches an `href`.
 */
export function safePullRequestUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === GITHUB_HOST ? parsed.href : null;
  } catch {
    return null;
  }
}

/** A pull request as the lab names it: `PR #N`, then ` · state` when one is known. */
export const pullRequestLabel = (number: number, state: string | null | undefined): string => `PR #${number}${state == null ? "" : ` · ${state}`}`;

/** Where a task's accepted work went, in words: `PR #N` (with its state when given), `merged into …` or `landed on …`. */
export function landedLabel(landed: NonNullable<CodingBoardTask["landed"]>, state?: string | null): string {
  if (landed.kind === "pull-request") return pullRequestLabel(landed.number, state);
  return landed.kind === "in-base" ? `landed on ${landed.base}` : `merged into ${landed.branch}`;
}

/** A state that ended the pull request. */
const ENDED = new Set(["merged", "closed"]);

/** Whether `pr` is still open (a draft included); a record entry that names no state is. */
export const isOpenPullRequest = (pr: { readonly state: string | null }): boolean => !ENDED.has(pr.state ?? "open");

/**
 * Each task's open pull requests among `pullRequests`, by task id, in their order.
 * A pull request two tasks recorded is listed once, under the newer task
 * ({@link teammatePullRequests}), so only that task's card carries its badge.
 */
export function openPullRequestsByTask(pullRequests: readonly TeammatePullRequest[]): Map<string, TeammatePullRequest[]> {
  const byTask = new Map<string, TeammatePullRequest[]>();
  for (const pr of pullRequests) {
    if (!isOpenPullRequest(pr)) continue;
    const list = byTask.get(pr.task.id);
    if (list === undefined) byTask.set(pr.task.id, [pr]);
    else list.push(pr);
  }
  return byTask;
}

/**
 * The pull requests for `tasks` (newest first) from what each run session recorded:
 * one per pull request, kept with the newest task whose run recorded it: open
 * ones first, then merged or closed ones, each group in its tasks' order.
 */
function teammatePullRequests(tasks: readonly CodingBoardTask[], recorded: ReadonlyMap<string, readonly SessionPullRequest[]>): TeammatePullRequest[] {
  const seen = new Set<string>();
  const found: TeammatePullRequest[] = [];
  for (const task of tasks) {
    const session = task.run?.sessionId;
    if (session === undefined) continue;
    for (const pr of recorded.get(session) ?? []) {
      const key = `${pr.repository ?? ""}#${pr.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ number: pr.number, url: safePullRequestUrl(pr.url), title: pr.title, repository: pr.repository, state: pr.state ?? "open", task });
    }
  }
  return [...found.filter(isOpenPullRequest), ...found.filter((r) => !isOpenPullRequest(r))];
}

/** `id`'s entries, or `undefined` when its record can't be read. */
function entriesOf(client: Parameters<typeof readSessionPullRequests>[0], id: string): Promise<[string, readonly SessionPullRequest[] | undefined]> {
  return readSessionPullRequests(client, id).then(
    (opened): [string, readonly SessionPullRequest[]] => [id, opened],
    (error): [string, undefined] => {
      console.warn(`teammates: the pull requests of run session ${id} couldn't be read`, error);
      return [id, undefined];
    },
  );
}

// FIX-2990.
/**
 * {@link teammatePullRequests} for `tasks`, read again when a task's run or
 * status changes, and, for a run session whose record still holds an open pull
 * request, on the app's poll: its follow writes the merge or close there when
 * it hears it, whatever became of the task. That re-read runs whether or not
 * the tab is visible, for as long as one stays open: it reads only our own
 * server, never GitHub. `undefined` until the first reads settle. A run session that can't be read counts as recording none until it is read, and a re-read that fails keeps the last read's.
 */
export function useTeammatePullRequests(tasks: readonly CodingBoardTask[]): TeammatePullRequest[] | undefined {
  const { client, pollIntervalMs } = useAppClient();
  const sessions = [...new Set(tasks.flatMap((t) => (t.run?.sessionId === undefined ? [] : [t.run.sessionId])))];
  // What a re-read keys on: each run session, and every task's status (a merge ends a wait, a new run opens one).
  const key = `${sessions.join("\n")}|${tasks.map((t) => `${t.id}:${t.status}`).join(",")}`;
  const [recorded, setRecorded] = useState<ReadonlyMap<string, readonly SessionPullRequest[]>>();
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ids = key.slice(0, key.indexOf("|")).split("\n").filter((id) => id !== "");
    const entries = new Map<string, readonly SessionPullRequest[]>();
    const read = async (which: readonly string[]) => {
      // A re-read that fails keeps what the last read found, so an open pull request stays and is asked about again.
      for (const [id, opened] of await Promise.all(which.map((id) => entriesOf(client, id)))) if (opened !== undefined || !entries.has(id)) entries.set(id, opened ?? []);
      if (!current) return;
      setRecorded(new Map(entries));
      const open = ids.filter((id) => (entries.get(id) ?? []).some(isOpenPullRequest));
      if (open.length > 0) timer = setTimeout(() => void read(open), pollIntervalMs);
    };
    void read(ids);
    return () => {
      current = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [client, key, pollIntervalMs]);
  return useMemo(() => (recorded === undefined ? undefined : teammatePullRequests(tasks, recorded)), [tasks, recorded]);
}
