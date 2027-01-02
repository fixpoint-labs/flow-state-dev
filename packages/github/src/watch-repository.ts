// FIX-3538.
/**
 * Watching a whole GitHub repository, as a user whose coding tasks work in it or whose items wait on
 * a pull request there. It keeps the work items of pull requests that no task recorded, and tells the
 * user's own waiting items when one opens, closes or reopens.
 *
 * It's an ordinary subscription to the repository, heard by one small session for each user and
 * repository. An event only wakes it: it reads the repository's latest pull requests as that user, and
 * acts on the ones that changed. No model reads any of it.
 *
 * - **Ours** is a pull request on a branch one of this user's tasks cut in the same repository,
 *   opened after the branch was cut. Its item starts by itself. Who opened it proves nothing, since one
 *   account may do everything, and a fork's branch proves nothing either, since anyone can name one.
 * - **Any other** gets an item that's for nobody, which costs no model call until somebody starts it.
 *
 * A subscription hears at most 30 events an hour, and only the close of the very thread it
 * follows always gets through. So a pull request an item waits on is also followed by itself.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import { errorText, readCommitted } from "@flow-state-dev/core/helpers";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { BlockContext, FlowInstance } from "@flow-state-dev/core/types";
import { isWaitedOn, noticeWorkItem, openWorkItem, readWorkItem, workItemResources, type DefinedWorkItemType, type WorkItemRef } from "@flow-state-dev/work-items";
import { messageReceivedEntry, messageReceivedSchema, subscribe, subscriptionResources, type WorkerInstallation } from "@flow-state-dev/workforce";
import { installationPolling, pollingOn, sha256Hex, subscriptionsOf } from "@flow-state-dev/workforce/internal";
import { worktreesCollection, type WorktreeCollection } from "@flow-state-dev/workspace";
import { z } from "zod";
import { GITHUB_PROVIDER, githubThreadKey, obj } from "./normalize";
import { PULL_REQUEST_ITEM, pullRequestState, type PullRequestFacts } from "./pull-request-facts";
import type { GitHubSubscriptionProvider } from "./provider";

/** The flow's kind, part of its sessions' stored records. **Pinned.** */
const GITHUB_WATCH_FLOW = "github-watch";
const WATCH_ENTRY = "watch";

/** How many items for other people's pull requests one repository may add, or read again for a new title, in an hour, so a flood of them can't fill the list or use up GitHub's limit. */
const NEW_AN_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

// The engine's reserved prefix, spelled here because this package takes nothing from the engine.
const INTERNAL_SESSION_PREFIX = "fsd-internal.";

const repositorySchema = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

const watchStateSchema = z.object({
  repository: repositorySchema.nullable().default(null).readonly(),
  /** Each listed pull request as it was last acted on, by number. Null before the first read. */
  seen: z.record(z.object({ state: z.string(), title: z.string() })).nullable().default(null),
  /** When each item for somebody else's pull request was made, or read again for a new title, within the last hour. */
  made: z.array(z.number()).default([]),
});
type WatchState = z.infer<typeof watchStateSchema>;

const watchInputSchema = z.object({
  /** A pull request an item of this user's waits on. */
  waitsOn: z.number().int().positive().nullable().default(null),
});

/** What a block that calls {@link watchRepository} declares. */
export const watchRepositoryResources = { ...subscriptionResources };

interface Principal {
  readonly userId: string;
  readonly orgId: string;
  readonly tenantId?: string;
}

function principalOf(ctx: BlockContext): Principal {
  const { userId, orgId, tenantId } = ctx.session.identity;
  if (userId === undefined || orgId === undefined) throw new Error("watching a repository needs a user and an organization");
  return { userId, orgId, ...(tenantId ? { tenantId } : {}) };
}

/** GitHub's names ignore case, so one repository has one watch however it's written. */
const watchSessionId = async ({ userId, orgId }: Principal, repository: string): Promise<string> =>
  `${INTERNAL_SESSION_PREFIX}github-watch-${await sha256Hex(JSON.stringify([userId, orgId, repository.toLowerCase()]), 20)}`;

/** One subscription for each of the session's threads. Its session id repeats across a user's tenants, whose subscriptions share a cell. */
const followId = (session: string, { tenantId }: Principal, number?: number): string =>
  `${session}${number === undefined ? "" : `-${number}`}${tenantId === undefined ? "" : `@${encodeURIComponent(tenantId)}`}`;

async function isFollowed(ctx: BlockContext, id: string): Promise<boolean> {
  const saved = await subscriptionsOf(ctx).getOptional(id);
  return saved !== undefined && (await readCommitted(saved, ({ enabled }) => enabled)) === true;
}

/**
 * Watch `repository` (`owner/name`) as the running user from now on, and the pull request `waitsOn` by itself
 * too when an item of theirs waits on it. Nothing happens when it's watched already. The calling block
 * declares {@link watchRepositoryResources}.
 *
 * @throws Error when the watch can't be started, such as in an app without the GitHub kit.
 */
export async function watchRepository(ctx: BlockContext, repository: string, waitsOn?: number): Promise<void> {
  const principal = principalOf(ctx);
  const name = repositorySchema.parse(repository).toLowerCase();
  const session = await watchSessionId(principal, name);
  if ((await isFollowed(ctx, followId(session, principal))) && (waitsOn === undefined || (await isFollowed(ctx, followId(session, principal, waitsOn))))) return;
  const sent = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: WATCH_ENTRY,
    flowKind: GITHUB_WATCH_FLOW,
    session: { id: session, state: { repository: name } },
    payload: { waitsOn: waitsOn ?? null },
    from: "watch-repository",
  });
  if (!sent.ok) throw new Error(`${name} isn't watched: ${sent.refused}: ${sent.detail}`);
}

/** The `owner/name` of a repository given as `github.com/owner/name`, or `undefined` when it's anywhere else. */
export function repositoryAt(given: string | null | undefined): string | undefined {
  const at = /^(?:www\.)?github\.com\/(.+)$/i.exec(given ?? "")?.[1];
  return at !== undefined && repositorySchema.safeParse(at).success ? at : undefined;
}

/** Whether one of the running user's coding tasks has worked in `repository`. The calling block declares `resources: { worktrees: worktreesCollection }`. */
export async function worksIn(ctx: BlockContext, repository: string): Promise<boolean> {
  const { worktrees } = ctx.resources as unknown as { worktrees: WorktreeCollection };
  return (await worktrees.list()).some(({ state }) => repositoryAt(state.pullRequestsIn)?.toLowerCase() === repository.toLowerCase());
}

/** A pull request as a repository's list has it. */
interface Listed {
  readonly number: number;
  readonly state: PullRequestFacts["state"];
  readonly head: string;
  readonly title: string;
  readonly body: string;
  /** Its branch, when it's in this repository and not in a fork. */
  readonly branch: string | undefined;
  readonly createdAt: number;
}

function listedOf(value: unknown, repository: string): Listed[] {
  const pr = obj(value);
  if (pr === undefined || typeof pr.number !== "number") return [];
  const head = obj(pr.head);
  const from = obj(head?.repo)?.full_name;
  return [
    {
      number: pr.number,
      state: pullRequestState(pr),
      head: String(head?.sha),
      title: String(pr.title),
      body: typeof pr.body === "string" ? pr.body : "",
      branch: typeof from === "string" && from.toLowerCase() === repository && typeof head?.ref === "string" ? head.ref : undefined,
      createdAt: Date.parse(String(pr.created_at)),
    },
  ];
}

const itemFor = (repository: string, number: number): WorkItemRef => ({ type: PULL_REQUEST_ITEM, key: `github.com/${repository}/${number}` });

/** How many pull requests one text may name. */
const MOST_NAMED = 10;

/** The pull requests a text names, in this repository (`#12`) or another (`acme/api#12`, or its link). */
function namedIn(text: string, repository: string): WorkItemRef[] {
  const found = new Map<string, WorkItemRef>();
  const add = (at: string, number: string) => {
    const item = itemFor(at.toLowerCase(), Number(number));
    if (found.size < MOST_NAMED) found.set(item.key, item);
  };
  for (const [, at, number] of text.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d{1,9})\b/gi)) add(at!, number!);
  for (const [, at, number] of text.matchAll(/(?<![\w/.-])([\w.-]+\/[\w.-]+)?#(\d{1,9})\b/g)) add(at ?? repository, number!);
  return [...found.values()];
}

/** The flow whose sessions watch. One for each user and repository. */
export function githubWatchFlow(provider: GitHubSubscriptionProvider, installation: WorkerInstallation, type: DefinedWorkItemType<z.ZodType<PullRequestFacts, z.ZodTypeDef, any>, string>): FlowInstance<any, any> {
  const follow = async (ctx: BlockContext, repository: string, number?: number): Promise<void> => {
    const principal = principalOf(ctx);
    const session = ctx.session.identity.id;
    const id = followId(session, principal, number);
    if (await isFollowed(ctx, id)) return;
    const polling = pollingOn(installation);
    const outcome = await subscribe(
      ctx,
      [provider],
      {
        provider: GITHUB_PROVIDER,
        thread: number === undefined ? `${GITHUB_PROVIDER}:${repository}` : githubThreadKey(repository, number),
        // By itself, a pull request is followed only for its close.
        kinds: number === undefined ? ["pull_request"] : [],
        interest: number === undefined ? "Which pull requests opened, closed or reopened, for their work items." : "When this pull request closes, for the work that waits on it.",
      },
      { sessionId: session, flow: GITHUB_WATCH_FLOW, worker: GITHUB_WATCH_FLOW, ...(principal.tenantId === undefined ? {} : { tenantId: principal.tenantId }) },
      { id, readsSource: true, ...(number === undefined ? {} : { hearsClose: true as const }), ...(polling === undefined ? {} : { polling }) },
    );
    if ("refused" in outcome) throw new Error(outcome.refused);
  };

  /** Read the latest pull requests, and act on the ones that changed. One that can't be acted on is tried again at the next wake. */
  const readRepository = async (ctx: BlockContext, state: WatchState, repository: string): Promise<void> => {
    const res = await provider.call(ctx, `/repos/${repository}/pulls?state=all&sort=updated&direction=desc&per_page=100`);
    if (res?.ok !== true) throw new Error(`GitHub answered ${res === undefined ? "nothing: no account is connected" : res.status}`);
    const body: unknown = await res.json();
    const listed = (Array.isArray(body) ? body : []).flatMap((each) => listedOf(each, repository));
    const first = state.seen === null;
    const now = Date.now();
    const made = state.made.filter((at) => at > now - HOUR_MS);

    let cut: Map<string, number> | undefined;
    /** When this user's own tasks cut each branch here, read once and only when it's needed. */
    const cutAt = async (branch: string): Promise<number | undefined> => {
      if (cut === undefined) {
        cut = new Map();
        for (const { state: worktree } of await (ctx.resources as unknown as { worktrees: WorktreeCollection }).worktrees.list()) {
          if (worktree.branch == null || worktree.cutAt == null || worktree.state === "lost") continue;
          if (repositoryAt(worktree.pullRequestsIn)?.toLowerCase() === repository) cut.set(worktree.branch, Math.min(worktree.cutAt, cut.get(worktree.branch) ?? Infinity));
        }
      }
      return cut.get(branch);
    };
    const isOurs = async (pr: Listed): Promise<boolean> => {
      const at = pr.branch === undefined ? undefined : await cutAt(pr.branch);
      // GitHub's time has no milliseconds.
      return at !== undefined && pr.createdAt + 1_000 > at;
    };

    /** @returns Whether it's dealt with. */
    const act = async (pr: Listed, turned: boolean): Promise<boolean> => {
      const ref = itemFor(repository, pr.number);
      const item = await readWorkItem(ctx, type, ref.key);
      const open = pr.state === "open" || pr.state === "draft";
      if (open && (item === null || item.forUser === null) && (await isOurs(pr))) {
        await openWorkItem(ctx, ref, undefined, { start: true });
        return true;
      }
      if (item === null) {
        // What was open or closed before the watch began isn't brought in: the first thing that happens to one does that.
        if (!open || first) return true;
        if (made.length >= NEW_AN_HOUR) return false;
        await noticeWorkItem(ctx, ref, namedIn(`${pr.title}\n${pr.body}`, repository));
        made.push(now);
        return true;
      }
      const waited = await isWaitedOn(ctx, ref);
      if (waited && open) await follow(ctx, repository, pr.number);
      // An item that's for somebody follows its own pull request, until it closes.
      const stale = item.forUser === null || (item.forUser === principalOf(ctx).userId && item.facts?.state !== pr.state);
      if (item.forUser === null && !turned) {
        // Only its title changed. Anybody may do that, as often as they like.
        if (made.length >= NEW_AN_HOUR) return false;
        made.push(now);
      }
      if (stale || (waited && turned)) await noticeWorkItem(ctx, ref, item.forUser === null ? namedIn(`${pr.title}\n${pr.body}`, repository) : []);
      return true;
    };

    const seen: NonNullable<WatchState["seen"]> = {};
    for (const pr of listed) {
      const before = state.seen?.[pr.number];
      const is = { state: pr.state, title: pr.title };
      const turned = before?.state !== is.state;
      const done =
        (!turned && before?.title === is.title) ||
        (await act(pr, turned).catch((error: unknown) => {
          console.warn(`[github] ${repository}#${pr.number} changed, and its work item wasn't told: ${errorText(error)}`);
          return false;
        }));
      if (done) seen[pr.number] = is;
      else if (before !== undefined) seen[pr.number] = before;
    }
    await ctx.session.patchState({ seen, made });
  };

  const turn = (name: string, inputSchema: z.ZodTypeAny) =>
    handler({
      name,
      inputSchema,
      outputSchema: z.object({}),
      sessionStateSchema: watchStateSchema,
      resources: { ...workItemResources, ...subscriptionResources, ...installationPolling(installation).resources, worktrees: worktreesCollection },
      execute: async (input, ctx) => {
        const { repository } = ctx.session.state;
        if (repository === null) return {};
        const { waitsOn } = watchInputSchema.catch({ waitsOn: null }).parse(input);
        // Followed first: what happens between a read and a follow is heard by neither.
        await follow(ctx, repository);
        if (waitsOn !== null) {
          await follow(ctx, repository, waitsOn);
          // It may be too old to be on the list below.
          await noticeWorkItem(ctx, itemFor(repository, waitsOn));
        }
        await readRepository(ctx, watchStateSchema.parse(ctx.session.state), repository);
        return {};
      },
    });

  return defineFlow({
    kind: GITHUB_WATCH_FLOW,
    description: "Watches a GitHub repository for a user, and keeps the work items of its pull requests.",
    session: {
      stateSchema: watchStateSchema,
      serverOwned: ["seen", "made"],
      createCheck: async ({ principal, sessionId, state }: { principal: Principal; sessionId: string; state: Record<string, unknown> }) =>
        typeof state.repository === "string" && sessionId === (await watchSessionId(principal, state.repository))
          ? { ok: true }
          : { ok: false, status: 403, message: "A repository's watch is opened only by the server, for its user." },
    },
    request: { concurrency: "queue" },
    actions: {},
    internal: {
      actions: {
        [WATCH_ENTRY]: { block: turn("watch-repository", watchInputSchema), concurrency: "defer" },
        onMessageReceived: {
          // Only that something happened counts: its words are somebody else's, and no model is here to read them.
          ...messageReceivedEntry({ installation, flowKind: GITHUB_WATCH_FLOW, turn: turn("watched-repository-moved", messageReceivedSchema) as never, landsWords: false, hearsOutside: true }),
          concurrency: "queue",
        },
      },
    },
  } as never)({ id: GITHUB_WATCH_FLOW }) as FlowInstance<any, any>;
}
