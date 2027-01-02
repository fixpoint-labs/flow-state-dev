/**
 * A teammate's pull requests: the ones the runs of the tasks its conversation
 * filed recorded opening. So a coordinator's are the pull requests of the
 * coding tasks it handed out, and a coding worker's are those of the tasks its
 * own conversation filed. Which ones they are comes with the board: harness-manager's
 * coding board view carries what each task's run session recorded
 * (`recordedPullRequests`). How one stands now is its shared record's to say
 * ({@link useStandingNow}), so every screen says the same. What the run last saw
 * is used only for one with no record, and for one that had ended already.
 */
import { pullRequestKey, pullRequestRefFromUrl } from "@flow-state-dev/core/harness";
import type { PullRequestFacts } from "@flow-state-dev/github/browser";
import { useMemo } from "react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useView } from "@flow-state-dev/react";
import { namedWorkItemsView } from "@flow-state-dev/work-items/browser";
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

/** Whether an accepted task's work is in: merged into the checkout, or its pull request merged, as its run's record or its landing says. */
export function isMerged(task: Pick<CodingBoardTask, "landed" | "recordedPullRequests">): boolean {
  const { landed } = task;
  if (landed?.kind !== "pull-request") return landed?.kind === "merge";
  return (task.recordedPullRequests?.find((pr) => pr.url === landed.url)?.state ?? landed.state) === "merged";
}

/** The pull requests a task waits on, open ones first, each with its run's own link: one the run recorded none for has no link. */
export function pullRequestsOf(task: CodingBoardTask): { number: number; url: string | null }[] {
  const numbers = [...new Set(task.pullRequests.filter((number): number is number => number !== null))];
  const recorded = teammatePullRequests([task]).filter((pr) => numbers.includes(pr.number));
  return [...recorded, ...numbers.filter((number) => !recorded.some((pr) => pr.number === number)).map((number) => ({ number, url: null }))];
}

/**
 * The pull requests `task` worked on, for its sheet's badges: the ones it still waits on, then the
 * open ones, then the rest. They come from what its run recorded, so a cancelled task keeps them;
 * the one its work landed on is listed even where the run recorded none.
 */
export function workedOnBy(task: CodingBoardTask): { number: number; url: string | null }[] {
  const waited = pullRequestsOf(task);
  const landedUrl = task.landed?.kind === "pull-request" ? safePullRequestUrl(task.landed.url) : null;
  const landed = task.landed?.kind === "pull-request" && landedUrl !== null ? [{ number: task.landed.number, url: landedUrl }] : [];
  const found: { number: number; url: string | null }[] = [];
  for (const { number, url } of [...waited, ...teammatePullRequests([task]), ...landed]) {
    // One address can be spelled in two cases, and a wait can know the number before the link.
    const same = found.find((pr) => pr.number === number && (pr.url === null || url === null || (recordKeyOf(pr.url) ?? pr.url) === (recordKeyOf(url) ?? url)));
    if (same !== undefined) {
      same.url ??= url;
      continue;
    }
    found.push({ number, url });
  }
  return found;
}

/** The key of the one shared record of the pull request at `url`; `undefined` when it isn't one on github.com. */
export function recordKeyOf(url: string | null): string | undefined {
  const ref = url === null || safePullRequestUrl(url) === null ? null : pullRequestRefFromUrl(url);
  return ref === null ? undefined : pullRequestKey(ref);
}

/** How a pull request stands, as its badge says it. */
export type PullRequestStanding = PullRequestFacts["state"] | "conflicts" | "checks-failing" | "changes-requested";

/**
 * What a pull request's badge says: the one thing that needs you first, so a failing check hides that it's a draft.
 * Conflicts come before everything: nothing merges past them.
 */
export function pullRequestStanding({ state, checks, conflicts, reviews }: Pick<PullRequestFacts, "state" | "checks" | "conflicts" | "reviews">): PullRequestStanding {
  if (state === "merged" || state === "closed") return state;
  if (conflicts === true) return "conflicts";
  if (checks === "red") return "checks-failing";
  return reviews.said === "changes-requested" ? "changes-requested" : state;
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
 * The pull requests for `tasks` (newest first) from what each one's run session
 * recorded, as the board carries it: one per pull request, kept with the newest
 * task whose run recorded it: open ones first, then merged or closed ones, each
 * group in its tasks' order. A board from a server that carries no records
 * reads as none.
 */
export function teammatePullRequests(tasks: readonly CodingBoardTask[]): TeammatePullRequest[] {
  const seen = new Set<string>();
  const found: TeammatePullRequest[] = [];
  for (const task of tasks) {
    for (const pr of task.recordedPullRequests ?? []) {
      const key = `${pr.repository ?? ""}#${pr.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ number: pr.number, url: safePullRequestUrl(pr.url), title: pr.title, repository: pr.repository, state: pr.state ?? "open", task });
    }
  }
  return [...found.filter(isOpenPullRequest), ...found.filter((r) => !isOpenPullRequest(r))];
}

/** The most shared records one read names: the newest tasks' come last on a board, and are the ones kept. */
const MOST_READ = 200;
/** The shared records' keys of the pull requests `tasks` recorded and last saw open. */
export const openRecordKeys = (tasks: readonly CodingBoardTask[]): string[] =>
  [...new Set(tasks.flatMap((task) => (task.recordedPullRequests ?? []).filter(isOpenPullRequest).flatMap((pr) => recordKeyOf(pr.url) ?? [])))].slice(-MOST_READ);

// FIX-3539.
/** The shared records of the pull requests `tasks` recorded and last saw open, live; `undefined` until read. */
export function usePullRequestRecords(tasks: readonly CodingBoardTask[] | undefined) {
  const { client, pollIntervalMs } = useAppClient();
  const keys = openRecordKeys(tasks ?? []).join("\n");
  const input = useMemo(() => ({ items: keys.split("\n").filter(Boolean).map((key) => ({ type: "pull-request", key })) }), [keys]);
  return useView(namedWorkItemsView, input, { client, pollIntervalMs, enabled: keys !== "" }).value;
}

/** `tasks`, with each pull request they recorded standing as its shared record says. The same array while nothing changed. */
export function useStandingNow(tasks: CodingBoardTask[] | undefined): CodingBoardTask[] | undefined {
  const records = usePullRequestRecords(tasks);
  return useMemo(() => {
    const now = new Map((records ?? []).flatMap(({ key, facts }) => (facts === null ? [] : [[key, facts as PullRequestFacts] as const])));
    if (tasks === undefined || now.size === 0) return tasks;
    return tasks.map((task) => {
      const recorded = task.recordedPullRequests?.map((pr) => {
        const facts = isOpenPullRequest(pr) ? now.get(recordKeyOf(pr.url) ?? "") : undefined;
        return facts === undefined ? pr : { ...pr, state: facts.state, title: facts.title };
      });
      return recorded === undefined ? task : { ...task, recordedPullRequests: recorded };
    });
  }, [tasks, records]);
}
