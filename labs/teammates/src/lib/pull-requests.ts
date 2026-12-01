/**
 * A teammate's pull requests: the ones the runs of the tasks its conversation
 * filed recorded opening. So a coordinator's are the pull requests of the
 * coding tasks it handed out, and a coding worker's are those of the tasks its
 * own conversation filed. Read through harness-manager's
 * `readSessionPullRequests`, one read per run session: each entry is the run
 * session's own record. While the page is visible, a run session whose record
 * still holds an open pull request has it read again from GitHub
 * (`refreshSessionPullRequests`), at once and then every
 * {@link REFRESH_EVERY_MS}, so one merged or closed after its task ended stops
 * reading open, and one recorded from a bare link gains its title.
 */
import { useEffect, useMemo, useState } from "react";
import {
  readSessionPullRequests,
  refreshSessionPullRequests,
  type CodingBoardTask,
  type SessionPullRequest,
} from "@flow-state-dev/harness-manager/browser";
import { useAppClient } from "../app";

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
function safePullRequestUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === GITHUB_HOST ? parsed.href : null;
  } catch {
    return null;
  }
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

/**
 * How often a run session with an open pull request is read again from GitHub
 * while the page is visible. Each read asks GitHub once per open pull request
 * through the host's `gh`, so it is far slower than the screen's own polls.
 */
export const REFRESH_EVERY_MS = 60_000;

/** Whether the page is on screen now: a hidden tab asks GitHub nothing. */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/** `read` (a run session's entries, or a read's error) as that session's entries: an error counts as none. */
function entriesOf(id: string, read: Promise<SessionPullRequest[]>): Promise<[string, readonly SessionPullRequest[]]> {
  return read.then(
    (opened): [string, readonly SessionPullRequest[]] => [id, opened],
    (error): [string, readonly SessionPullRequest[]] => {
      console.warn(`teammates: the pull requests of run session ${id} couldn't be read`, error);
      return [id, []];
    },
  );
}

const hasOpen = (entries: readonly SessionPullRequest[]): boolean => entries.some(isOpenPullRequest);

/** When each run session was last asked, and each refresh still running, for one client. */
interface Refreshes {
  readonly askedAt: Map<string, number>;
  readonly inFlight: Map<string, Promise<[string, readonly SessionPullRequest[]]>>;
}

/**
 * Kept per client, outside any panel: a task's status change, the page
 * showing again, or switching to another teammate and back re-reads the
 * record, and none of them asks GitHub sooner than every
 * {@link REFRESH_EVERY_MS}; a re-read while a refresh runs takes its answer.
 */
const refreshCache = new WeakMap<object, Refreshes>();

function refreshesOf(client: object): Refreshes {
  let kept = refreshCache.get(client);
  if (kept === undefined) {
    kept = { askedAt: new Map(), inFlight: new Map() };
    refreshCache.set(client, kept);
  }
  return kept;
}

// FIX-2990.
/**
 * {@link teammatePullRequests} for `tasks`, read again when a task's run or
 * status changes. `undefined` until the first reads settle. A run session that
 * can't be read counts as recording none.
 *
 * While the page is visible, each run session whose record holds a pull
 * request not yet merged or closed is read again from GitHub, at once and then
 * every {@link REFRESH_EVERY_MS}, until each has ended. Re-reading the record
 * (a task's status changed, the page showed again) never asks sooner. It only
 * rewrites the record's state and title: it never wakes the task.
 */
export function useTeammatePullRequests(tasks: readonly CodingBoardTask[]): TeammatePullRequest[] | undefined {
  const { client } = useAppClient();
  const visible = usePageVisible();
  const sessions = [...new Set(tasks.flatMap((t) => (t.run?.sessionId === undefined ? [] : [t.run.sessionId])))];
  // What a re-read keys on: each run session, and every task's status (a merge ends a wait, a new run opens one).
  const key = `${sessions.join("\n")}|${tasks.map((t) => `${t.id}:${t.status}`).join(",")}`;
  const [recorded, setRecorded] = useState<ReadonlyMap<string, readonly SessionPullRequest[]>>();
  const { askedAt, inFlight } = refreshesOf(client);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ids = key.slice(0, key.indexOf("|")).split("\n").filter((id) => id !== "");
    const entries = new Map<string, readonly SessionPullRequest[]>();
    const take = (read: ReadonlyArray<[string, readonly SessionPullRequest[]]>) => {
      for (const [id, opened] of read) entries.set(id, opened);
      if (current) setRecorded(new Map(entries));
    };
    // GitHub is asked only about run sessions still holding an open pull request, only while the page shows, and
    // each at most once every REFRESH_EVERY_MS; the timer wakes for the next one due.
    const refresh = async () => {
      if (!current || !visible) return;
      const open = ids.filter((id) => hasOpen(entries.get(id) ?? []));
      const dueAt = (id: string) => (askedAt.get(id) ?? -Infinity) + REFRESH_EVERY_MS;
      const answers = open.flatMap((id) => {
        const running = inFlight.get(id);
        if (running !== undefined) return [running];
        if (dueAt(id) > Date.now()) return [];
        askedAt.set(id, Date.now());
        // A refresh whose record read fails keeps what was shown, so the session stays open and is asked again.
        const asked = refreshSessionPullRequests(client, id)
          .then(
            (opened): [string, readonly SessionPullRequest[]] => [id, opened],
            (error): [string, readonly SessionPullRequest[]] => {
              console.warn(`teammates: the pull requests of run session ${id} couldn't be read`, error);
              return [id, entries.get(id) ?? []];
            },
          )
          .finally(() => inFlight.delete(id));
        inFlight.set(id, asked);
        return [asked];
      });
      if (answers.length > 0) take(await Promise.all(answers));
      const next = ids.filter((id) => hasOpen(entries.get(id) ?? [])).map(dueAt);
      if (current && next.length > 0) timer = setTimeout(() => void refresh(), Math.max(0, Math.min(...next) - Date.now()));
    };
    void Promise.all(ids.map((id) => entriesOf(id, readSessionPullRequests(client, id)))).then((read) => {
      take(read);
      return refresh();
    });
    return () => {
      current = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [client, key, visible]);
  return useMemo(() => (recorded === undefined ? undefined : teammatePullRequests(tasks, recorded)), [tasks, recorded]);
}
