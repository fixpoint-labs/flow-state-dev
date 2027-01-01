// FIX-2535; epic FIX-2471 ER-4.
/**
 * GitHub as a subscription provider: who may read a thread, who the running
 * user is on GitHub, and what happened on a thread since its poll last looked. Each asks GitHub's API as the running request's own user, on a
 * token the app supplies for that user (ER-4): a repository the user can't
 * read is refused at subscribe, a private event is read again as its
 * subscriber before it is delivered, and a poll reads only what its user can.
 */
import type { BlockContext, SubscriptionEvent } from "@flow-state-dev/core/types";
import { redact, type SubscriptionProvider, type SubscriptionScreens } from "@flow-state-dev/workforce";
import { GITHUB_REVIEWERS_SCREEN } from "@flow-state-dev/workforce/internal";
import { GITHUB_PROVIDER, cutEventText, githubLoginId, obj } from "./normalize";
import { pollGitHubThread, type GitHubCall } from "./poll";
import { errorText } from "@flow-state-dev/core/helpers";

/** What {@link githubSubscriptionProvider} is built with. */
export interface GitHubSubscriptionProviderOptions {
  /** The running user's GitHub token, from the app's own store; none reads nothing. Never from the request's input. */
  token(ctx: BlockContext): string | undefined | Promise<string | undefined>;
  /** GitHub's REST API root. Default `https://api.github.com` (a GitHub Enterprise host names its own). */
  readonly apiUrl?: string;
  /** The `fetch` it calls. Default the global one. */
  readonly fetch?: typeof fetch;
  /**
   * The app's own screens on GitHub: its custom functions, and the model the
   * `interest` screen asks. Without an `interestModel`, a subscription that
   * lists `interest` is refused.
   */
  readonly screens?: SubscriptionScreens;
}

/** GitHub's provider: a {@link SubscriptionProvider} that also reads GitHub's REST API. */
export type GitHubSubscriptionProvider = SubscriptionProvider & {
  /** One GET of GitHub's REST API as the running request's user, on that user's token; `undefined` when they have none. */
  readonly call: GitHubCall;
  /** One POST of a JSON body to it, as the account the running user's own actions carry; `undefined` when they have none. */
  readonly post: GitHubPost;
};

/** One POST of a JSON body as the running user: the response, or `undefined` when there is no token. */
export type GitHubPost = (ctx: BlockContext, path: string, body: unknown) => Promise<Response | undefined>;

/** How long one request to GitHub may take, its body included, so a GitHub that never answers holds nobody. */
const GITHUB_TIMEOUT_MS = 20_000;

/** `owner/repo` from a GitHub thread key (`github:owner/repo` or `…#412`), or `undefined`. */
export function githubRepositoryOf(thread: string): string | undefined {
  const match = /^github:([^/#\s]+)\/([^/#\s]+)(?:#\d+)?$/.exec(thread);
  return match === null ? undefined : `${match[1]}/${match[2]}`;
}

/** Who last edited a comment, review, issue or pull request, and its text now. Only GitHub's GraphQL API says. */
const LAST_EDIT = "query($id: ID!) { node(id: $id) { ... on Comment { body lastEditedAt editor { __typename login } } } }";

/** Build GitHub's subscription provider. */
export function githubSubscriptionProvider(options: GitHubSubscriptionProviderOptions): GitHubSubscriptionProvider {
  const api = (options.apiUrl ?? "https://api.github.com").replace(/\/+$/, "");
  // GitHub Enterprise serves REST at `/api/v3` and GraphQL at `/api/graphql`.
  const graphql = `${api.replace(/\/v3$/, "")}/graphql`;
  const ask = async (ctx: BlockContext, url: string, headers: Record<string, string>, body?: unknown): Promise<Response | undefined> => {
    const token = await options.token(ctx);
    if (token === undefined || token.length === 0) return undefined;
    try {
      return await (options.fetch ?? fetch)(url, {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          ...headers
        },
        signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) })
      });
    } catch (error) {
      // Fetch failures may carry request headers; neither poll diagnostics nor stored errors may keep the bearer.
      const safe = new Error(redact(errorText(error), [token]));
      safe.name = error instanceof Error ? error.name : "Error";
      throw safe;
    }
  };
  const call: GitHubCall = (ctx, path, etag) => ask(ctx, `${api}${path}`, etag === undefined ? {} : { "if-none-match": etag });

  /**
   * Who last edited the text `event` carries, asked of GitHub: its editor, `none` when nobody edited it, or
   * `undefined` when that can't be known (no answer, a deleted account, or a text that changed since the poll read it).
   */
  const lastEditorOf = async (event: SubscriptionEvent, node: string, ctx: BlockContext): Promise<{ id: string; bot: boolean } | "none" | undefined> => {
    const res = await ask(ctx, graphql, { "content-type": "application/json" }, { query: LAST_EDIT, variables: { id: node } });
    if (res?.ok !== true) return undefined;
    const written = obj(obj(obj(await res.json())?.data)?.node);
    if (typeof written?.body !== "string" || cutEventText(written.body) !== event.text) return undefined;
    if (written.lastEditedAt === null) return "none";
    const editor = obj(written.editor);
    return typeof editor?.login === "string" ? { id: githubLoginId(editor.login), bot: editor.__typename === "Bot" } : undefined;
  };
  const trusted = options.screens?.custom?.[GITHUB_REVIEWERS_SCREEN];
  return {
    call,
    post: (ctx, path, body) => ask(ctx, `${api}${path}`, { "content-type": "application/json" }, body),
    ...(trusted === undefined
      ? {}
      : {
          // Every writer passes the reviewers' screen as the sender of a comment would: a check passes it whoever wrote it.
          async trusts(event, entry, ctx) {
            if (event.words === undefined) return false;
            const { writers, node } = event.words;
            const listed = async (writer: { id: string; bot: boolean }) =>
              (await trusted.screen({ ...event, kind: "comment", sender: { id: writer.id, name: writer.id, role: writer.bot ? "bot" : "unknown" } }, entry, ctx, { appReview: false })) === undefined;
            for (const writer of writers) if (!(await listed(writer))) return false;
            if (node === undefined) return true;
            const editor = await lastEditorOf(event, node, ctx);
            return editor === "none" || (editor !== undefined && (await listed(editor)));
          }
        }),
    // FIX-2536: as the polling user, since the poll schedule's mark.
    poll: (thread, cursor, ctx) => pollGitHubThread(call, thread, cursor, ctx, {}),
    provider: GITHUB_PROVIDER,
    ...(options.screens === undefined ? {} : { screens: options.screens }),
    async canRead(thread, ctx) {
      const repository = githubRepositoryOf(thread);
      if (repository === undefined) return false;
      try {
        return (await call(ctx, `/repos/${repository}`))?.ok === true;
      } catch {
        return false;
      }
    },
    async self(ctx) {
      try {
        const res = await call(ctx, "/user");
        if (res?.ok !== true) return undefined;
        const login = ((await res.json()) as { login?: unknown }).login;
        return typeof login === "string" && login.length > 0 ? githubLoginId(login) : undefined;
      } catch {
        return undefined;
      }
    }
  };
}
