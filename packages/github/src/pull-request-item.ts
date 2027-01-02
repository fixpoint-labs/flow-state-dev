// FIX-3483.
/**
 * The work item type `pull-request`: one shared record of a GitHub pull request, which says what
 * GitHub says and closes only when GitHub says merged or closed.
 *
 * Its look reads GitHub as whoever is looking, and decides whether the item is followed: an open one
 * is, a merged or closed one isn't, so one that is reopened is followed again at its next look. The
 * follow names no task, so a cancelled task doesn't quiet it, and its events only say "look again".
 */
import { handler } from "@flow-state-dev/core";
import { errorText, readCommitted } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { defineWorkItemType, lookInputSchema, type DefinedWorkItemType, type LookAnswer } from "@flow-state-dev/work-items";
import { subscribe, subscriptionResources, unsubscribe, type WorkerInstallation } from "@flow-state-dev/workforce";
import { installationPolling, pollingOn, subscriptionsOf } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { GITHUB_PROVIDER, githubThreadKey, obj } from "./normalize";
import { PULL_REQUEST_ITEM, pullRequestAt, pullRequestFactsSchema, pullRequestState, reviewWordSchema, type PullRequestFacts, type PullRequestReviewer } from "./pull-request-facts";
import type { GitHubCall } from "./poll";
import type { GitHubSubscriptionProvider } from "./provider";
import { checksOf, everyPage } from "./pull-request-checks";
import { PULL_REQUEST_GOAL, pullRequestFields, pullRequestSteps, type CodingWorkers } from "./pull-request-steps";
import type { Reviewers } from "./pull-request-review";
import { watchRepository, watchRepositoryResources } from "./watch-repository";

/** How long a look waits for GitHub to work out conflicts, which it starts on when asked: the wait before each further read. */
const MERGEABLE_WAITS_MS = [500, 1_500, 3_000];

const INSTRUCTIONS = `This item is a GitHub pull request. Each commit is reviewed by the reviewers this app has, and the coding task that opened it hears what they found, and pushes the fix. Then its checks have to pass, and somebody merges it on GitHub.

- You can't merge it, approve it or close it. Only GitHub says that it's merged or closed.
- When the user wants something changed in it, keep that as a \`request\`, in their own words, and tell the task that works on it.`;

const NO_ACCOUNT = "No GitHub account is connected.";
const NOT_SEEN = "This GitHub account can't see that pull request.";
const OUT_OF_READS = "GitHub's hourly limit is used up.";
const NO_ANSWER = "GitHub didn't answer.";

/** Why a look can't go on, in the sentence a user reads. */
class Unread extends Error {}

/** `call`, throwing the sentence to show when GitHub gives no answer to read at all. Any other refusal is the caller's to judge. */
const answering =
  (call: GitHubCall): GitHubCall =>
  async (ctx, path, etag) => {
    const res = await call(ctx, path, etag);
    if (res === undefined) throw new Unread(NO_ACCOUNT);
    if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")))) throw new Unread(OUT_OF_READS);
    if (res.status >= 500) throw new Unread(NO_ANSWER);
    return res;
  };

/** What each reviewer last said, from the reviews GitHub lists oldest first. A comment takes no verdict back, and a dismissed verdict is no verdict. */
function reviewersOf(reviews: readonly Record<string, unknown>[], author: unknown, head: string): PullRequestReviewer[] {
  const by = new Map<string, { verdict?: PullRequestReviewer; comment?: PullRequestReviewer }>();
  for (const review of reviews) {
    const login = obj(review.user)?.login ?? "ghost";
    if (typeof login !== "string" || login === author) continue;
    const last = by.get(login) ?? {};
    by.set(login, last);
    const said = (word: PullRequestReviewer["said"]): PullRequestReviewer => ({ login, said: word, onHead: review.commit_id === head });
    if (review.state === "APPROVED") last.verdict = said("approved");
    else if (review.state === "CHANGES_REQUESTED") last.verdict = said("changes-requested");
    else if (review.state === "DISMISSED") delete last.verdict;
    else if (review.state === "COMMENTED") last.comment = said("commented");
  }
  return [...by.values()].flatMap(({ verdict, comment }) => verdict ?? comment ?? []);
}

/** Read the pull request itself, or say why it can't be. "Not found" is what GitHub says of a private one this account can't see. */
async function readPull(call: GitHubCall, ctx: BlockContext, repo: string, number: number) {
  const res = await call(ctx, `${repo}/pulls/${number}`);
  if (res?.ok !== true) throw new Unread(NOT_SEEN);
  const pr = obj(await res.json()) ?? {};
  const state = pullRequestState(pr);
  const ended = state === "merged" || state === "closed";
  // GitHub says null once the fork is deleted.
  const from = obj(pr.head)?.repo;
  return {
    title: String(pr.title),
    url: String(pr.html_url),
    head: String(obj(pr.head)?.sha),
    state,
    ended,
    conflicts: ended || typeof pr.mergeable !== "boolean" ? null : !pr.mergeable,
    fork: from === null || (obj(from) !== undefined && `/repos/${String(obj(from)!.full_name)}`.toLowerCase() !== repo.toLowerCase()),
    author: obj(pr.user)?.login,
    base: obj(pr.base)?.ref as string | undefined,
  };
}

/** What {@link pullRequestType} is built with. */
export interface PullRequestTypeOptions {
  /** GitHub, read as whoever is looking, and posted to as the user whose item is reviewed. */
  readonly provider: GitHubSubscriptionProvider;
  /** Who reviews each commit, by name. With none, the item goes straight to its checks. */
  readonly reviewers?: Reviewers;
  /** How the app's coders are found, for a finding that no coding task is left to fix. */
  readonly coding?: CodingWorkers;
}

/** The type. */
export function pullRequestType({ provider, reviewers = {}, coding }: PullRequestTypeOptions): DefinedWorkItemType<typeof pullRequestFactsSchema, "merged" | "closed"> {
  const call = answering(provider.call);

  /** Follow the pull request for the item's `session`, or stop once it has `ended`. @returns Whether it started now. */
  const setFollow = async (ctx: BlockContext, installation: WorkerInstallation, session: string, thread: string, ended: boolean): Promise<boolean> => {
    const tenantId = ctx.session.identity.tenantId || undefined;
    // One per item session. Its id repeats across a user's tenants, whose subscriptions share a cell.
    const id = tenantId === undefined ? session : `${session}@${encodeURIComponent(tenantId)}`;
    const saved = await subscriptionsOf(ctx).getOptional(id);
    const followed = saved !== undefined && (await readCommitted(saved, (subscription) => subscription.enabled));
    if (ended) {
      if (followed) await unsubscribe(ctx, id, "thread_closed");
      return false;
    }
    if (followed) return false;
    const polling = pollingOn(installation);
    const outcome = await subscribe(
      ctx,
      [provider],
      { provider: GITHUB_PROVIDER, thread, kinds: ["review", "check", "push", "pull_request"], interest: "What changed on the pull request, for its work item." },
      { sessionId: session, flow: "work-item", worker: "work-item", ...(tenantId === undefined ? {} : { tenantId }) },
      { id, hearsClose: true, readsSource: true, ...(polling === undefined ? {} : { polling }) },
    );
    if ("refused" in outcome) throw new Error(outcome.refused);
    return true;
  };

  const look = (installation: WorkerInstallation) =>
    handler({
      name: "look-at-pull-request",
      inputSchema: lookInputSchema,
      outputSchema: z.union([z.object({ failed: z.string() }), z.object({ facts: pullRequestFactsSchema })]),
      resources: { ...subscriptionResources, ...installationPolling(installation).resources },
      execute: async ({ key, session }, ctx): Promise<LookAnswer<PullRequestFacts>> => {
        const at = pullRequestAt(key);
        if (at === undefined) return { failed: NOT_SEEN };
        const repo = `/repos/${at.repository}`;
        try {
          let pr = await readPull(call, ctx, repo, at.number);
          const follow = async (ended: boolean): Promise<boolean> =>
            session !== null &&
            (await setFollow(ctx, installation, session, githubThreadKey(at.repository, at.number), ended).catch((error: unknown) => {
              // The facts are still good. The next look tries again.
              console.warn(`[github] the work item for ${pr.url} ${ended ? "still follows it" : "isn't following it"}: ${errorText(error)}`);
              return false;
            }));
          // What happened between the read and the follow is heard by neither.
          if (!pr.ended && (await follow(false))) pr = await readPull(call, ctx, repo, at.number);
          for (const wait of MERGEABLE_WAITS_MS) {
            if (pr.ended || pr.conflicts !== null) break;
            await new Promise((done) => setTimeout(done, wait));
            pr = await readPull(call, ctx, repo, at.number);
          }
          const reviews = await everyPage(call, ctx, `${repo}/pulls/${at.number}/reviews?per_page=100`);
          const by = reviews === undefined ? [] : reviewersOf(reviews, pr.author, pr.head);
          const said = reviews === undefined ? "unknown" : (reviewWordSchema.options.find((word) => by.some((reviewer) => reviewer.said === word)) ?? "none");
          const checks = pr.ended ? null : await checksOf(call, ctx, repo, pr.head, pr.base);
          // Last: a look that fails keeps the open facts, so it must keep hearing the pull request too.
          if (pr.ended) await follow(true);
          return { facts: { title: pr.title, url: pr.url, head: pr.head, state: pr.state, checks, conflicts: pr.conflicts, fork: pr.fork, reviews: { said, by } } };
        } catch (error) {
          if (error instanceof Unread) return { failed: error.message };
          console.warn(`[github] a look at ${key} failed: ${errorText(error)}`);
          return { failed: NO_ANSWER };
        }
      },
    });

  const { milestones, work, tools } = pullRequestSteps({ github: provider, reviewers, type: () => type, ...(coding === undefined ? {} : { coding }) });
  const type = defineWorkItemType({
    name: PULL_REQUEST_ITEM,
    description: "A GitHub pull request. It closes when GitHub says it's merged or closed.",
    goal: PULL_REQUEST_GOAL,
    fields: pullRequestFields,
    // Anybody else's `Stop reviews` would let a pull request past unreviewed.
    userOnly: Object.keys(pullRequestFields),
    instructions: INSTRUCTIONS,
    milestones,
    work,
    tools,
    endsShort: ["closed"],
    // Somebody else's closes unheard, unless this user follows it.
    onWaited: {
      run: async (ctx, key) => {
        const at = pullRequestAt(key);
        if (at !== undefined) await watchRepository(ctx, at.repository, at.number);
      },
      resources: watchRepositoryResources,
    },
    facts: pullRequestFactsSchema,
    outcomes: ["merged", "closed"],
    look,
    accept: handler({
      name: "accept-pull-request",
      inputSchema: pullRequestFactsSchema,
      outputSchema: z.enum(["merged", "closed"]).nullable(),
      execute: ({ state }) => (state === "merged" || state === "closed" ? state : null),
    }),
  });
  return type;
}
