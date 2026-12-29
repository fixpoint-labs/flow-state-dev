// FIX-3315; FIX-3353.
/** acme/api on a scripted GitHub: what the Pull Request workstream's judges read, and what its review reads and posts. */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { pullRequestDiffSchema, pullRequestReviewSchema, type PullRequestDiff, type PullRequestReview } from "../src/service-flows";
import { event } from "./subscriptions-harness";

export const sha = (n: number) => n.toString(16).padStart(7, "0").padEnd(40, "0");
const REQUIRED = ["ci / test", "ci / lint"];

/** GitHub Actions' app id: the app a scripted check run is from unless it says another. */
const ACTIONS = 15368;
/** Classic protection's checks by name alone, as GitHub returns ones any app may report. */
const anyApp = (names: readonly string[]) => names.map((context) => ({ context, app_id: null }));

/** A review as this GitHub holds it. */
export interface PostedReview {
  id: number;
  commit_id: string;
  state: string;
  body: string;
  user: { login: string };
}

/** A changed file as GitHub lists one: `patch` is absent for a binary, or a file it finds too large. */
interface ChangedFile {
  filename: string;
  status: string;
  changes: number;
  patch?: string;
  previous_filename?: string;
}

/** acme/api as the workstream's judges read it, one pull request at a time, each review posted as the asking user's `<user>-gh`. */
export function scriptedGitHub() {
  const prs = new Map<number, { head: string; state: "open" | "closed" | "merged"; reviews: PostedReview[]; files: ChangedFile[]; title: string; body: string; runs: Array<{ id: number; name: string; head: string; status: string; conclusion: string | null; app: { id: number } }>; statuses: Array<{ context: string; head: string; state: string }> }>();
  let runId = 0;
  /** What the base branch requires: by classic protection, by its rulesets' active rules, and what this token can't read. */
  let classic: Array<{ context: string; app_id: number | null }> = anyApp(REQUIRED);
  let rules: Array<Record<string, unknown>> = [];
  const unreadable = new Set<"branch" | "rules">();
  const pr = (n: number) => {
    if (!prs.has(n)) prs.set(n, { head: sha(n * 100 + 1), state: "open", reviews: [], files: [{ filename: "src/a.ts", status: "modified", changes: 1, patch: "@@ -1 +1 @@\n-a\n+b" }], title: `Change ${n}`, body: "", runs: [], statuses: [] });
    return prs.get(n)!;
  };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  /** Reads and posts that fail instead of being answered: a status, or `"dropped"` for a connection that drops. */
  const failing: { reads?: number | "dropped"; posts?: number | "dropped"; postLands?: boolean } = {};
  /** What GitHub does to a review's text as it stores it: nothing, unless a test says so. */
  const stored: { as: (body: string) => string } = { as: (body) => body };
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  /** One account every user's reviews are posted as, as an install's agents' account is. Unset: each user's own. */
  const accounts: { shared?: string } = {};
  const loginOf = (ctx: BlockContext) => accounts.shared ?? `${(ctx.session.identity as { userId: string }).userId}-gh`;
  /** Runs as each POST leaves, before GitHub has it: a test holds one here, or drops it by throwing. */
  const leaving: { post?: () => Promise<void> } = {};
  const post = async (ctx: BlockContext, path: string, body: unknown) => {
    await leaving.post?.();
    const sent = body as { commit_id: string; event: string; body: string };
    posts.push({ path, body: sent as never });
    const number = Number(/^\/repos\/acme\/api\/pulls\/(\d+)\/reviews$/.exec(path)?.[1]);
    const review: PostedReview = { id: 9_000 + posts.length, commit_id: sent.commit_id, state: "COMMENTED", body: stored.as(sent.body), user: { login: loginOf(ctx) } };
    if (failing.posts === undefined || failing.postLands === true) pr(number).reviews.push(review);
    if (failing.posts === "dropped") throw new Error("socket hang up");
    if (failing.posts !== undefined) return json({ message: "no" }, failing.posts);
    return json(review);
  };
  const call = async (_ctx: BlockContext, path: string) => {
    if (failing.reads === "dropped") throw new Error("read ECONNRESET");
    if (failing.reads !== undefined) return json({ message: "no" }, failing.reads);
    const at = /^\/repos\/acme\/api\/(.+?)(\?.*)?$/.exec(path)?.[1] ?? "";
    let m: RegExpExecArray | null;
    if ((m = /^pulls\/(\d+)$/.exec(at))) {
      const p = pr(Number(m[1]));
      return json({ number: Number(m[1]), head: { sha: p.head }, base: { ref: "main" }, state: p.state === "open" ? "open" : "closed", merged: p.state === "merged", title: p.title, body: p.body, changed_files: p.files.length });
    }
    if ((m = /^pulls\/(\d+)\/files$/.exec(at))) {
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
      return json(pr(Number(m[1])).files.slice((page - 1) * 100, page * 100));
    }
    if ((m = /^pulls\/(\d+)\/reviews$/.exec(at))) return json(pr(Number(m[1])).reviews);
    // The branch itself says what classic protection requires, to a token that is no admin's.
    if (at === "branches/main") {
      if (unreadable.has("branch")) return json({ message: "Not Found" }, 404);
      return json({ name: "main", protected: classic.length + rules.length > 0, protection: { enabled: classic.length > 0, required_status_checks: { enforcement_level: classic.length > 0 ? "non_admins" : "off", contexts: classic.map((check) => check.context), checks: classic } } });
    }
    // Only an admin's token reads the protection's own route.
    if (at.startsWith("branches/main/protection")) return json({ message: "Resource not accessible by integration" }, 403);
    // The active rules, a page at a time: a bare list, whatever ruleset each is from.
    if (at === "rules/branches/main") {
      if (unreadable.has("rules")) return json({ message: "Resource not accessible by integration" }, 403);
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
      const last = Math.max(1, rules.length);
      const link = `<https://api.github.com/repos/acme/api/rules/branches/main?per_page=100&page=${last}>; rel="last"`;
      // One rule a page, so a rule past the first page is one a reader can miss.
      return new Response(JSON.stringify(rules.slice(page - 1, page)), { status: 200, headers: { "content-type": "application/json", ...(last > 1 ? { link } : {}) } });
    }
    if ((m = /^commits\/([0-9a-f]{40})\/check-runs$/.exec(at))) {
      // A hundred a page, oldest first, the last page named in `link` as GitHub names it.
      const runs = [...prs.values()].flatMap((p) => p.runs).filter((r) => r.head === m![1]);
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
      const last = Math.max(1, Math.ceil(runs.length / 100));
      const link = `<https://api.github.com/repos/acme/api/commits/${m[1]}/check-runs?per_page=100&page=${last}>; rel="last"`;
      return new Response(JSON.stringify({ total_count: runs.length, check_runs: runs.slice((page - 1) * 100, page * 100) }), { status: 200, headers: { "content-type": "application/json", ...(last > 1 ? { link } : {}) } });
    }
    if ((m = /^commits\/([0-9a-f]{40})\/status$/.exec(at))) {
      // The combined status: each context's latest commit status on the head.
      const latest = new Map([...prs.values()].flatMap((p) => p.statuses).filter((s) => s.head === m![1]).map((s) => [s.context, s]));
      return json({ total_count: latest.size, statuses: [...latest.values()] });
    }
    return json({ message: "Not Found" }, 404);
  };
  return {
    call,
    post,
    self: (ctx: BlockContext) => loginOf(ctx),
    /** Every POST made, whatever came of it. */
    posts,
    accounts,
    leaving,
    failing,
    stored,
    pr,
    /** What `main` requires from here on: by classic protection (a bare name: from any app), and by rulesets. */
    requires: (by: { classic?: Array<string | { context: string; app_id: number | null }>; rules?: Array<Record<string, unknown>> }) => void ([classic, rules] = [(by.classic ?? []).flatMap((check) => (typeof check === "string" ? anyApp([check]) : [check])), by.rules ?? []]),
    unreadable: (what: "branch" | "rules") => void unreadable.add(what),
    push: (n: number, head: string) => void (pr(n).head = head),
    check: (n: number, name: string, status: "in_progress" | "completed", conclusion: string | null = null, app = ACTIONS) => void pr(n).runs.push({ id: ++runId, name, head: pr(n).head, status, conclusion, app: { id: app } }),
    /** A legacy commit status on the head, as an external CI posts one. */
    status: (n: number, context: string, state: "pending" | "success" | "failure") => void pr(n).statuses.push({ context, head: pr(n).head, state }),
    /** The reviews on each head, oldest first. */
    reviewsPerHead: (n: number) => Object.fromEntries([...new Set(pr(n).reviews.map((r) => r.commit_id))].map((head) => [head, pr(n).reviews.filter((r) => r.commit_id === head).length])),
  };
}

/** A reviewer that answers with `say`, and what each review handed it. */
export function scriptedReviewer(say: (diff: PullRequestDiff) => PullRequestReview | Promise<PullRequestReview> = () => ({ summary: "Fine.", findings: [] })) {
  const read: PullRequestDiff[] = [];
  const review = handler({
    name: "scripted-reviewer",
    inputSchema: pullRequestDiffSchema,
    outputSchema: pullRequestReviewSchema,
    execute: async (diff) => {
      read.push(diff);
      return say(diff);
    },
  });
  return { review, read };
}

export const PR = (n: number) => `github:acme/api#${n}`;

/** The event GitHub sends for `review` on pull request `n`, by the account that posted it. */
export const reviewEvent = (n: number, review: PostedReview, fields: Parameters<typeof event>[0] = {}) =>
  event({ threads: ["github:acme/api", PR(n)], object: { id: `review:${review.id}`, version: 1 }, sender: { id: review.user.login, name: review.user.login, role: "member" }, title: `Review on #${n}`, text: review.body, ...fields });
