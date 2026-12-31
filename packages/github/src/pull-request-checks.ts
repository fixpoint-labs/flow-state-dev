// Internal, and called by nothing in the package until FIX-3483.
/**
 * A pull request's state and checks, read from GitHub as the running user.
 *
 * {@link readPullRequest} answers whether it is open, whether its current head is reviewed, and,
 * when asked, its head's checks as a whole: what the base branch requires by classic protection and
 * by rulesets, each by every page of the head's check runs and commit statuses. It never guesses:
 * where what a merge requires can't be read, the checks are `unknown`, and a head no check has
 * reported on is `running`, since its CI may not have started.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { lastPageOf, MAX_PAGES, type GitHubCall } from "./poll";

/** Which pull request to read. */
export interface PullRequestAt {
  readonly owner: string;
  readonly name: string;
  readonly number: number;
}

/** A pull request, as GitHub says it is now. */
export interface PullRequestRead {
  readonly head: string;
  readonly state: "open" | "closed" | "merged";
  /** Whether GitHub holds a submitted review on the current head. */
  readonly reviewedHead: boolean;
  /** The head's checks that count ({@link checksOf}), as a whole: `green` when every one passed, `running` while any runs or none has reported, `red` when one failed, `unknown` when what the base branch requires, or the head's checks, can't be read. Read only `withChecks`. */
  readonly checks?: "green" | "running" | "red" | "unknown";
}

const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((v) => typeof v === "object" && v !== null) : []);

/** The conclusions a passing check ends with. */
const PASSED = new Set(["success", "neutral", "skipped"]);

/** Read the pull request `at` from GitHub, as the running user, its checks only `withChecks`. @throws when GitHub can't be read. */
export async function readPullRequest(call: GitHubCall, ctx: BlockContext, at: PullRequestAt, withChecks: boolean): Promise<PullRequestRead> {
  const repo = `/repos/${at.owner}/${at.name}`;
  const get = async (path: string): Promise<unknown> => {
    const res = await call(ctx, path);
    if (res === undefined) throw new Error("no GitHub token for this user");
    if (!res.ok) throw new Error(`GitHub ${path} answered ${res.status}`);
    return res.json();
  };
  const pr = (await get(`${repo}/pulls/${at.number}`)) as { head?: { sha?: unknown }; base?: { ref?: unknown }; state?: unknown; merged?: unknown; merged_at?: unknown };
  const head = typeof pr.head?.sha === "string" ? pr.head.sha : "";
  const state = pr.merged === true || typeof pr.merged_at === "string" ? "merged" : pr.state === "closed" ? "closed" : "open";
  let reviewedHead = false;
  for (let page = 1; page <= MAX_PAGES && !reviewedHead; page += 1) {
    const got = list(await get(`${repo}/pulls/${at.number}/reviews?per_page=100&page=${page}`));
    reviewedHead = got.some((review) => review.commit_id === head && review.state !== "PENDING");
    if (got.length < 100) break;
  }
  if (!withChecks) return { head, state, reviewedHead };
  return { head, state, reviewedHead, checks: state === "open" && head !== "" ? await checksOf(call, ctx, repo, head, typeof pr.base?.ref === "string" ? pr.base.ref : undefined) : "running" };
}

/** Every page of the list at `path` (the body itself, or its items under `key`), or `undefined` past {@link MAX_PAGES} or when GitHub won't answer. */
async function everyPage(call: GitHubCall, ctx: BlockContext, path: string, key?: string): Promise<Array<Record<string, unknown>> | undefined> {
  const items: Array<Record<string, unknown>> = [];
  let last = 1;
  for (let page = 1; page <= last; page += 1) {
    if (page > MAX_PAGES) return undefined;
    const res = await call(ctx, page === 1 ? path : `${path}&page=${page}`);
    if (res === undefined || !res.ok) return undefined;
    const body: unknown = await res.json();
    items.push(...list(key === undefined ? body : (body as Record<string, unknown>)[key]));
    last = Math.max(last, lastPageOf(res.headers.get("link")) ?? last);
  }
  return items;
}

/** The rules that hold a merge on checks they don't name: whether those passed can't be told from the head. */
const UNNAMED_CHECK_RULES = new Set<unknown>(["workflows", "code_scanning", "code_quality", "code_coverage"]);

/** A check by name, and the id of the one app that may report it when the base branch binds it to one. */
type RequiredCheck = { name: string; app?: number };

/** A required check as either source gives it: GitHub says any app with no id, or with -1. */
const requiredCheck = (name: unknown, app: unknown): RequiredCheck => ({ name: String(name), ...(typeof app === "number" && app !== -1 ? { app } : {}) });

/**
 * The checks a merge to `base` requires, by classic protection and by every active ruleset; empty
 * when it requires none, `undefined` when either can't be read or a rule names no check. Both are
 * reads a token that is no admin's may make: the branch carries its own protection's checks.
 */
async function requiredChecks(call: GitHubCall, ctx: BlockContext, repo: string, base: string): Promise<RequiredCheck[] | undefined> {
  const branch = await call(ctx, `${repo}/branches/${encodeURIComponent(base)}`);
  if (branch?.ok !== true) return undefined;
  // `checks` and not `contexts`, the older list of the same checks: only `checks` says which app.
  const classic = ((await branch.json()) as { protection?: { required_status_checks?: { checks?: unknown } } }).protection?.required_status_checks?.checks;
  if (!Array.isArray(classic)) return undefined;
  const rules = await everyPage(call, ctx, `${repo}/rules/branches/${encodeURIComponent(base)}?per_page=100`);
  if (rules === undefined || rules.some((rule) => UNNAMED_CHECK_RULES.has(rule.type))) return undefined;
  const ruled = rules
    .filter((rule) => rule.type === "required_status_checks")
    .flatMap((rule) => list((rule.parameters as { required_status_checks?: unknown } | undefined)?.required_status_checks));
  return [...list(classic).map((check) => requiredCheck(check.context, check.app_id)), ...ruled.map((check) => requiredCheck(check.context, check.integration_id))];
}

/**
 * The head's checks as a whole: the ones {@link requiredChecks} names, or every one on the head
 * when it names none, each by every app's latest check run of its name and its commit status (a
 * check is either, and both must pass when GitHub reports both). A check bound to one app is read
 * from that app's runs, and a passing status is no proof of it: a status doesn't say whose it is.
 * `running` when no check has reported, `unknown` when a list can't be read whole or only a status
 * reports a bound check: never green on a guess.
 */
async function checksOf(call: GitHubCall, ctx: BlockContext, repo: string, head: string, base: string | undefined): Promise<PullRequestRead["checks"]> {
  const required = base === undefined ? undefined : await requiredChecks(call, ctx, repo, base);
  if (required === undefined) return "unknown";
  // Every page: a re-run past the first hundred is the latest.
  const runs = await everyPage(call, ctx, `${repo}/commits/${head}/check-runs?per_page=100`, "check_runs");
  // The combined status holds each context's latest status.
  const statuses = await everyPage(call, ctx, `${repo}/commits/${head}/status?per_page=100`, "statuses");
  if (runs === undefined || statuses === undefined) return "unknown";
  // Each app's check by its latest run: a re-run replaces the one before it, and never another app's.
  const latest = new Map<string, { name: string; app: unknown; run: Record<string, unknown> }>();
  for (const run of runs) {
    const name = typeof run.name === "string" ? run.name : "";
    const app = (run.app as { id?: unknown } | null | undefined)?.id;
    const key = JSON.stringify([name, app]);
    const was = latest.get(key);
    if (was === undefined || Number(run.id ?? 0) > Number(was.run.id ?? 0)) latest.set(key, { name, app, run });
  }
  const status = new Map(statuses.map((s) => [String(s.context), String(s.state)]));
  const reported = [...new Set([...[...latest.values()].map(({ name }) => name), ...status.keys()])];
  const checks: RequiredCheck[] = required.length > 0 ? required : reported.map((name) => ({ name }));
  let running = checks.length === 0;
  let unproven = false;
  for (const { name, app } of checks) {
    const its = [...latest.values()].filter((entry) => entry.name === name && (app === undefined || entry.app === app));
    const state = status.get(name);
    if (its.length === 0 && state === undefined) running = true;
    if (its.length === 0 && state !== undefined && app !== undefined) unproven = true;
    for (const { run } of its) {
      if (run.status !== "completed") running = true;
      else if (!PASSED.has(String(run.conclusion))) return "red";
    }
    if (state === "pending") running = true;
    else if (state !== undefined && state !== "success") return "red";
  }
  return running ? "running" : unproven ? "unknown" : "green";
}
