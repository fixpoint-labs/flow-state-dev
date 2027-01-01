// FIX-2536; FIX-2535 (the normalizer it feeds).
/**
 * GitHub's poll: what happened on one thread since a time, read from GitHub's
 * REST API as the running user, and rebuilt as the webhook payloads
 * `normalizeGitHubEvent` reads, so a polled event and a pushed one name the
 * same object at the same version (ER-8) and pass the same screens.
 *
 * - **A pull request or issue** (`github:o/r#n`): its reviews, its review
 *   comments and issue comments, its head commit's completed check runs, and
 *   its timeline (`assigned`, `review_requested`, `closed`, `reopened`, `ready_for_review`,
 *   `convert_to_draft`), plus its opening.
 * - **A repository** (`github:o/r`): the issues and pull requests that moved
 *   (their opening and closing), the repository's issue comments and review
 *   comments, and the reviews of each pull request that moved (a review moves
 *   its pull request), as a webhook puts those on the repository thread too. What was reopened,
 *   marked ready or turned back into a draft comes from the repository's event list, which has the newest first:
 *   one page of it, since what matters there is how things are now.
 *
 * **Conditional requests.** Each list's first page is asked with the ETag the
 * last poll got for it; when every one answers `304`, the poll is
 * `unchanged`. The repository, the issue and the pull request are asked
 * conditionally too, and asked again in full only when a list moved, so an
 * event rebuilt from them carries their labels, title and privacy. The head
 * commit is kept from the last read of the pull request: a `304` there means
 * the head didn't move, and its check runs are still asked every poll, since
 * a finished run doesn't change the pull request.
 *
 * **A new head is a push.** A head commit other than the one the last poll kept is reported
 * once, as the webhook's `synchronize`, so a fix pushed with no review or check after it is still
 * heard. The head a thread's first poll reads is where its follow began, not a push.
 *
 * **Conflicts are a check.** GitHub sends nothing when a pull request starts to conflict with its
 * base branch, which is mostly another merge's doing. The pull request itself says so (`mergeable`),
 * so a change there is reported as a check that failed, or passed once it's gone, and whoever hears
 * the pull request's CI hears it too. Once for each head, unless the conflict went away in between.
 * While GitHub still works it out (`null`), what it last said stands. Like check runs, not for a head on a fork.
 *
 * **Whose checks.** A pull request hears check runs only from its own branch on
 * this repository. A head on a fork hears none, and isn't asked for them: anyone
 * can open a fork's pull request at the same commit, and its workflow reports on
 * that commit here. A run at the head commit is kept only when its suite lists
 * this pull request headed on this repository (`check_suite.pull_requests`), not
 * by a branch name a fork can copy. A GitHub Actions run is also kept only when
 * the workflow run that made its suite is headed on this repository
 * (`workflow_run.head_repository`); when that can't be read, it is dropped. Out of
 * requests, `429` or a `5xx` holds the mark at that run, so the next poll asks
 * again; any other refusal (a token that can't read Actions) moves on, and says
 * so once per subscription. A
 * check run's own object names only its suite's id, so the head's suites (and,
 * for an Actions run, the head's workflow runs) are read once, in full, on a
 * poll that found a finished run; a quiet poll costs nothing more. The head's
 * branch, or the fork mark, is kept beside the ETags, so a `304` on the pull
 * request still knows it.
 *
 * **Long lists.** GitHub lists oldest first. A list with more than one page
 * is read from its last page back toward the mark, until a page starts before
 * it, at most {@link MAX_PAGES} pages a list. A walk that stops at the bound
 * marks the poll `incomplete`, so the fire can say so in the session rather
 * than drop what it didn't reach. Extra pages cost only on a thread that moved.
 * Check runs change in place rather than by append, so each of their pages is
 * asked every poll under its own ETag, within the same bound.
 *
 * Versions an occurrence takes from its time: the timeline event's
 * `created_at` stands in for the `updated_at` a webhook payload carries for
 * every action but `opened` and `closed`.
 */
import type { BlockContext, SubscriptionEvent } from "@flow-state-dev/core/types";
import type { SubscriptionPollCursor, SubscriptionPollResult } from "@flow-state-dev/workforce";
import { githubHeadedOn, normalizeGitHubEvent, obj, type GitHubNormalizeOptions, type Json } from "./normalize";

/** One GET as the running user: the response, or `undefined` when there is no token. */
export type GitHubCall = (ctx: BlockContext, path: string, etag?: string) => Promise<Response | undefined>;

const list = (value: unknown): Json[] => (Array.isArray(value) ? value.flatMap((v) => (obj(v) === undefined ? [] : [v as Json])) : []);
const ms = (value: unknown): number | undefined => (typeof value === "string" ? Date.parse(value) : undefined);

/** The timeline events a poll rebuilds, by GitHub's own names. */
const TIMELINE_ACTIONS = new Set(["assigned", "review_requested", "closed", "reopened", "ready_for_review", "convert_to_draft"]);
/** What a webhook calls an event the timeline has under another name. */
const webhookAction = (event: string): string => (event === "convert_to_draft" ? "converted_to_draft" : event);

/** The events a repository's poll takes from its event list: what its issues don't say by themselves. */
const REPOSITORY_ACTIONS = new Set(["reopened", "ready_for_review", "convert_to_draft"]);

/**
 * A sender the poll couldn't read: GitHub's own placeholder login, with no
 * association, so it screens as `unknown` (the sender screen fails closed).
 */
const UNKNOWN_SENDER = { login: "ghost", type: "User" };

/** The resolution of GitHub's timestamps, in ms: whole seconds. */
const GITHUB_TIME_RESOLUTION_MS = 1_000;

/** The most pages one list is read to in one poll, its first included. */
export const MAX_PAGES = 5;

/** Where the head commit of the pull request is kept between polls, beside the ETags. */
const HEAD_KEY = "#head";

/**
 * Where the pull request's head branch is kept between polls when the head is on this repository,
 * and where a head on a fork (or a deleted one) is marked instead: one of the two, beside the ETags.
 */
const HEAD_REF_KEY = "#head-ref";
const HEAD_FORK_KEY = "#head-fork";

/**
 * Where GitHub's word on conflicts is kept between polls, beside the ETags: `<head>:<word>:<ms>`, the
 * word `conflicts`, `clean` or `unknown`, and when a change worth reporting was first seen, else 0.
 */
const MERGEABLE_KEY = "#mergeable";

/** Marks, beside the ETags, a subscription already told its token can't read GitHub Actions. */
const ACTIONS_DENIED_KEY = "#actions-denied";

/** The GitHub Actions app's slug: its check suites are bound to a workflow run as well. */
const ACTIONS_APP = "github-actions";

/** Where a list's last page and its count are kept between polls, beside the ETags. */
const LAST_PREFIX = "#last:";

/** Items on a full page: every list is asked `per_page=100`. */
const PAGE = 100;

/** A request's validator key: its path without `since`, which moves with the mark. */
const validatorKey = (path: string) => path.replace(/&since=[^&]*/, "");

/** The last page a `Link` header names, or `undefined`. */
export function lastPageOf(link: string | null): number | undefined {
  const match = link === null ? null : /[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(link);
  return match === null ? undefined : Number(match[1]);
}

/**
 * A pull request's head as GitHub answered it: its branch when the head is on `repository`
 * (`owner/repo`, any case), `{ fork: true }` when it is on another or its repository is gone,
 * `undefined` when the pull request wasn't read.
 */
function headOf(pr: Json | undefined, repository: string): { ref: string } | { fork: true } | undefined {
  if (pr === undefined) return undefined;
  const head = obj(pr.head);
  const from = obj(head?.repo)?.full_name;
  const ref = head?.ref;
  if (typeof from !== "string" || from.toLowerCase() !== repository.toLowerCase() || typeof ref !== "string") return { fork: true };
  return { ref };
}

/** Poll one GitHub thread since the cursor. */
export async function pollGitHubThread(
  call: GitHubCall,
  thread: string,
  cursor: SubscriptionPollCursor,
  ctx: BlockContext,
  normalize: GitHubNormalizeOptions
): Promise<SubscriptionPollResult> {
  const match = /^github:([^/#\s]+)\/([^/#\s]+)(?:#(\d+))?$/.exec(thread);
  if (match === null) return { events: [], through: Date.now() };
  const [, owner, name, n] = match as unknown as [string, string, string, string | undefined];
  const repo = `/repos/${owner}/${name}`;
  const through = Date.now();
  // GitHub stamps times to the second: an event later in the mark's own second reads as before it. Asked and
  // filtered from the start of that second, so the overlap re-reads it; seen versions drop the repeats.
  const since = cursor.since === undefined ? undefined : Math.floor(cursor.since / GITHUB_TIME_RESOLUTION_MS) * GITHUB_TIME_RESOLUTION_MS;
  const sinceParam = since === undefined ? "" : `&since=${encodeURIComponent(new Date(since).toISOString())}`;
  const etags: Record<string, string> = {};
  let moved = false;
  let incomplete = false;
  /**
   * A repository poll reads pull-request lists beside its issues. A token that
   * may read issues and not pull requests (a fine-grained token) answers those
   * `403`: read as nothing new there, so the issues it can read still land.
   * A rate-limited `403` still fails the poll.
   */
  let pullsOptional = false;

  /**
   * GET `path`, conditional on its last ETag unless `full`: the body and its
   * `Link`, or `undefined` when unchanged. A validator is kept by the path
   * without its `since`, which moves with the mark every poll: an unchanged
   * answer still comes back `304`.
   */
  const get = async (path: string, full = false): Promise<{ body: unknown; link: string | null } | undefined> => {
    const key = validatorKey(path);
    const res = await call(ctx, path, full ? undefined : cursor.etags?.[key]);
    if (res === undefined) throw new Error("no GitHub token for the polling user");
    if (res.status === 304) {
      if (cursor.etags?.[key] !== undefined) etags[key] = cursor.etags[key]!;
      return undefined;
    }
    // GitHub answers a rate limit 403 too: that one fails the poll, so the mark stays put and the next poll reads it again.
    const rateLimited = res.headers.get("x-ratelimit-remaining") === "0" || res.headers.get("retry-after") !== null;
    if (res.status === 403 && !rateLimited && pullsOptional && path.startsWith(`${repo}/pulls`)) return undefined;
    if (!res.ok) throw new Error(`GitHub ${path} answered ${res.status}`);
    const etag = res.headers.get("etag");
    if (etag !== null) etags[key] = etag;
    return { body: await res.json(), link: res.headers.get("link") };
  };

  /**
   * A list's items since the mark, read one of two ways by how the list
   * changes.
   *
   * **Append-only lists** (timeline, comments, reviews, issues). GitHub
   * lists them oldest first, so an append lands on the last page and leaves
   * the first unchanged:
   *
   * - **First page moved:** read it, then from its last page back until a
   *   page starts before the mark.
   * - **First page `304`:** read the last page the previous poll knew, under
   *   its own ETag, and forward while a page comes back full or names a later
   *   last page (an append that rolled onto a new page).
   *
   * **Lists that change in place** (`inPlace`: check runs, where a run on any
   * page completes). A `304` on the first page says nothing about the rest,
   * so every page is asked, each under its own ETag, within
   * {@link MAX_PAGES}; a page that comes back `304` is unchanged and adds
   * nothing. A list with more pages than that marks the poll `incomplete`.
   *
   * Each list's last page and how full it was are kept beside the ETags, as
   * `#last:<path>` = `<page>:<count>`. A quiet append-only list costs one
   * `304` on its first page, and one on its last when it has more than one;
   * a quiet list that changes in place, one `304` per page.
   */
  const pages = async (
    path: string,
    timeOf: (item: Json) => number | undefined,
    itemsOf: (body: unknown) => Json[] = list,
    inPlace = false
  ): Promise<Json[]> => {
    const lastKey = `${LAST_PREFIX}${validatorKey(path)}`;
    const [knownLast, knownCount] = (cursor.etags?.[lastKey] ?? "1:0").split(":").map(Number) as [number, number];
    const remember = (page: number, count: number) => (etags[lastKey] = `${page}:${count}`);
    const first = await get(path);

    if (inPlace) {
      const out: Json[] = [];
      let last = knownLast;
      if (first !== undefined) {
        moved = true;
        out.push(...itemsOf(first.body));
        last = lastPageOf(first.link) ?? 1;
      }
      for (let page = 2; page <= last; page += 1) {
        if (page > MAX_PAGES) {
          incomplete = true;
          break;
        }
        const read = await get(`${path}&page=${page}`);
        if (read === undefined) continue;
        moved = true;
        out.push(...itemsOf(read.body));
        last = Math.max(last, lastPageOf(read.link) ?? last);
      }
      remember(last, 0);
      return out;
    }

    if (first === undefined) {
      remember(knownLast, knownCount);
      // The only page, not full: nothing was appended.
      if (knownLast <= 1 && knownCount < PAGE) return [];
      const out: Json[] = [];
      let page = knownLast <= 1 ? 2 : knownLast;
      let count = knownLast <= 1 ? 0 : knownCount;
      for (let reads = 0; ; reads += 1) {
        if (reads >= MAX_PAGES - 1) {
          incomplete = true;
          break;
        }
        const read = await get(`${path}&page=${page}`);
        if (read !== undefined) {
          moved = true;
          const got = itemsOf(read.body);
          out.push(...got);
          count = got.length;
          const named = lastPageOf(read.link);
          if (named !== undefined && named > page) {
            remember(page, count);
            page += 1;
            continue;
          }
        }
        remember(page, count);
        // Not full: the list ends on this page. Full: the next may have begun.
        if (count < PAGE) break;
        page += 1;
        count = 0;
      }
      return out;
    }

    moved = true;
    const items = itemsOf(first.body);
    const last = lastPageOf(first.link);
    if (last === undefined || last <= 1) {
      remember(1, items.length);
      return items;
    }
    const later: Json[][] = [];
    let page = last;
    let reachedMark = false;
    while (page > 1 && later.length < MAX_PAGES - 1) {
      const got = itemsOf((await get(`${path}&page=${page}`, true))?.body);
      if (page === last) remember(last, got.length);
      later.unshift(got);
      page -= 1;
      const oldest = got.map(timeOf).find((t) => t !== undefined);
      if (since !== undefined && oldest !== undefined && oldest < since) {
        reachedMark = true;
        break;
      }
    }
    // Pages left unread between the first and the walk, after the mark: the poll didn't see everything.
    if (!reachedMark && page > 1) incomplete = true;
    return [...items, ...later.flat()];
  };
  const after = (time: number | undefined) => time !== undefined && (since === undefined || time >= since);
  const events: SubscriptionEvent[] = [];
  const push = (eventType: string, payload: Json) => events.push(...normalizeGitHubEvent({ eventType, payload, received: through, polled: true }, normalize));
  const result = (own: SubscriptionEvent[]): SubscriptionPollResult =>
    moved ? { events: own, through, etags, ...(incomplete ? { incomplete: true as const } : {}) } : { unchanged: true };

  // The subjects, conditionally; asked again in full below when a list moved and one came back unchanged.
  let repository = obj((await get(repo))?.body);

  if (n === undefined) {
    pullsOptional = true;
    const issues = await pages(`${repo}/issues?state=all&per_page=100${sinceParam}`, (i) => ms(i.updated_at));
    const comments = await pages(`${repo}/issues/comments?per_page=100${sinceParam}`, (c) => ms(c.updated_at));
    const reviewComments = await pages(`${repo}/pulls/comments?per_page=100${sinceParam}`, (c) => ms(c.updated_at));
    // GitHub lists reviews per pull request only: each pull request that moved since the mark is asked for its own.
    const reviews: Array<[Json, Json]> = [];
    for (const pr of issues) {
      if (pr.pull_request === undefined || typeof pr.number !== "number") continue;
      for (const review of await pages(`${repo}/pulls/${pr.number}/reviews?per_page=100`, (r) => ms(r.submitted_at))) reviews.push([pr, review]);
    }
    const happened = await get(`${repo}/issues/events?per_page=100`);
    if (happened !== undefined) moved = true;
    const steps = list(happened?.body);
    if (moved && repository === undefined) repository = obj((await get(repo, true))?.body);
    const repoPayload: Json = repository ?? { full_name: `${owner}/${name}` };
    /** One issue read in full (the list carries no `closed_by`), once per issue and poll; `undefined` when it can't be read. */
    const fullIssues = new Map<number, Promise<Json | undefined>>();
    const readIssue = (number: number) => {
      if (!fullIssues.has(number)) fullIssues.set(number, get(`${repo}/issues/${number}`, true).then((read) => obj(read?.body), () => undefined));
      return fullIssues.get(number)!;
    };
    for (const issue of issues) {
      const eventType = issue.pull_request === undefined ? "issues" : "pull_request";
      const key = eventType === "issues" ? "issue" : "pull_request";
      if (after(ms(issue.created_at))) push(eventType, { action: "opened", [key]: issue, repository: repoPayload, sender: issue.user });
      if (issue.state === "closed" && after(ms(issue.closed_at))) {
        // Whoever closed it, as the webhook names them; never its author. Unread, the sender is unknown.
        const closer = obj(issue.closed_by) ?? obj((typeof issue.number === "number" ? await readIssue(issue.number) : undefined)?.closed_by);
        push(eventType, { action: "closed", [key]: issue, repository: repoPayload, sender: closer ?? UNKNOWN_SENDER });
      }
    }
    for (const step of steps) {
      const [action, issue] = [String(step.event ?? ""), obj(step.issue)];
      if (issue === undefined || !REPOSITORY_ACTIONS.has(action) || !after(ms(step.created_at))) continue;
      const isPull = issue.pull_request !== undefined;
      push(isPull ? "pull_request" : "issues", { action: webhookAction(action), [isPull ? "pull_request" : "issue"]: { ...issue, updated_at: step.created_at }, repository: repoPayload, sender: step.actor });
    }
    // Each comment is rebuilt with its issue, as the webhook carries it, so its labels and title reach the screens:
    // from the issues this poll already read (a new comment moves its issue), else one read per issue still missing.
    const issuesByNumber = new Map(issues.flatMap((i) => (typeof i.number === "number" ? [[i.number, i] as const] : [])));
    for (const comment of comments) {
      const number = Number(String(comment.issue_url ?? "").split("/").pop());
      if (!Number.isInteger(number)) continue;
      if (!issuesByNumber.has(number)) issuesByNumber.set(number, (await readIssue(number)) ?? { number });
      push("issue_comment", { action: "created", comment, issue: issuesByNumber.get(number)!, repository: repoPayload, sender: comment.user });
    }
    for (const comment of reviewComments) {
      const number = Number(String(comment.pull_request_url ?? "").split("/").pop());
      if (!Number.isInteger(number)) continue;
      if (!issuesByNumber.has(number)) issuesByNumber.set(number, (await readIssue(number)) ?? { number });
      push("pull_request_review_comment", { action: "created", comment, pull_request: issuesByNumber.get(number)!, repository: repoPayload, sender: comment.user });
    }
    for (const [pr, review] of reviews) {
      if (after(ms(review.submitted_at))) push("pull_request_review", { action: "submitted", review, pull_request: pr, repository: repoPayload, sender: review.user });
    }
    return result(events);
  }

  let issue = obj((await get(`${repo}/issues/${n}`))?.body);
  if (issue !== undefined) moved = true;
  // A pull request is known by its issue, or by the head the last poll kept.
  const knownPr = cursor.etags?.[HEAD_KEY] !== undefined;
  const isPr = issue === undefined ? knownPr : issue.pull_request !== undefined;
  let pr = isPr ? obj((await get(`${repo}/pulls/${n}`))?.body) : undefined;
  const keptHead = cursor.etags?.[HEAD_KEY];
  const sha = (typeof obj(pr?.head)?.sha === "string" ? (obj(pr?.head)!.sha as string) : undefined) ?? keptHead;
  if (isPr && sha !== undefined) etags[HEAD_KEY] = sha;
  // Whose head it is. A cursor from before this was kept, with the pull request unchanged, reads it in full once.
  // So does one from before conflicts were.
  const knownHead = cursor.etags?.[HEAD_REF_KEY] !== undefined || cursor.etags?.[HEAD_FORK_KEY] !== undefined;
  if (isPr && pr === undefined && (!knownHead || cursor.etags?.[MERGEABLE_KEY] === undefined)) {
    pr = obj((await get(`${repo}/pulls/${n}`, true))?.body);
  }
  // Its conflicts change with nothing else on it.
  if (pr !== undefined) moved = true;
  const head = headOf(pr, `${owner}/${name}`) ?? (cursor.etags?.[HEAD_REF_KEY] === undefined ? { fork: true as const } : { ref: cursor.etags[HEAD_REF_KEY] });
  if (isPr) {
    if ("ref" in head) etags[HEAD_REF_KEY] = head.ref;
    else etags[HEAD_FORK_KEY] = "1";
  }

  const timeline = await pages(`${repo}/issues/${n}/timeline?per_page=100`, (s) => ms(s.created_at));
  const issueComments = await pages(`${repo}/issues/${n}/comments?per_page=100${sinceParam}`, (c) => ms(c.updated_at));
  const reviews = isPr ? await pages(`${repo}/pulls/${n}/reviews?per_page=100`, (r) => ms(r.submitted_at)) : [];
  const reviewComments = isPr ? await pages(`${repo}/pulls/${n}/comments?per_page=100${sinceParam}`, (c) => ms(c.updated_at)) : [];
  // Asked every poll, paged like the rest: a finished run changes neither the issue nor the pull request.
  // A head on a fork hears no check runs: its workflow is the fork's, and it may share a commit with ours.
  const runs =
    isPr && sha !== undefined && "ref" in head
      ? await pages(`${repo}/commits/${sha}/check-runs?per_page=100`, (r) => ms(r.completed_at) ?? ms(r.started_at), (body) => list(obj(body)?.check_runs), true)
      : [];

  // Something moved: the subjects an event is rebuilt from are read in full, so it carries their labels, title and privacy.
  if (moved) {
    repository ??= obj((await get(repo, true))?.body);
    issue ??= obj((await get(`${repo}/issues/${n}`, true))?.body);
    if (isPr) pr ??= obj((await get(`${repo}/pulls/${n}`, true))?.body);
  }
  // Pushed to since this poll began: the new head's push, checks and conflicts are the next poll's, which reads it again.
  const pushedSince = isPr && pr !== undefined && obj(pr.head)?.sha !== sha;
  if (pushedSince) delete etags[validatorKey(`${repo}/pulls/${n}`)];
  const repoPayload: Json = repository ?? { full_name: `${owner}/${name}` };
  const subject: Json = { ...(issue ?? {}), ...(pr ?? {}), number: Number(n) };
  const eventType = isPr ? "pull_request" : "issues";
  const key = isPr ? "pull_request" : "issue";
  if (issue !== undefined && after(ms(issue.created_at))) push(eventType, { action: "opened", [key]: subject, repository: repoPayload, sender: issue.user });
  for (const step of timeline) {
    const action = String(step.event ?? "");
    const at = step.created_at;
    if (!after(ms(at)) || !TIMELINE_ACTIONS.has(action)) continue;
    push(eventType, {
      action: webhookAction(action),
      [key]: { ...subject, updated_at: at, ...(action === "closed" ? { closed_at: at } : {}) },
      repository: repoPayload,
      sender: step.actor,
      ...(action === "assigned" ? { assignee: step.assignee } : {}),
      ...(action === "review_requested" ? { requested_reviewer: step.requested_reviewer, requested_team: step.requested_team } : {})
    });
  }
  // A head the last poll didn't keep: the pull request was pushed to. Who pushed isn't read.
  if (isPr && sha !== undefined && keptHead !== undefined && sha !== keptHead) {
    push(eventType, { action: "synchronize", before: keptHead, after: sha, pull_request: subject, repository: repoPayload, sender: UNKNOWN_SENDER });
  }
  if (isPr && sha !== undefined) {
    const [keptSha, keptWord, keptAt] = (cursor.etags?.[MERGEABLE_KEY] ?? "").split(":");
    const conflicted = keptSha === sha && keptWord === "conflicts";
    const says = !pushedSince && typeof pr?.mergeable === "boolean" ? (pr.mergeable ? "clean" : "conflicts") : undefined;
    let [word, seen] = keptSha === sha ? [keptWord!, Number(keptAt)] : ["unknown", 0];
    if (says !== undefined && says !== word) [word, seen] = [says, says === "conflicts" || conflicted ? through : 0];
    etags[MERGEABLE_KEY] = `${sha}:${word}:${seen}`;
    if (seen > 0 && after(seen) && "ref" in head) {
      push(eventType, { action: "mergeable", pull_request: subject, conflicts: word === "conflicts", seen_at: new Date(seen).toISOString(), repository: repoPayload });
    }
  }
  for (const comment of issueComments) push("issue_comment", { action: "created", comment, issue: subject, repository: repoPayload, sender: comment.user });
  for (const review of reviews) {
    if (after(ms(review.submitted_at))) push("pull_request_review", { action: "submitted", review, pull_request: subject, repository: repoPayload, sender: review.user });
  }
  for (const comment of reviewComments) push("pull_request_review_comment", { action: "created", comment, pull_request: subject, repository: repoPayload, sender: comment.user });
  const finished = runs.filter((run) => run.status === "completed" && after(ms(run.completed_at)));
  const fullName = `${owner}/${name}`;
  // A check run names only its suite. A suite is this pull request's when GitHub lists the pull request on it,
  // headed on this repository. Asked only when a run finished since the mark.
  const ours = new Set<number>();
  if (finished.length > 0 && "ref" in head) {
    for (const suite of list(obj((await get(`${repo}/commits/${sha}/check-suites?per_page=100`, true))?.body)?.check_suites)) {
      const listed = list(suite.pull_requests).some((pr) => pr.number === Number(n) && githubHeadedOn(pr, fullName));
      if (typeof suite.id === "number" && listed) ours.add(suite.id);
    }
  }
  const suiteOf = (run: Json) => obj(run.check_suite)?.id as number;
  const isActions = (run: Json) => obj(run.app)?.slug === ACTIONS_APP;
  // An Actions suite is also bound to the workflow run that made it, whose head repository GitHub names:
  // a fork's workflow can't pass as ours by its branch's name. Unread or unnamed: its runs are dropped.
  const actionsHere = new Set<number>();
  const pendingActions = finished.filter((run) => isActions(run) && ours.has(suiteOf(run)));
  /** How far the mark may go: short of an Actions run whose workflow runs couldn't be read for now. */
  let readThrough = through;
  if (pendingActions.length > 0) {
    const read = await readWorkflowRuns(call, ctx, `${repo}/actions/runs?head_sha=${sha}&per_page=100`);
    if ("runs" in read) {
      for (const workflow of read.runs) {
        const from = obj(workflow.head_repository)?.full_name;
        if (typeof workflow.check_suite_id === "number" && typeof from === "string" && from.toLowerCase() === fullName.toLowerCase()) actionsHere.add(workflow.check_suite_id);
      }
    } else if (read.unread === "later") {
      // Fails closed this poll, and holds the mark at the earliest such run with its check runs asked in full again,
      // so the next poll retries it. Runs already delivered come back as seen versions.
      readThrough = Math.min(through, ...pendingActions.map((run) => ms(run.completed_at) ?? through));
      for (const key of Object.keys(etags)) if (key.includes("/check-runs")) delete etags[key];
    } else {
      // A token that may not read Actions never will: the mark moves on, and the subscription is told once.
      if (cursor.etags?.[ACTIONS_DENIED_KEY] === undefined) {
        console.warn("[workforce] this GitHub token can't read GitHub Actions, so a followed pull request's Actions CI can't be checked or heard", { thread });
      }
      etags[ACTIONS_DENIED_KEY] = "1";
    }
  }
  const headRef = "ref" in head ? head.ref : undefined;
  for (const run of finished) {
    if (!ours.has(suiteOf(run)) || (isActions(run) && !actionsHere.has(suiteOf(run)))) continue;
    // What the poll established, as a webhook payload carries it, so normalize puts the run on this pull request.
    const entry = { number: Number(n), head: { ref: headRef, repo: { url: `https://api.github.com/repos/${fullName}` } } };
    push("check_run", {
      action: "completed",
      check_run: { ...run, check_suite: { id: suiteOf(run), head_branch: headRef }, pull_requests: [entry] },
      repository: repoPayload,
      sender: obj(run.app)
    });
  }
  // Only this thread's events: a repository-wide object (a check on no pull request) isn't this poll's.
  const own = events.filter((e) => e.threads.includes(thread.toLowerCase()));
  return readThrough === through || !moved ? result(own) : { events: own, through: readThrough, etags, ...(incomplete ? { incomplete: true as const } : {}) };
}

/**
 * The head commit's Actions workflow runs, or why they weren't read: `later` for an answer worth asking
 * again (out of requests, `429`, a `5xx`, no answer at all), `denied` for any other refusal.
 */
async function readWorkflowRuns(call: GitHubCall, ctx: BlockContext, path: string): Promise<{ runs: Json[] } | { unread: "later" | "denied" }> {
  let res: Response | undefined;
  try {
    res = await call(ctx, path);
  } catch {
    return { unread: "later" };
  }
  if (res === undefined) return { unread: "later" };
  if (res.ok) return { runs: list(obj(await res.json())?.workflow_runs) };
  const limited = res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.get("retry-after") !== null);
  return limited || res.status === 429 || res.status >= 500 ? { unread: "later" } : { unread: "denied" };
}
