/** What a report needs from GitHub, read with the sign-in Workstation already has. It only ever reads. */
import { execFile } from "node:child_process";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import { mapLimit } from "@flow-state-dev/core/helpers";
import { readOperatorGitHubToken } from "@flow-state-dev/github";
import { areaOf, DAY, endOf, firstWords, isRead, kindOf, type Merged, MOST, plainBody, type Pull, type Report, repositoryIn, startOf } from "../ui/rules";

/** GitHub can't be read, in words for the user. */
export class Unread extends Error {}
/** GitHub has nothing at that address, or doesn't show it. */
class NotThere extends Unread {}

const SIGN_IN = "Sign in with `gh auth login` in a terminal, or set GITHUB_TOKEN in Settings, then restart Workstation.";
/** How many pull requests may have carried one on. It ends a loop of branches merged into each other. */
const LONGEST_STACK = 10;
const API = "https://api.github.com";
let token: string | undefined;

async function get<T>(path: string): Promise<T> {
  // Kept while it works: asking `gh` starts a program.
  token ??= readOperatorGitHubToken().token;
  if (token === undefined) throw new Unread(`Workstation has no GitHub sign-in. ${SIGN_IN}`);
  let answer: Response;
  try {
    answer = await fetch(`${API}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Unread("GitHub didn’t answer. Check the connection and try again.");
  }
  if (answer.ok) return (await answer.json()) as T;
  if (answer.status === 401) {
    token = undefined;
    throw new Unread(`GitHub refused the sign-in Workstation has. ${SIGN_IN}`);
  }
  if (answer.status === 429 || (answer.status === 403 && (answer.headers.get("x-ratelimit-remaining") === "0" || answer.headers.has("retry-after")))) throw new Unread("GitHub has had too many requests from this sign-in. Try again in a few minutes.");
  if (answer.status === 404 || answer.status === 403 || answer.status === 422) throw new (answer.status === 403 ? Unread : NotThere)("GitHub doesn’t show that repository to the sign-in Workstation has. Check the name, and that the sign-in can read it.");
  throw new Unread(`GitHub answered with an error (${answer.status}). Try again in a moment.`);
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

/** Its name as GitHub writes it, and its default branch. */
export async function repositoryNamed(repository: string): Promise<{ name: string; branch: string }> {
  const found = await get<{ full_name: string; default_branch: string }>(`/repos/${repository}`);
  return { name: found.full_name, branch: found.default_branch };
}

interface Found {
  readonly total_count: number;
  readonly incomplete_results: boolean;
  readonly items: readonly { readonly number: number; readonly title: string; readonly body: string | null; readonly updated_at: string; readonly closed_at: string | null }[];
}
const search = (query: string, more: string) => get<Found>(`/search/issues?q=${encodeURIComponent(query)}&${more}`);
const pullOf = (item: Found["items"][number]): Pull => ({ n: item.number, title: firstWords(item.title.trim(), 300) });

/**
 * Whether pull request `n`, merged into another branch, is in the default branch by now. A stack of pull requests
 * gets there so, and leaving those out would hide most of what a stack changed.
 */
async function hasReached(repository: string, branch: string, n: number, carriedBy = 0): Promise<boolean> {
  const { base, merge_commit_sha: commit } = await get<{ base: { ref: string }; merge_commit_sha: string | null }>(`/repos/${repository}/pulls/${n}`);
  if (commit === null) return false;
  const isIn = (ref: string) =>
    get<{ status: string }>(`/repos/${repository}/compare/${encodeURIComponent(ref)}...${commit}?per_page=1`).then(
      ({ status }) => ["behind", "identical"].includes(status),
      (error: unknown) => {
        // GitHub drops commits no branch holds any more. Any other failure says nothing about this one.
        if (error instanceof NotThere) return false;
        throw error;
      },
    );
  if (await isIn(branch)) return true;
  if (base.ref === branch || carriedBy === LONGEST_STACK) return false;
  // Squashed on its way, its commit isn't there. Then a merged pull request from the branch it went into carried it,
  // if that one had the commit: a branch's name alone can be used again for something else.
  const carriers = await get<readonly { number: number; merged_at: string | null; head: { sha: string } }[]>(`/repos/${repository}/pulls?state=closed&head=${encodeURIComponent(`${repository.split("/")[0]}:${base.ref}`)}`);
  for (const one of carriers) if (one.merged_at !== null && (await isIn(one.head.sha)) && (await hasReached(repository, branch, one.number, carriedBy + 1))) return true;
  return false;
}

/** Where most of pull request `n` is, by its first hundred files. A figure needs it and the report doesn't, so a failed read leaves it out. */
const areaRead = (repository: string, n: number): Promise<string | null> =>
  get<readonly { filename: string; changes: number }[]>(`/repos/${repository}/pulls/${n}/files?per_page=100`).then(areaOf, () => null);

/** A week's report without its lines, and what a model may read to write them. */
export interface Gathered {
  readonly report: Report;
  readonly given: readonly { readonly n: number; readonly title: string; readonly body: string }[];
}
export async function gather(repository: string, week: string, now: number): Promise<Gathered> {
  const { name, branch } = await repositoryNamed(repository);
  const iso = (at: number) => new Date(at).toISOString().replace(/\.\d+/, "");
  const base = `base:"${branch.replace(/"/g, "")}"`;
  const merged = `repo:${name} is:pr is:merged merged:${iso(startOf(week))}..${iso(endOf(week) - 1_000)}`;
  const pages: Found[] = [];
  do pages.push(await search(`${merged} ${base}`, `per_page=100&page=${pages.length + 1}`));
  while (pages.at(-1)!.items.length === 100 && pages.length * 100 < MOST.listed);
  const aside = await search(`${merged} -${base}`, "per_page=100");
  const reached = await mapLimit([...aside.items], 8, (item) => hasReached(name, branch, item.number));
  const carried = aside.items.filter((_, at) => reached[at]);
  // What is open now says nothing about a week long past.
  const recent = now - endOf(week) < 7 * DAY;
  const openNow = `repo:${name} is:pr is:open`;
  const [all, drafts, still] = recent
    ? await Promise.all([search(openNow, "per_page=1"), search(`${openNow} draft:true`, "per_page=1"), search(`${openNow} draft:false updated:<${iso(now - 7 * DAY)}`, `sort=updated&order=asc&per_page=${MOST.still}`)])
    : [];

  // A page can repeat one that moved while the pages were read.
  const items = [...new Map([...pages.flatMap((page) => page.items), ...carried].map((item) => [item.number, item])).values()].sort((a, b) => Date.parse(b.closed_at ?? "") - Date.parse(a.closed_at ?? ""));
  const areas = await mapLimit(items, 8, (item) => areaRead(name, item.number));
  const read = items.filter((item) => isRead(kindOf(item.title)));
  const each = Math.min(MOST.each, Math.floor(MOST.read / Math.max(1, read.length)));
  return {
    report: {
      repository: name,
      week,
      branch,
      at: now,
      merged: items.map((item, at): Merged => ({ ...pullOf(item), kind: kindOf(item.title), at: item.closed_at === null ? null : Date.parse(item.closed_at), area: areas[at]! })),
      total: pages[0]!.total_count + carried.length,
      aside: aside.items.filter((_, at) => !reached[at]).map(pullOf),
      asideTotal: aside.total_count - carried.length,
      lines: [],
      open: all === undefined ? null : { total: all.total_count, drafts: drafts!.total_count, still: still!.items.map((item) => ({ ...pullOf(item), since: Date.parse(item.updated_at) })), stillTotal: still!.total_count },
      wording: "none",
      partial: [...pages, aside, all, drafts, still].some((page) => page?.incomplete_results === true),
      artifact: null,
      behind: false,
    },
    given: read.map((item) => ({ n: item.number, title: item.title, body: firstWords(plainBody(item.body ?? ""), each) })),
  };
}
