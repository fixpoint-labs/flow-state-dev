/** What the plugin needs from GitHub, read with the sign-in Workstation already has. It writes one thing: the comments the user has seen and sent. */
import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import { mapLimit } from "@flow-state-dev/core/helpers";
import { readOperatorGitHubToken } from "@flow-state-dev/workforce";
import { kindOf, MOST, type Pull, repositoryIn, touchesOf, type Whose } from "../ui/rules";
import type { Changed } from "./change";
import { endOf, type Failure } from "./fix";

/** GitHub can't be read, in words for the user. */
export class Unread extends Error {}
/** GitHub gave up on a question that was too big. */
class TooMuch extends Error {}

const SIGN_IN = "Sign in with `gh auth login` in a terminal, or set GITHUB_TOKEN in Settings, then restart Workstation.";
const API = "https://api.github.com";
/** A post that got no answer may still have arrived. */
const UNSURE = "GitHub didn’t answer, so it isn’t certain whether this was posted. Look at the pull request on GitHub before you post it again.";
let token: string | undefined;

async function call(path: string, body?: unknown, as: "json" | "text" = "json", posts = false): Promise<unknown> {
  // Kept while it works: asking `gh` starts a program.
  token ??= readOperatorGitHubToken().token;
  if (token === undefined) throw new Unread(`Workstation has no GitHub sign-in. ${SIGN_IN}`);
  let answer: Response;
  try {
    answer = await fetch(`${API}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(30_000),
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
    });
  } catch {
    if (posts) throw new Unread(UNSURE);
    throw new Unread("GitHub didn’t answer. Check the connection and try again.");
  }
  if (answer.ok) return as === "json" ? answer.json() : answer.text();
  const said = await answer.json().then(({ message, errors }: { message?: unknown; errors?: unknown }) => {
    // Why a comment wasn't taken stands in the errors, as text or in an object.
    const why = posts && Array.isArray(errors) ? errors.map((one: unknown) => (typeof one === "string" ? one : (one as { message?: unknown } | null)?.message)).filter((one) => typeof one === "string") : [];
    return typeof message === "string" ? ` GitHub says: ${[message, ...why].join(". ").slice(0, 300)}` : "";
  }).catch(() => "");
  if (answer.status === 401) {
    token = undefined;
    throw new Unread(`GitHub refused the sign-in Workstation has. ${SIGN_IN}`);
  }
  if (answer.status === 429 || (answer.status === 403 && (answer.headers.get("x-ratelimit-remaining") === "0" || answer.headers.has("retry-after")))) throw new Unread("GitHub has had too many requests from this sign-in. Try again in a few minutes.");
  if (posts && answer.status >= 500) throw new Unread(UNSURE);
  if (posts) throw new Unread(answer.status === 403 || answer.status === 404 ? `The sign-in Workstation has may not comment there.${said}` : `GitHub didn’t take it, so nothing was posted.${said}`);
  if (answer.status === 403) throw new Unread(`The sign-in Workstation has may not read this.${said}`);
  if (answer.status === 404) throw new Unread("GitHub doesn’t show that to the sign-in Workstation has. Check the name, and that the sign-in can read it.");
  if (answer.status >= 502 && answer.status <= 504) throw new TooMuch("GitHub took too long to answer. Try again in a moment.");
  throw new Unread(`GitHub answered with an error (${answer.status}). Try again in a moment.${said}`);
}

/** The repository `folder` came from, when its `origin` is on GitHub. */
export async function repositoryOf(folder: string): Promise<string | undefined> {
  if (!isAbsolute(folder)) return undefined;
  try {
    const { stdout } = await promisify(execFile)("git", ["-C", folder, "remote", "get-url", "origin"], { timeout: 5_000 });
    return /github\.com[/:]/i.test(stdout) ? repositoryIn(stdout) : undefined;
  } catch {
    return undefined;
  }
}
/** Its name as GitHub writes it. */
export const repositoryNamed = async (repository: string): Promise<string> => ((await call(`/repos/${repository}`)) as { full_name: string }).full_name;

// --- Every open pull request ----------------------------------------------------------------------

export const PULLS = `query Pulls($owner: String!, $name: String!, $first: Int!, $after: String) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    pullRequests(states: OPEN, first: $first, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        id number title isDraft baseRefName headRefName headRefOid createdAt updatedAt additions deletions changedFiles
        isCrossRepository authorAssociation mergeable mergeStateStatus reviewDecision
        author { __typename login }
        labels(first: 20) { nodes { name } }
        files(first: 100) { nodes { path } }
        latestOpinionatedReviews(first: 20) { nodes { state author { login } } }
        reviewThreads(first: 100) { totalCount pageInfo { hasNextPage endCursor } nodes { isResolved } }
        commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) {
          checkRunCountsByState { state count }
          statusContextCountsByState { state count }
          nodes { __typename ... on CheckRun { name conclusion } ... on StatusContext { context state } }
        } } } } }
      }
    }
  }
}`;
/** GitHub works out whether a pull request can merge only once somebody asks, so the ones it didn't know are asked again. */
export const AGAIN = `query Again($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest { number headRefOid mergeable mergeStateStatus } } }`;
/** The comments on the code past the first hundred. */
export const THREADS = `query Threads($id: ID!, $after: String) { node(id: $id) { ... on PullRequest { reviewThreads(first: 100, after: $after) { totalCount pageInfo { hasNextPage endCursor } nodes { isResolved } } } } }`;

type Nodes<T> = { readonly nodes: readonly (T | null)[] | null } | null;
type Count = readonly { readonly state: string; readonly count: number }[] | null;
interface Threads {
  readonly totalCount: number;
  readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null };
  readonly nodes: readonly ({ readonly isResolved: boolean } | null)[] | null;
}
interface Node {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly isDraft: boolean;
  readonly baseRefName: string;
  readonly headRefName: string;
  readonly headRefOid: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly isCrossRepository: boolean;
  readonly authorAssociation: string;
  readonly mergeable: string;
  readonly mergeStateStatus: string;
  readonly reviewDecision: string | null;
  readonly author: { readonly __typename: string; readonly login: string } | null;
  readonly labels: Nodes<{ readonly name: string }>;
  readonly files: Nodes<{ readonly path: string }>;
  readonly latestOpinionatedReviews: Nodes<{ readonly state: string; readonly author: { readonly login: string } | null }>;
  readonly reviewThreads: Threads | null;
  readonly commits: Nodes<{ readonly commit: { readonly statusCheckRollup: { readonly state: string; readonly contexts: { readonly checkRunCountsByState: Count; readonly statusContextCountsByState: Count } & NonNullable<Nodes<{ readonly __typename: string; readonly name?: string; readonly conclusion?: string | null; readonly context?: string; readonly state?: string }>> } | null } }>;
}
interface Page {
  readonly viewer: { readonly login: string };
  readonly repository: { readonly defaultBranchRef: { readonly name: string } | null; readonly pullRequests: { readonly totalCount: number; readonly pageInfo: { readonly hasNextPage: boolean; readonly endCursor: string | null }; readonly nodes: readonly (Node | null)[] } } | null;
}
interface Asked<T> {
  readonly data: T;
  /** The parts of the answer GitHub refused, by their place in it. */
  readonly refused: readonly { readonly path: readonly (string | number)[]; readonly said: string }[];
}
async function ask<T>(query: string, variables: Record<string, unknown>): Promise<Asked<T>> {
  const { data, errors = [] } = (await call("/graphql", { query, variables })) as { data?: T | null; errors?: { message: string; type?: string; path?: (string | number)[] }[] };
  if (errors.some((one) => one.type === "RATE_LIMITED")) throw new Unread("GitHub has had too many requests from this sign-in. Try again in a few minutes.");
  if (data === undefined || data === null) throw new Unread(`GitHub didn’t answer the question. GitHub says: ${errors[0]?.message.slice(0, 200) ?? "nothing"}`);
  return { data, refused: errors.map((one) => ({ path: one.path ?? [], said: one.message.slice(0, 200) })) };
}

const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "CANCELLED"]);
const RUNNING = new Set(["QUEUED", "IN_PROGRESS", "PENDING", "EXPECTED", "WAITING", "REQUESTED"]);
const OURS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const list = <T>(nodes: Nodes<T>): T[] => (nodes?.nodes ?? []).filter((one): one is NonNullable<typeof one> => one !== null) as T[];
const fitsOf = (mergeable: string): Pull["fits"] => (mergeable === "MERGEABLE" ? "yes" : mergeable === "CONFLICTING" ? "no" : "unknown");

export function pullOf(node: Node, viewer: string, withheld: boolean): Pull {
  const login = node.author?.login ?? "ghost";
  const whose: Whose = node.author?.__typename === "Bot" ? "bot" : login === viewer || OURS.has(node.authorAssociation) ? "ours" : "outside";
  const labels = list(node.labels).map((label) => label.name);
  const paths = list(node.files).map((file) => file.path);
  const sorted = kindOf({ title: node.title, labels, branch: node.headRefName, paths, allPaths: paths.length === node.changedFiles });
  const rollup = list(node.commits)[0]?.commit.statusCheckRollup ?? null;
  const counts = [...(rollup?.contexts.checkRunCountsByState ?? []), ...(rollup?.contexts.statusContextCountsByState ?? [])];
  const of = (states: ReadonlySet<string>) => counts.reduce((sum, one) => sum + (states.has(one.state) ? one.count : 0), 0);
  const threads = list(node.reviewThreads);
  const reviews = list(node.latestOpinionatedReviews);
  const by = (state: string) => reviews.filter((review) => review.state === state).map((review) => review.author?.login ?? "ghost");
  // GitHub's own verdict on the checks counts, should its numbers say nothing.
  const failed = Math.max(of(FAILED), rollup !== null && FAILED.has(rollup.state) ? 1 : 0);
  return {
    n: node.number,
    title: node.title.slice(0, 300),
    author: login,
    whose,
    first: node.authorAssociation === "FIRST_TIMER" || node.authorAssociation === "FIRST_TIME_CONTRIBUTOR",
    fork: node.isCrossRepository,
    draft: node.isDraft,
    base: node.baseRefName,
    branch: node.headRefName,
    head: node.headRefOid,
    created: Date.parse(node.createdAt),
    updated: Date.parse(node.updatedAt),
    added: node.additions,
    removed: node.deletions,
    files: node.changedFiles,
    labels,
    fits: fitsOf(node.mergeable),
    verdict: node.mergeStateStatus,
    decision: node.reviewDecision === "APPROVED" ? "approved" : node.reviewDecision === "CHANGES_REQUESTED" ? "changes" : node.reviewDecision === "REVIEW_REQUIRED" ? "needed" : null,
    approvedBy: by("APPROVED"),
    changesBy: by("CHANGES_REQUESTED"),
    threads: threads.filter((thread) => !thread.isResolved).length,
    threadsMore: (node.reviewThreads?.totalCount ?? 0) > threads.length,
    failing: list(rollup?.contexts ?? null).filter((one) => FAILED.has(one.conclusion ?? one.state ?? "")).map((one) => one.name ?? one.context ?? "").slice(0, 5),
    failed,
    running: Math.max(of(RUNNING), rollup !== null && failed === 0 && RUNNING.has(rollup.state) ? 1 : 0),
    kind: sorted.kind,
    kindBy: sorted.by,
    touches: touchesOf(paths),
    withheld,
  };
}

/** `threads` with the pages after it. When one can't be read, the count stays short of the total, and that is told. */
async function allThreads(id: string, threads: Threads): Promise<Threads> {
  let all = threads;
  for (let page = 1; page < 10 && all.pageInfo.hasNextPage; page += 1) {
    const next = (await ask<{ node: { reviewThreads: Threads | null } | null }>(THREADS, { id, after: all.pageInfo.endCursor }).catch(() => undefined))?.data.node?.reviewThreads;
    if (next === undefined || next === null) break;
    all = { ...next, nodes: [...(all.nodes ?? []), ...(next.nodes ?? [])] };
  }
  return all;
}
export interface Listed {
  readonly main: string;
  readonly pulls: readonly Pull[];
  readonly total: number;
}
/** Every open pull request of `repository`, the most recently touched first. `wait`: how long GitHub gets to work out what it didn't know. */
export async function openPulls(repository: string, wait = 3_000): Promise<Listed> {
  const [owner, name] = repository.split("/");
  const found = new Map<number, { node: Node; withheld: boolean }>();
  let [first, after, main, viewer] = [25, null as string | null, "main", ""];
  let total: number;
  for (;;) {
    let page: Asked<Page>;
    try {
      page = await ask<Page>(PULLS, { owner, name, first, after });
    } catch (error) {
      if (!(error instanceof TooMuch)) throw error;
      if (first <= 5) throw new Unread(error.message);
      first = first === 25 ? 10 : 5;
      continue;
    }
    const { data, refused } = page;
    if (data.repository === null) throw new Unread(`GitHub doesn’t show ${repository} to the sign-in Workstation has. Check the name, and that the sign-in can read it.`);
    const { pullRequests, defaultBranchRef } = data.repository;
    [main, total, viewer] = [defaultBranchRef?.name ?? main, pullRequests.totalCount, data.viewer.login];
    pullRequests.nodes.forEach((node, at) => {
      // A refusal is told by its place: repository, pullRequests, nodes, and which one. One without a place is about them all.
      if (node !== null) found.set(node.number, { node, withheld: refused.some(({ path }) => path.length < 4 || path[3] === at) });
    });
    after = pullRequests.pageInfo.endCursor;
    if (!pullRequests.pageInfo.hasNextPage || after === null || found.size >= MOST.pulls) break;
  }
  const long = [...found.values()].filter(({ node }) => node.reviewThreads?.pageInfo.hasNextPage === true);
  await mapLimit(long, 4, async ({ node, withheld }) => void found.set(node.number, { node: { ...node, reviewThreads: await allThreads(node.id, node.reviewThreads!) }, withheld }));
  const unsure = [...found.values()].filter(({ node }) => node.mergeable === "UNKNOWN").map(({ node }) => node.id);
  if (unsure.length > 0) {
    await new Promise((done) => setTimeout(done, wait));
    for (let at = 0; at < unsure.length; at += 100) {
      // Only a second look: without it, the first one stands.
      const again = await ask<{ nodes: readonly (Pick<Node, "number" | "headRefOid" | "mergeable" | "mergeStateStatus"> | null)[] }>(AGAIN, { ids: unsure.slice(at, at + 100) }).catch(() => undefined);
      for (const one of again?.data.nodes ?? []) {
        const known = one === null ? undefined : found.get(one.number);
        if (one !== null && known?.node.headRefOid === one.headRefOid) found.set(one.number, { ...known, node: { ...known.node, mergeable: one.mergeable, mergeStateStatus: one.mergeStateStatus } });
      }
    }
  }
  return { main, total, pulls: [...found.values()].slice(0, MOST.pulls).map(({ node, withheld }) => pullOf(node, viewer, withheld)) };
}

// --- One pull request -----------------------------------------------------------------------------

export interface Opened {
  readonly title: string;
  readonly author: string;
  readonly body: string;
  readonly head: string;
  readonly files: readonly Changed[];
  /** GitHub lists no more than so many files. */
  readonly more: boolean;
}
interface One {
  readonly title: string;
  readonly body: string | null;
  readonly user: { readonly login: string } | null;
  readonly head: { readonly sha: string; readonly repo?: { readonly full_name: string } | null };
  readonly state?: string;
  readonly changed_files: number;
}
/** Pull request `n` with every file it changes, all of one version. */
export async function openPull(repository: string, n: number): Promise<Opened> {
  const at = `/repos/${repository}/pulls/${n}`;
  for (let tries = 0; ; tries += 1) {
    const one = (await rest(at)) as One;
    const files: Changed[] = [];
    for (let page = 1; files.length === (page - 1) * 100 && page <= 30; page += 1) files.push(...((await rest(`${at}/files?per_page=100&page=${page}`)) as Changed[]));
    const { head } = (await rest(at)) as One;
    if (head.sha === one.head.sha) return { title: one.title, author: one.user?.login ?? "ghost", body: one.body ?? "", head: head.sha, files, more: files.length < one.changed_files };
    if (tries === 2) throw new Unread("This pull request keeps changing while it is read. Try again in a moment.");
  }
}
/** The files' text as the pull request leaves them, by path. One that can't be read is missing. */
export async function textsOf(repository: string, files: readonly Changed[]): Promise<ReadonlyMap<string, string>> {
  const texts = await mapLimit([...files], 8, (file) =>
    rest(`/repos/${repository}/git/blobs/${file.sha}`).then(
      (blob) => Buffer.from((blob as { content: string }).content, "base64").toString("utf8"),
      () => undefined,
    ),
  );
  return new Map(files.flatMap((file, at) => (texts[at] === undefined ? [] : [[file.filename, texts[at]!] as const])));
}
const rest = (path: string) =>
  call(path).catch((error: unknown) => {
    throw error instanceof TooMuch ? new Unread(error.message) : error;
  });

// --- The user's comments --------------------------------------------------------------------------

/** Whose sign-in it is. A token that isn't a person's may not ask. */
export const signedInAs = (): Promise<string | null> => call("/user").then((user) => (user as { login: string }).login, () => null);
/** Post on pull request `n`, and give the address of what was posted. */
export const post = async (repository: string, n: number, { to, payload }: { readonly to: "comments" | "reviews"; readonly payload: unknown }): Promise<string> =>
  ((await call(`/repos/${repository}/pulls/${n}/${to}`, payload, "json", true)) as { html_url: string }).html_url;

// --- For a coder ----------------------------------------------------------------------------------

/** Why a coder here can't push to pull request `n`, or its newest version. Asked of GitHub at the press: the list may be old. */
export async function pushable(repository: string, n: number): Promise<{ head: string }> {
  const one = (await rest(`/repos/${repository}/pulls/${n}`)) as One;
  if (one.state !== "open") throw new Unread("This pull request isn’t open any more.");
  if (one.head.repo?.full_name.toLowerCase() !== repository.toLowerCase()) throw new Unread("It comes from a fork, where a coder here can’t push.");
  return { head: one.head.sha };
}
interface Check {
  readonly name: string;
  readonly conclusion: string | null;
  readonly details_url: string | null;
  readonly output?: { readonly title: string | null; readonly summary: string | null } | null;
}
/** Checks that say the change is wrong. One that was cancelled says nothing about it. */
const BROKEN = new Set(["failure", "timed_out", "startup_failure"]);
/** The checks that fail on version `head`, up to five, each with what it says of why. */
export async function failuresOf(repository: string, head: string): Promise<Failure[]> {
  const at = `/repos/${repository}/commits/${head}`;
  const [{ check_runs: runs }, { statuses }] = (await Promise.all([rest(`${at}/check-runs?filter=latest&per_page=100`), rest(`${at}/status?per_page=100`)])) as [{ check_runs: readonly Check[] }, { statuses: readonly { context: string; state: string; description: string | null }[] }];
  const broken = runs.filter((run) => BROKEN.has(run.conclusion ?? "")).slice(0, 5);
  const most = Math.floor(12_000 / Math.max(1, broken.length));
  const told = await mapLimit(broken, 3, async ({ name, details_url: link, output }): Promise<Failure> => {
    const own = [output?.title, output?.summary].filter(Boolean).join("\n").slice(0, 2_000);
    const job = /\/actions\/runs\/\d+\/job\/(\d+)/.exec(link ?? "")?.[1];
    // A log can be gone, or kept from this sign-in. The coder can still run the check.
    const log = job === undefined ? "" : await call(`/repos/${repository}/actions/jobs/${job}/logs`, undefined, "text").then((text) => endOf(text as string, most), () => "");
    return { name: name.slice(0, 200), said: [own, log].filter(Boolean).join("\n") };
  });
  return [...told, ...statuses.filter((one) => one.state === "failure" || one.state === "error").slice(0, 5).map((one) => ({ name: one.context.slice(0, 200), said: (one.description ?? "").slice(0, 500) }))].slice(0, 5);
}
