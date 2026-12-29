// FIX-3353 D1, D2.
/**
 * One review of a pull request's head: what a reviewer is given and returns, and the act that asks every one.
 *
 * **A reviewer only judges.** {@link PullRequestReviewer} is one block: a diff in, a summary and
 * findings out. It is handed no way to reach GitHub, since a diff is text others wrote and can mislead
 * it: the worst it can cause is a wrong review.
 *
 * **The act does the rest** ({@link pullRequestReviewAct}): it reads the head and its diff, cut by whole
 * files; asks every reviewer, side by side; writes one body with every finding's priority, file, line and reviewer, most urgent first;
 * reads the head again, and posts nothing when it moved or the pull request closed; puts the body on
 * record (`app-reviews.ts`); and posts it, always as a `COMMENT`, since a model's approval could satisfy a
 * merge rule. A failure is its line, with the reason, for the workstream to ask the user about: it never
 * throws. One reviewer failing is such a failure, whatever the others found: a head counts as reviewed only
 * by all of them.
 *
 * What a reviewer wrote is untrusted. It goes on one line per finding, so it starts no line of its
 * own, with its mentions and HTML defused. The body stays under what an event carries
 * ({@link MAX_SUBSCRIPTION_EVENT_TEXT}), so the text on record is the text the task reads.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import { errorText, sleep } from "@flow-state-dev/core/helpers";
import { MAX_SUBSCRIPTION_EVENT_TEXT, type BlockContext, type BlockDefinition } from "@flow-state-dev/core/types";
import { MAX_DIFF_FILES, MAX_PATCH_CHARS } from "@flow-state-dev/workspace";
import { milestoneInputSchema, type ActBlock, type MilestoneInput } from "@flow-state-dev/workstreams";
import { z } from "zod";
import { appReviewResources, appReviewsOf, claimAppReview, matchAppReview } from "../../subscriptions/app-reviews";
import type { SubscriptionProvider } from "../../subscriptions/subscribe";
import { githubLoginId, githubThreadKey } from "./normalize";
import { MAX_PAGES, type GitHubCall } from "./poll";
import type { GitHubPost } from "./provider";
import { patientCall, patiently } from "./request";

/** What a reviewer is given: one pull request's change, as GitHub has it. Every word of it was written by others. */
export const pullRequestDiffSchema = z.object({
  title: z.string(),
  description: z.string(),
  /** The changed files that fit, each with its whole diff. */
  files: z.array(
    z.object({
      path: z.string(),
      /** What happened to it, as GitHub says it: `added`, `modified`, `removed`, `renamed`. */
      status: z.string(),
      /** Its path before a rename, or null. */
      previousPath: z.string().nullable(),
      /** Its unified diff. Empty for a file that was only renamed. */
      patch: z.string()
    })
  ),
  /** The changed files left out, by path: too large to fit, or with no diff to read, as a binary has none. */
  omitted: z.array(z.string())
});
export type PullRequestDiff = z.infer<typeof pullRequestDiffSchema>;

/**
 * How urgent a finding is, most urgent first. `P0`: the change must not merge, since it loses data, opens a
 * security hole or breaks what already works. `P1`: a real bug to fix before it merges. `P2`: worth fixing,
 * and could wait. `P3`: minor.
 */
const reviewPrioritySchema = z.enum(["P0", "P1", "P2", "P3"]);
type ReviewPriority = z.infer<typeof reviewPrioritySchema>;

/** What a reviewer returns: a summary, and each problem it found, by priority, file and line. None when it found nothing to fix. */
export const pullRequestReviewSchema = z.object({
  summary: z.string(),
  findings: z.array(
    z.object({
      priority: reviewPrioritySchema,
      path: z.string(),
      /** The line in the file as the pull request leaves it. */
      line: z.number().int(),
      text: z.string()
    })
  )
});
export type PullRequestReview = z.infer<typeof pullRequestReviewSchema>;

/** A reviewer: any block that reads a pull request's diff and returns its review. */
export type PullRequestReviewer = BlockDefinition<typeof pullRequestDiffSchema, typeof pullRequestReviewSchema>;

/** A reviewer, and what the review calls it. */
export interface NamedPullRequestReviewer {
  readonly name: string;
  readonly judge: PullRequestReviewer;
}

/** What one reviewer said of a head. */
const saidSchema = z.object({ reviewer: z.string(), review: pullRequestReviewSchema });

/** GitHub, as a review needs it: reads, one post, and whose account posts. `operatorGitHub`'s, or `githubSubscriptionProvider`'s. */
export interface PullRequestReviewGitHub {
  readonly call: GitHubCall;
  readonly post: GitHubPost;
  readonly self?: SubscriptionProvider["self"];
}

/** A pull request, as its paths name it. */
export interface PullRequestAt {
  readonly owner: string;
  readonly name: string;
  readonly number: number;
}

const pathOf = (pr: PullRequestAt) => `/repos/${pr.owner}/${pr.name}/pulls/${pr.number}`;
const threadOf = (pr: PullRequestAt) => githubThreadKey(`${pr.owner}/${pr.name}`, pr.number);
const shortSha = (head: string) => head.slice(0, 7);
const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((v) => typeof v === "object" && v !== null) : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** One GitHub read's JSON. @throws when it can't be read. */
async function readJson(call: GitHubCall, ctx: BlockContext, path: string): Promise<unknown> {
  const res = await call(ctx, path);
  if (res === undefined) throw new Error("no GitHub token for this user");
  if (!res.ok) throw new Error(`GitHub ${path.split("?")[0]} answered ${res.status}`);
  return res.json();
}

/** Read a pull request: its head, its base branch, how it stands, and what it says it is. @throws when GitHub can't be read. */
export async function readPullRequest(call: GitHubCall, ctx: BlockContext, at: PullRequestAt) {
  const pr = (await readJson(call, ctx, pathOf(at))) as Record<string, unknown> & { head?: { sha?: unknown }; base?: { ref?: unknown } };
  const state: "merged" | "closed" | "open" = pr.merged === true || typeof pr.merged_at === "string" ? "merged" : pr.state === "closed" ? "closed" : "open";
  return { head: str(pr.head?.sha), base: typeof pr.base?.ref === "string" ? pr.base.ref : undefined, state, title: str(pr.title), description: str(pr.body), changedFiles: typeof pr.changed_files === "number" ? pr.changed_files : 0 };
}

/**
 * Whether the app has reviewed `head` for the running user: on record, and on GitHub. A post whose
 * answer was lost is on record unmatched, and is looked for among the head's reviews.
 */
export async function appReviewed(call: GitHubCall, ctx: BlockContext, pr: PullRequestAt, head: string): Promise<boolean> {
  const { userId } = ctx.session.identity;
  const its = (await appReviewsOf(ctx, threadOf(pr))).filter((r) => r.userId === userId && r.head === head);
  if (its.length === 0 || its.some((r) => r.object !== null)) return its.length > 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const got = list(await readJson(call, ctx, `${pathOf(pr)}/reviews?per_page=100&page=${page}`));
    for (const review of got) {
      if (review.commit_id !== head || review.state === "PENDING") continue;
      if (await matches(ctx, pr, head, review)) return true;
    }
    if (got.length < 100) break;
  }
  return false;
}

/** Whether `review`, as GitHub gives it, is the running user's review of `head` on record. */
async function matches(ctx: BlockContext, pr: PullRequestAt, head: string, review: Record<string, unknown>): Promise<boolean> {
  const account = githubLoginId(str((review.user as { login?: unknown } | null | undefined)?.login));
  const found = await matchAppReview(ctx, threadOf(pr), { object: `review:${String(review.id)}`, account, text: str(review.body) });
  return found.some((r) => r.userId === ctx.session.identity.userId && r.head === head);
}

/** The most of a pull request's description a reviewer is given. */
const MAX_DESCRIPTION_CHARS = 8_000;

/** The pull request's change, cut by whole files to the workspace's diff budgets, and how many changed files weren't even listed. */
async function readDiff(call: GitHubCall, ctx: BlockContext, at: PullRequestAt): Promise<{ diff: PullRequestDiff; unlisted: number }> {
  const pr = await readPullRequest(call, ctx, at);
  const files: PullRequestDiff["files"] = [];
  const omitted: string[] = [];
  let chars = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const got = list(await readJson(call, ctx, `${pathOf(at)}/files?per_page=100&page=${page}`));
    for (const file of got) {
      const path = str(file.filename);
      // No diff: a rename alone has none to read, and a binary, or a file GitHub finds too large, has one we can't.
      const patch = typeof file.patch === "string" ? file.patch : file.status === "renamed" && file.changes === 0 ? "" : undefined;
      if (patch === undefined || files.length >= MAX_DIFF_FILES || chars + patch.length > MAX_PATCH_CHARS) {
        omitted.push(path);
        continue;
      }
      chars += patch.length;
      files.push({ path, status: str(file.status), previousPath: typeof file.previous_filename === "string" ? file.previous_filename : null, patch });
    }
    if (got.length < 100) break;
  }
  return {
    diff: { title: pr.title, description: pr.description.slice(0, MAX_DESCRIPTION_CHARS), files, omitted },
    unlisted: Math.max(0, pr.changedFiles - files.length - omitted.length)
  };
}

/** Text a reviewer wrote, on one line: control and invisible characters out, and nothing outside a code span that GitHub reads as a mention, HTML or an image. */
function defused(text: string): string {
  const parts = text
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
    .trim()
    // Every backtick then opens or closes a one-tick span: no longer fence, no escaped tick.
    .replace(/\\*`+/g, "`")
    .split("`");
  // An odd tick opens a span nothing closes: written as an apostrophe.
  if (parts.length % 2 === 0) parts.push(...parts.splice(-2).join("'").split("`"));
  return parts
    .map((part, i) => (i % 2 === 1 ? `\`${part}\`` : part.replace(/</g, "\\<").replace(/!\[/g, "!\\[").replace(/@[\p{L}\p{N}][\p{L}\p{N}/_-]*/gu, "`$&`")))
    .join("");
}

/** A path in a code span. */
const codePath = (path: string) => `\`${path.replace(/[`\p{Cc}\p{Cf}\p{Cs}]/gu, "")}\``;

/** `items` joined until `max` characters, then "and N more", counting `extra` never named. */
function listed(items: readonly string[], extra: number, max: number): string {
  const shown: string[] = [];
  for (const item of items) {
    if ([...shown, item].join(", ").length > max) break;
    shown.push(item);
  }
  const more = items.length - shown.length + extra;
  if (more === 0) return shown.join(", ");
  return shown.length === 0 ? `${more} file${more === 1 ? "" : "s"}` : `${shown.join(", ")} and ${more} more`;
}

/** The most of the summaries together, and of the list of files not read, that a body gives space to. */
const MAX_SUMMARY_CHARS = 800;
const MAX_UNREAD_CHARS = 600;

/** Where `priority` stands, the most urgent lowest. */
const urgency = (priority: ReviewPriority) => reviewPrioritySchema.options.indexOf(priority);

/** What one review is written from. */
export interface ReviewBodyInput {
  readonly head: string;
  /** Every reviewer asked, by name, in the order the review names them. */
  readonly reviewers: readonly string[];
  /** What each said. Empty when none was asked, since no file could be read. */
  readonly said: ReadonlyArray<z.infer<typeof saidSchema>>;
  /** The changed files they didn't read, by path, and how many more have no name here. */
  readonly unread: readonly string[];
  readonly unlisted: number;
}

/**
 * The review's body, at most {@link MAX_SUBSCRIPTION_EVENT_TEXT} characters. Its first line says who wrote it, since it appears under the user's name. With several
 * reviewers each summary and finding says whose it is, the summaries split the space one has. The most
 * urgent findings come first, whoever found them; those of one priority are taken from each reviewer in turn,
 * so one with many can't crowd out another's. A finding that doesn't fit is left out whole, and counted.
 */
export function reviewBody({ head, reviewers, said, unread, unlisted }: ReviewBodyInput): string {
  const names = [...new Set(reviewers.map(defused))];
  const whose = (reviewer: string, before: string, after = "") => (names.length === 1 ? "" : `${before}${defused(reviewer)}${after}`);
  const share = Math.floor(MAX_SUMMARY_CHARS / Math.max(1, said.length));
  const summaries = said.flatMap(({ reviewer, review }) => {
    const summary = [...defused(review.summary)];
    if (summary.length === 0) return [];
    return [`Summary${whose(reviewer, " by ")}: ${summary.length > share ? `${summary.slice(0, share).join("")}…` : summary.join("")}`];
  });
  const top = [`Review of ${shortSha(head)} by ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}.`, ...summaries].join("\n\n");
  const found = said
    .flatMap(({ reviewer, review }) => review.findings.map((finding, turn) => ({ reviewer, finding, turn })))
    .sort((a, b) => urgency(a.finding.priority) - urgency(b.finding.priority) || a.turn - b.turn);
  const notRead = unread.length + unlisted === 0 ? "" : `\n\nNot read: ${listed(unread.map(codePath), unlisted, MAX_UNREAD_CHARS)}.`;
  const omission = (left: number) => (left === 0 ? "" : `\n\n${left} more finding${left === 1 ? "" : "s"} not shown.`);
  const space = MAX_SUBSCRIPTION_EVENT_TEXT - top.length - notRead.length - omission(found.length).length - 2;
  const lines: string[] = [];
  let used = 0;
  for (const { reviewer, finding } of found) {
    const line = `- ${finding.priority} ${codePath(`${finding.path}:${finding.line}`)}${whose(reviewer, " (", ")")}: ${defused(finding.text)}`;
    if (used + line.length + 1 > space) continue;
    used += line.length + 1;
    lines.push(line);
  }
  const findings = lines.length === 0 ? (found.length === 0 && unread.length + unlisted === 0 ? "\n\nNo findings." : "") : `\n\n${lines.join("\n")}`;
  return `${top}${findings}${omission(found.length - lines.length)}${notRead}`;
}

/** How the act's line starts when the head wasn't reviewed and trying again at once would fail the same way. */
const FAILED = "couldn't review";

/** Whether the act's line says it failed, so the user is asked. */
export const reviewFailed = (did: string | null): did is string => did?.startsWith(FAILED) === true;

/** The most of a failure's reasons its line carries, reviewers' names aside: it is asked of the user, and kept in the history. */
const MAX_REASON_CHARS = 300;

/** How long the act waits before it looks again at a head another of the user's sessions is posting a review on. */
const CLAIMED_WAIT_MS = 2_000;

/** What the act keeps from step to step. */
const actStateSchema = z.object({
  pr: z.object({ owner: z.string(), name: z.string(), number: z.number() }).nullable().default(null),
  head: z.string().default(""),
  unread: z.array(z.string()).default([]),
  unlisted: z.number().default(0)
});

/** What asking one reviewer came to: its review, or why it failed. */
const judgedSchema = z.object({ review: pullRequestReviewSchema.nullable(), failed: z.string().nullable() });

/** Ask one reviewer. Its failure is an answer, so the others finish and the user is told every one that failed. */
const judgeWith = (judge: PullRequestReviewer, n: number) =>
  sequencer({ name: `pull-request-review-judge-${n}`, inputSchema: pullRequestDiffSchema, outputSchema: judgedSchema })
    .step(judge)
    .map((review) => ({ review, failed: null }))
    .rescue([{ block: handler({ name: `pull-request-review-judge-${n}-failed`, inputSchema: z.unknown(), outputSchema: judgedSchema, execute: (error) => ({ review: null, failed: errorText(error) }) }) }]);

/**
 * The act that reviews a pull request's current head with every one of `reviewers` and posts one review.
 * @throws When there is no reviewer.
 */
export function pullRequestReviewAct(options: { readonly reviewers: readonly NamedPullRequestReviewer[]; readonly github: PullRequestReviewGitHub }): ActBlock {
  const { reviewers, github } = options;
  if (reviewers.length === 0) throw new Error("the Pull Request workstream needs a reviewer");
  const names = reviewers.map((each) => each.name);
  const read = patientCall(github.call);

  const begin = handler({
    name: "pull-request-review-begin",
    inputSchema: milestoneInputSchema,
    outputSchema: z.string(),
    sequencerStateSchema: actStateSchema,
    resources: appReviewResources,
    execute: async (milestone: MilestoneInput, ctx) => {
      const { owner, name, number } = milestone.input as unknown as PullRequestAt;
      const pr = { owner, name, number };
      const { head, state } = await readPullRequest(read, ctx, pr);
      await ctx.sequencer!.patchState({ pr, head });
      if (state !== "open") return `reviewed nothing: the pull request is ${state}`;
      return (await appReviewed(read, ctx, pr, head)) ? `head ${shortSha(head)} was already reviewed` : "";
    }
  });

  const post = handler({
    name: "pull-request-review-post",
    inputSchema: z.array(saidSchema),
    outputSchema: z.string(),
    sequencerStateSchema: actStateSchema,
    resources: appReviewResources,
    execute: async (said, ctx) => {
      const { pr, head, unread, unlisted } = ctx.sequencer!.state as z.infer<typeof actStateSchema>;
      const { userId } = ctx.session.identity;
      if (pr === null || userId === undefined) throw new Error("no pull request to review");
      const by = ctx.session.identity.id;
      const body = reviewBody({ head, reviewers: names, said, unread, unlisted });
      // Every one counts, shown or not: a finding too long for the body still wakes the task, which reads that it was left out.
      const found = said.reduce((sum, { review }) => sum + review.findings.length, 0);
      for (;;) {
        const now = await readPullRequest(read, ctx, pr);
        if (now.state !== "open") return `posted nothing: the pull request is ${now.state}`;
        if (now.head !== head) return `posted nothing: the head moved from ${shortSha(head)} to ${shortSha(now.head)} while it was reviewed`;
        // Run again after a stop, or another session's landed: what was posted before counts.
        if (await appReviewed(read, ctx, pr, head)) return `head ${shortSha(head)} was already reviewed`;
        const account = await patiently(ctx, () => github.self?.(ctx, { sessionId: by }), (login) => login === undefined);
        if (account === undefined) throw new Error("GitHub didn't say whose account posts the review");
        if (await claimAppReview(ctx, threadOf(pr), { userId, head, account, text: body, findings: found > 0, by })) break;
        // Another session is posting its own: wait until that one is on GitHub, or its claim lapses.
        await sleep(CLAIMED_WAIT_MS, ctx.signal, { onAbort: () => new Error("the review was stopped") });
      }
      const res = await github.post(ctx, `${pathOf(pr)}/reviews`, { commit_id: head, event: "COMMENT", body });
      if (res === undefined) throw new Error("no GitHub token for this user");
      if (!res.ok) throw new Error(`GitHub answered ${res.status} to the review`);
      if (!(await matches(ctx, pr, head, (await res.json()) as Record<string, unknown>))) throw new Error("GitHub holds the review as another text or account than was posted, so its task can't recognise it");
      return `reviewed ${shortSha(head)}: ${found === 0 ? "no findings" : `${found} finding${found === 1 ? "" : "s"}`}`;
    }
  });

  const failed = handler({
    name: "pull-request-review-failed",
    inputSchema: z.unknown(),
    outputSchema: z.string(),
    sequencerStateSchema: actStateSchema,
    execute: (error, ctx) => {
      const head = (ctx.sequencer?.state as z.infer<typeof actStateSchema> | undefined)?.head ?? "";
      return `${FAILED} ${head === "" ? "the pull request" : `head ${shortSha(head)}`}: ${errorText(error).replace(/\s+/g, " ").slice(0, 2 * MAX_REASON_CHARS).replace(/[.\s]+$/, "")}`;
    }
  });

  /** Every reviewer on the same diff, none seeing what another found. @throws naming each that failed. */
  const judgeAll = sequencer({ name: "pull-request-review-judge", inputSchema: pullRequestDiffSchema, outputSchema: z.array(saidSchema) })
    .parallel(Object.fromEntries(reviewers.map(({ judge }, i) => [i, judgeWith(judge, i + 1)])))
    .map((answers) => {
      const asked = names.map((reviewer, i) => ({ reviewer, ...(answers[i] as z.infer<typeof judgedSchema>) }));
      const failures = asked.filter((each) => each.review === null);
      const share = Math.floor(MAX_REASON_CHARS / Math.max(1, failures.length));
      if (failures.length > 0) throw new Error(failures.map(({ reviewer, failed }) => `${reviewer}: ${failed!.slice(0, share)}`).join("; "));
      return asked.map(({ reviewer, review }) => ({ reviewer, review: review! }));
    });

  return sequencer({ name: "pull-request-review", inputSchema: milestoneInputSchema, outputSchema: z.string(), stateSchema: actStateSchema })
    .step(begin)
    .exitIf((line) => line !== "")
    // Read between steps, so no block's recorded output holds the whole diff.
    .map(async (_line, ctx) => {
      const { diff, unlisted } = await readDiff(read, ctx, ctx.sequencer!.state.pr!);
      await ctx.sequencer!.patchState({ unread: diff.omitted, unlisted });
      return diff;
    })
    .stepIf((diff) => diff.files.length > 0, judgeAll)
    // Nothing could be read, so nobody was asked: the review says what wasn't read.
    .map((said) => (Array.isArray(said) ? said : []))
    .step(post)
    .rescue([{ block: failed }]) as unknown as ActBlock;
}
