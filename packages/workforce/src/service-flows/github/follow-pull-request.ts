// FIX-2535 D2.
/**
 * A coding session follows the GitHub pull request it opened from the moment
 * its record of opening it is written: the follower a host hands
 * harness-manager (`harnessManager({ onPullRequestRecorded })`). Each new row
 * in the session's pull-request record, written mid-turn as the harness's
 * create call settles, or by the turn-end branch check, subscribes the session
 * to that pull request through the one `subscribe` (ER-5), as the session's
 * own user, hearing its reviews, comments and CI. So a check that completes
 * before the opening turn ends is heard, and the agent never has to subscribe
 * itself. A merge or close reaches the session too, whoever made it, so a task
 * waiting on its pull request wakes, and then ends the
 * subscription (ER-7 as amended); the session's other subscriptions stay.
 * The subscription names the run's task, so a task that fails or is
 * cancelled ends it too.
 *
 * Each run of a task also follows the session's open pull requests again,
 * so a follow-up task, which shares its root's session, rebinds
 * the one subscription per session and thread to itself. The close it is sent
 * names the pull request (`closes`), which ends a review stop naming the same.
 *
 * A pull request on a host other than `github.com` is not followed, nor one
 * recorded already closed or merged, nor one whose close the session already heard.
 *
 * With `workstream` (`pullRequestWorkstream`), a run that works a task also opens that pull
 * request's workstream, by key, in the session that recorded it, before the follower returns
 * (FIX-3315). Its own follow is a second subscription, written for the workstream's session: it
 * hears reviews, checks, a push and the close, whoever sent them, and the task's follow is as it was.
 * A pull request recorded by a run with no task opens none.
 */
import { PULL_REQUEST_EVENT, type FollowingRun, type PullRequestFollower, type RecordedPullRequest } from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import { openWorkstream, WORKSTREAM_FLOW, type DefinedWorkstream } from "@flow-state-dev/workstreams";
import { boardSessionFromBirthState } from "../../conversation-board/birth-state-board";
import { PULL_REQUEST_WORKSTREAM, type PullRequestWorkstreamInput } from "./pull-request-workstream";
import type { WorkerInstallation } from "../../workers/installation";
import { installationPolling, pollingOn } from "../../subscriptions/poll";
import { subscriptionResources } from "../../subscriptions/rows";
import { subscribe, type SubscribeInput, type SubscribeOutcome, type SubscriptionProvider } from "../../subscriptions/subscribe";
import { GITHUB_PROVIDER, githubThreadKey } from "./normalize";

/** The kinds a followed pull request is heard for. **Pinned.** */
export const FOLLOWED_PULL_REQUEST_KINDS = ["review", "comment", "check"] as const;

/** The kinds a pull request's workstream hears on its own follow, beside its close. */
export const WORKSTREAM_FOLLOWED_KINDS = ["review", "check", "push"] as const;

/** Who a workstream's follow names as the session that hears: no worker runs there. */
const WORKSTREAM_HEARER = "workstream";

/** What {@link followPullRequest} is built with. */
export interface FollowPullRequestOptions {
  /** The providers a session may subscribe on; GitHub's must be among them. */
  readonly providers: readonly SubscriptionProvider[];
  /** Called with what each subscribe came to, for a host that records it. */
  readonly onFollowed?: (pr: RecordedPullRequest, outcome: SubscribeOutcome, ctx: BlockContext) => void | Promise<void>;
  /**
   * The app's installation, when the app polls: following a pull request makes
   * the user's poll for it once `hireWorkforce` was given `routines.poll`.
   */
  readonly installation?: WorkerInstallation;
  /**
   * The screens the follow lists, for a host whose coding session acts on
   * what it hears: an event they refuse never reaches the session (a custom
   * screen such as the trusted reviewers' list screen, declared on the
   * provider). Absent: every sender the sender screen passes.
   */
  readonly screens?: SubscribeInput["screens"];
  /**
   * Also hear senders outside the project (not members, collaborators or
   * trusted bots). Only with a screen that names who is heard, such as an
   * `allow` list: on its own it lets anyone through.
   */
  readonly outsiders?: true;
  // FIX-2873.
  /**
   * Hand every bot sender on to this custom screen, which `screens` must list,
   * rather than only the bots the service trusts: that screen decides which bots
   * this follow hears. No other subscription is affected.
   */
  readonly botsScreenedBy?: string;
  // FIX-3315.
  /**
   * The Pull Request workstream (`pullRequestWorkstream`), installed with the workstreams kit:
   * each newly recorded pull request of a run that works a task opens one, in the recording
   * session, and follows the pull request for it.
   */
  readonly workstream?: DefinedWorkstream;
}

/** The thread a recorded pull request is followed on, or `undefined` when it isn't GitHub's. */
export function pullRequestThread(pr: Pick<RecordedPullRequest, "host" | "owner" | "name" | "number">): string | undefined {
  return pr.host.toLowerCase() === "github.com" ? githubThreadKey(`${pr.owner}/${pr.name}`, pr.number) : undefined;
}

/** Build the follower: each newly recorded GitHub pull request subscribes the session to it. */
export function followPullRequest(options: FollowPullRequestOptions): PullRequestFollower {
  // A removed key fails loudly: dropped quietly, it would let every sender through (BP-034).
  if (Object.hasOwn(options, "allow")) {
    throw new Error("followPullRequest no longer takes `allow`; list a screen in `screens`, such as the custom screen githubTrustedReviewersScreen builds.");
  }
  if (options.workstream !== undefined && options.workstream.name !== PULL_REQUEST_WORKSTREAM) {
    throw new Error(`followPullRequest's workstream is the Pull Request workstream (pullRequestWorkstream), not "${options.workstream.name}".`);
  }
  const screens = options.screens;
  const follower = async (ctx: BlockContext, pr: RecordedPullRequest, run?: FollowingRun): Promise<void> => {
    const thread = pullRequestThread(pr);
    // Recorded already closed or merged (the branch check found it late): its closing event has
    // passed, so nothing would end a subscription made now.
    if (thread === undefined || pr.state === "closed" || pr.state === "merged") return;
    const polling = options.installation === undefined ? undefined : pollingOn(options.installation);
    const outcome = await subscribe(
      ctx,
      options.providers,
      {
        provider: GITHUB_PROVIDER,
        thread,
        kinds: [...FOLLOWED_PULL_REQUEST_KINDS],
        ...(screens === undefined ? {} : { screens }),
        ...(options.outsiders === true ? { outsiders: true as const } : {}),
        interest: `Reviews, comments and CI on pull request #${pr.number}, which this session opened.`
      },
      undefined,
      // Its close reaches the session, so a task waiting on the pull request wakes (FIX-2535 D3).
      // The run's task, when it works one: its failure or cancel ends the follow.
      {
        hearsClose: true,
        // FIX-3008: its close names this pull request, so a review of work on it ends when it merges or closes.
        closes: { event: PULL_REQUEST_EVENT, key: pr.key },
        // Followed again by a later task in the session: never after its close was heard.
        notAfterClose: true,
        ...(run?.taskId === undefined ? {} : { taskId: run.taskId }),
        ...(polling === undefined ? {} : { polling }),
        ...(options.botsScreenedBy === undefined ? {} : { botsScreenedBy: options.botsScreenedBy })
      }
    );
    await options.onFollowed?.(pr, outcome, ctx);
    // Closed since it was recorded: nothing left to follow, and nothing went wrong.
    if ("refused" in outcome && !outcome.refused.startsWith("closed:")) throw new Error(outcome.refused);
    if ("id" in outcome && options.workstream !== undefined && run?.taskId !== undefined) await openPullRequestWorkstream(ctx, pr, thread, run.taskId, polling);
  };

  /** Open the pull request's workstream in this session, and follow the pull request for it. */
  const openPullRequestWorkstream = async (ctx: BlockContext, pr: RecordedPullRequest, thread: string, taskId: string, polling: ReturnType<typeof pollingOn> | undefined) => {
    const input: PullRequestWorkstreamInput = {
      owner: pr.owner,
      name: pr.name,
      number: pr.number,
      url: pr.url,
      recordedIn: ctx.session.identity.id,
      board: boardSessionFromBirthState(ctx) ?? null,
    };
    const opened = await openWorkstream(ctx, { workstream: PULL_REQUEST_WORKSTREAM, key: pr.key, title: `${pr.owner}/${pr.name}#${pr.number}`, input });
    const tenantId = ctx.session.identity.tenantId;
    const followed = await subscribe(
      ctx,
      options.providers,
      {
        provider: GITHUB_PROVIDER,
        thread,
        kinds: [...WORKSTREAM_FOLLOWED_KINDS],
        interest: `Reviews, checks and pushes on pull request #${pr.number}, for its workstream.`
      },
      {
        sessionId: opened.sessionId,
        flow: WORKSTREAM_FLOW,
        worker: WORKSTREAM_HEARER,
        taskId,
        ...(tenantId === undefined || tenantId.length === 0 ? {} : { tenantId })
      },
      // Its judges read GitHub: whoever sent an event, it only says when to look again.
      { hearsClose: true, notAfterClose: true, anySender: true, taskId, ...(polling === undefined ? {} : { polling }) }
    );
    if ("refused" in followed && !followed.refused.startsWith("closed:")) throw new Error(followed.refused);
  };
  return Object.assign(follower, {
    resources: options.installation === undefined ? subscriptionResources : { ...subscriptionResources, ...installationPolling(options.installation).resources }
  });
}
