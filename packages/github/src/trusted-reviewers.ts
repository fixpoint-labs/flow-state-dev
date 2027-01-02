// FIX-2789; FIX-2873 (D1 the default, D2 who is heard). The screen after the list screen: FIX-2880.
/**
 * Who may steer a coding session through GitHub: one stored list of trusted
 * reviewers, its custom screen, and the follow that lists it.
 *
 * - **The list** is the org's `github-reviewers` document. `GITHUB_REVIEWERS`
 *   (comma-separated logins, a bot as `name[bot]`) is its definition content:
 *   the default until the list is first saved. After that the stored row wins,
 *   an emptied list included, so emptying it trusts nobody. The
 *   only writer is the coordinator's tool (`./reviewers-tool`); no HTTP action
 *   writes it.
 * - **The screen** passes a `check` that failed, whoever ran it: CI is the app's report on a
 *   commit, not a reviewer steering the run, and a check carries only its name, outcome, head
 *   commit and link, never text the workflow wrote (see `./normalize`). A check that passed, was
 *   skipped or was cancelled is refused, so only red CI wakes the run. Any other event passes
 *   only when its sender is on the list, read
 *   for each event so an edit applies to the next comment with no restart. A
 *   listed bot passes as it is. A listed user must also be able to write to
 *   the repository, asked of GitHub when the event arrives
 *   (`GET /repos/{owner}/{repo}/collaborators/{login}/permission`): `admin`,
 *   `maintain` and `write` pass, and anything else, a sender GitHub doesn't
 *   know as a collaborator included, is refused. When GitHub can't be
 *   asked (no token, a failed call), the screen throws, which refuses the
 *   event as failed rather than on its content. Users and bots stay apart: a
 *   bot's id is its app slug, the same form as a user's login, so a user who
 *   registers a listed bot's name is not that bot.
 * - **The follow** is `followPullRequest` listing that screen first, taking
 *   outsiders, and handing bots on to the screen (`botsScreenedBy`), so a
 *   listed bot is heard on the run's own follow and on no other subscription.
 *   A later screen goes after the list screen and sees only senders it passed
 *   (an injection evaluator, when it lands).
 * - **Everyone else** is heard too, when the host names a worker for it (`unlisted`): that worker's
 *   conversation with the user follows the same pull request on the opposite screen. The words arrive
 *   checked and marked as a stranger's, as any follow's do, so its turn can read, recommend and ask,
 *   and the coding task hears none of it unless the user says so.
 */
import { defineMixin, defineResource, type DefinedMixin } from "@flow-state-dev/core";
import type { BlockContext, DeclaredResourceEntry } from "@flow-state-dev/core/types";
import type { PullRequestFollower } from "@flow-state-dev/core/harness";
import { z } from "zod";
import { errorText } from "@flow-state-dev/core/helpers";
import { deriveWorkerSessionId, subscribe, type CustomScreen, type SubscriptionProvider, type WorkerInstallation } from "@flow-state-dev/workforce";
import { GITHUB_REVIEWERS_SCREEN, pollingOn, sha256Hex, subscriptionsOf, type IndexEntry } from "@flow-state-dev/workforce/internal";
import { followPullRequest, pullRequestThread } from "./follow-pull-request";
import { GITHUB_PROVIDER, githubCheckFailed } from "./normalize";
import { githubRepositoryOf } from "./provider";
import { GITHUB_REVIEWERS_DOC, githubLoginsListed, githubReviewersDocument, isListedBot, reviewersDocumentOf, reviewersRender } from "./reviewers-document";
import { githubReviewersTool } from "./reviewers-tool";

/** The mixin a worker picks the tool through (`mixins: { githubReviewers: [tool] }`). */
const GITHUB_REVIEWERS_MIXIN = "githubReviewers";

/** The permissions that can push to a repository. */
const WRITES = new Set(["admin", "maintain", "write"]);

/** What {@link githubTrustedReviewersScreen} is built with. */
export interface GitHubTrustedReviewersScreenOptions {
  /** The trusted accounts (`login`, or `name[bot]` for a bot), read when each event arrives. */
  reviewers(ctx: BlockContext): readonly string[] | Promise<readonly string[]>;
  /**
   * A token that can read the repository's collaborators, for the subscription
   * being screened (its owner is `entry.userId`, set by the server); none fails the screen.
   */
  token(ctx: BlockContext, entry: IndexEntry): string | undefined | Promise<string | undefined>;
  /** GitHub's REST API root. Default `https://api.github.com`. */
  readonly apiUrl?: string;
  /** The `fetch` it calls. Default the global one. */
  readonly fetch?: typeof fetch;
  /** The resources `reviewers` reads, declared on the steps that run the screen. */
  readonly resources?: Readonly<Record<string, DeclaredResourceEntry>>;
}

/**
 * The accounts one setting lists: comma-separated, a bot by its login
 * (`greptile-apps[bot]`), each once, as {@link githubLoginsListed} reads them.
 */
function settingLogins(value: string | undefined): string[] {
  const items = (value ?? "").split(",").map((login) => `- ${login.trim()}`);
  return [...new Set(githubLoginsListed(items.join("\n")))];
}

/**
 * Whether `login` can push to `repository`, asked of GitHub with `token`
 * (`GET /repos/{owner}/{repo}/collaborators/{login}/permission`): `admin`,
 * `maintain` and `write` can; anything else, a login GitHub doesn't know as a
 * collaborator included, can't. Throws when GitHub can't be asked. The trusted
 * reviewers' screen and the reply poster ask it the same way.
 */
export async function canWriteTo(options: {
  readonly api: string;
  readonly token: string;
  readonly repository: string;
  readonly login: string;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}): Promise<boolean> {
  const res = await (options.fetch ?? fetch)(`${options.api}/repos/${options.repository}/collaborators/${encodeURIComponent(options.login)}/permission`, {
    headers: { authorization: `Bearer ${options.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
    // A cancelled request stops the lookup too.
    ...(options.signal === undefined ? {} : { signal: options.signal })
  });
  // GitHub answers 404 for a login that isn't a collaborator: no write access.
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${options.login}'s permission`);
  const body = (await res.json()) as { permission?: unknown; role_name?: unknown };
  return [body.permission, body.role_name].some((p) => typeof p === "string" && WRITES.has(p));
}

/** Build the screen. */
export function githubTrustedReviewersScreen(options: GitHubTrustedReviewersScreenOptions): CustomScreen {
  const api = (options.apiUrl ?? "https://api.github.com").replace(/\/+$/, "");
  return {
    describe: "a failed check, or the sender is a listed bot, or a listed user who can write to the repository",
    ...(options.resources === undefined ? {} : { resources: options.resources }),
    async screen(event, entry, ctx) {
      // CI by type, whoever ran it: a check carries only its name, outcome, commit and link (normalize). A red one passes.
      if (event.kind === "check") return githubCheckFailed(event) ? undefined : "a check that didn't fail";
      // As GitHub sends a sender's id: lower-cased, a bot keeping its `[bot]` here to tell it apart.
      const listed = (await options.reviewers(ctx)).map((login) => login.toLowerCase());
      // A bot is matched only against listed bots, and anyone else only against listed people.
      if (event.sender.role === "bot") {
        return listed.includes(`${event.sender.id}[bot]`) ? undefined : `bot "${event.sender.id}" isn't a trusted reviewer`;
      }
      if (!listed.filter((login) => !isListedBot(login)).includes(event.sender.id)) return `"${event.sender.id}" isn't a trusted reviewer`;
      const repository = event.threads.map(githubRepositoryOf).find((repo) => repo !== undefined);
      if (repository === undefined) return "the event names no repository";
      const token = await options.token(ctx, entry);
      if (token === undefined || token.length === 0) throw new Error("no token to ask GitHub who can write");
      const can = await canWriteTo({ api, token, repository, login: event.sender.id, ...(options.fetch === undefined ? {} : { fetch: options.fetch }), signal: ctx.signal });
      return can ? undefined : `"${event.sender.id}" can't write to ${repository}`;
    }
  };
}

/** The custom screen that passes the reviewers the trusted list doesn't. Part of saved follows. **Pinned**. */
export const GITHUB_UNLISTED_SCREEN = "github-unlisted-reviewers";

/**
 * The opposite of `trusted`, the list screen: it passes what a reviewer said that the list screen refuses.
 * A bot's plain comments (previews, coverage) aren't a review, so they're refused, and so is a review with no
 * words of its own, whose comments arrive by themselves.
 */
export function githubUnlistedReviewersScreen(trusted: CustomScreen): CustomScreen {
  return {
    describe: "a review or comment from anyone the trusted reviewers' screen refuses",
    ...(trusted.resources === undefined ? {} : { resources: trusted.resources }),
    async screen(event, entry, ctx) {
      if (event.kind !== "review" && event.kind !== "comment") return "not a review or a comment";
      if (event.text.trim() === "") return "it says nothing";
      if (event.sender.role === "bot" && event.object.id.startsWith("issue_comment:")) return "a bot's comment that isn't a review";
      return (await trusted.screen(event, entry, ctx)) === undefined ? "a trusted reviewer, whom the coding task hears" : undefined;
    }
  };
}

/** What {@link githubTrustedReviewers} is built with. */
export interface GitHubTrustedReviewersOptions {
  /** The one user who may change the list: the host's operator, as the session's server-set user. */
  readonly operator: string;
  /** The evaluation model the tool's judge reads the operator's message on. */
  readonly judgeModel: string;
  /**
   * The workers that may use the tool (`worker id`s): the host's coordinator. Any other worker that
   * reaches it, a hired one that picked its mixin or named it in `tools:`, is refused.
   */
  readonly holders: readonly string[];
  /** Where `GITHUB_REVIEWERS` is read from, once, when this is called. Default `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** The trusted reviewers, as a host installs them: {@link githubTrustedReviewers}. */
export interface GitHubTrustedReviewers {
  /** The `github-reviewers` document, its definition content built from `GITHUB_REVIEWERS`. */
  readonly document: DeclaredResourceEntry;
  /** `{ [GITHUB_REVIEWERS_DOC]: document }`, for a block or flow that declares it. */
  readonly resources: Readonly<Record<string, DeclaredResourceEntry>>;
  /** The listed accounts, read from the document for this request: the stored row, else the default. */
  read(ctx: BlockContext): Promise<string[]>;
  /**
   * The coordinator's `setGitHubReviewers` tool: the list's only writer, on the
   * operator's own typed word, judged, and approved in Inbox. A worker holds it
   * by naming it in its `tools:` line.
   */
  readonly tool: ReturnType<typeof githubReviewersTool>;
  /**
   * The same tool as a mixin, `githubReviewers`, with the document: for a worker
   * that writes no `tools:` line, which picks it under `mixins:`
   * (`githubReviewers: [tool]`). Picked by no worker, it grants nothing.
   */
  readonly mixin: DefinedMixin;
  /**
   * The follower a coding run's pull request is followed through: `followPullRequest`
   * listing the list screen first, taking outsiders, and handing bots on to it.
   * It delivers every failed check to the run's task (`wakesOnFailedCheck`).
   * `github` must declare the screen (`operatorGitHub({ reviewers })` does).
   *
   * @param options.unlisted The worker that hears everyone else's reviews and comments, in its conversation
   *   with the user, as a stranger's words. Without it, nobody hears them.
   */
  follow(github: SubscriptionProvider, options?: { readonly unlisted?: string }): (installation: WorkerInstallation) => PullRequestFollower;
}

/**
 * The trusted GitHub reviewers: the one stored list, its default read from
 * `GITHUB_REVIEWERS` now, at host start, its tool and its follow.
 */
export function githubTrustedReviewers(options: GitHubTrustedReviewersOptions): GitHubTrustedReviewers {
  const env = options.env ?? (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
  // Definition content, never a template: a template renders on every read and would hide a save.
  const document = defineResource({
    ref: GITHUB_REVIEWERS_DOC,
    scope: "org",
    stateSchema: z.object({}).passthrough(),
    default: {},
    content: githubReviewersDocument(settingLogins(env.GITHUB_REVIEWERS), { unsaved: true }),
    render: reviewersRender,
    description: "The GitHub accounts trusted to steer a coding run through comments on its pull request. Only the operator changes it.",
    llmReadable: true,
    llmWritable: false,
    client: { content: { read: true } }
  } as never) as DeclaredResourceEntry;
  const resources = { [GITHUB_REVIEWERS_DOC]: document };
  // The stored row whenever one exists, an emptied list included; the default only with none. No fallback here.
  const read = (ctx: BlockContext) => reviewersDocumentOf(ctx).read();
  const tool = githubReviewersTool({ operator: options.operator, judgeModel: options.judgeModel, holders: options.holders, document });
  return {
    document,
    resources,
    read,
    tool,
    mixin: defineMixin({ name: GITHUB_REVIEWERS_MIXIN, resources, presets: { tool: { tools: [tool] } } }),
    follow: (github, { unlisted } = {}) => (installation) => {
      const follower = followPullRequest({
        providers: [github],
        installation,
        // The list screen first: a later screen (FIX-2880's evaluator) goes after it, and sees only senders it passed.
        screens: [{ screen: "custom", name: GITHUB_REVIEWERS_SCREEN }],
        // The list screen decides who outside the project is heard, and which bots: no one it doesn't list.
        outsiders: true,
        botsScreenedBy: GITHUB_REVIEWERS_SCREEN,
        ...(unlisted === undefined ? {} : { onFollowed: (pr, outcome, ctx) => ("refused" in outcome ? undefined : followUnlisted(ctx, github, installation, unlisted, pullRequestThread(pr)!)) })
      });
      return Object.assign(follower, {
        // The list screen passes every failed check, whichever app ran it.
        wakesOnFailedCheck: true as const,
        ...(unlisted === undefined ? {} : { resources: { ...follower.resources, ...installation.resources } })
      });
    }
  };
}

/**
 * Have `worker`'s conversation with the running user follow `thread` for the reviewers the list doesn't
 * name. Once for each pull request: one the user stopped stays stopped, and one that ended as the pull
 * request closed starts again. It never throws, so the coding
 * task's own follow stands whatever comes of it.
 */
async function followUnlisted(ctx: BlockContext, github: SubscriptionProvider, installation: WorkerInstallation, worker: string, thread: string): Promise<void> {
  try {
    const { userId, orgId, tenantId } = ctx.session.identity;
    const hears = await installation.rosterWorker(ctx, worker);
    if (hears === undefined || userId === undefined || orgId === undefined) throw new Error(`"${worker}" isn't on the roster`);
    const id = `unlisted_${await sha256Hex(JSON.stringify([worker, thread.toLowerCase(), tenantId ?? ""]), 12)}`;
    const before = (await subscriptionsOf(ctx).getOptional(id))?.state;
    if (before !== undefined && before.endedReason !== "thread_closed") return;
    const polling = pollingOn(installation);
    const outcome = await subscribe(
      ctx,
      [github],
      {
        provider: GITHUB_PROVIDER,
        thread,
        kinds: ["review", "comment"],
        screens: [{ screen: "custom", name: GITHUB_UNLISTED_SCREEN }],
        outsiders: true,
        interest: "What reviewers who aren't on the trusted list say about this pull request."
      },
      { sessionId: await deriveWorkerSessionId({ userId, orgId, flow: hears.flow, criteria: { worker } }), flow: hears.flow, worker, ...(tenantId ? { tenantId } : {}) },
      { id, botsScreenedBy: GITHUB_UNLISTED_SCREEN, ...(polling === undefined ? {} : { polling }) }
    );
    if ("refused" in outcome) throw new Error(outcome.refused);
  } catch (error) {
    ctx.emit.status(`Reviewers who aren't on the trusted list won't be heard on ${thread}: ${errorText(error)}`, { transient: false });
  }
}
