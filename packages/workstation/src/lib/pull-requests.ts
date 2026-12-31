/**
 * A teammate's pull requests: the ones the runs of the tasks its conversation
 * filed recorded opening. So a coordinator's are the pull requests of the
 * coding tasks it handed out, and a coding worker's are those of the tasks its
 * own conversation filed. Read with the board, never GitHub itself and never
 * a run session of its own: harness-manager's coding board view carries each
 * task's run session's record (`recordedPullRequests`), each entry's state as
 * last seen there. A run session's follow writes a pull request's merge or
 * close to that record when it hears it, and the board's read hears that
 * write, so nothing here reads on a timer.
 */
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";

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
