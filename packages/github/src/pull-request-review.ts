// FIX-3538.
/**
 * One review of a pull request's latest commit: what a reviewer is given and returns, and the blocks that
 * ask every one and post a single review.
 *
 * **A reviewer only judges.** It's one block: a diff in, a summary and findings out. It's handed no way
 * to reach GitHub, since a diff is text others wrote and can mislead it: the worst it can cause is a
 * wrong review.
 *
 * **{@link reviewing} does the rest**: it reads the commit and its diff, cut by whole files; asks every
 * reviewer, side by side; writes one body with every finding, most urgent first; reads the commit again,
 * and posts nothing when it moved; puts it on record; and posts it,
 * always as a comment, since a model's approval could satisfy a merge rule. One reviewer failing is a
 * failure, whatever the others found: a commit counts as reviewed only by all of them.
 *
 * What a reviewer wrote is untrusted. It goes on one line per finding, with its mentions and HTML
 * defused. The body stays under what an event carries ({@link MAX_SUBSCRIPTION_EVENT_TEXT}), so the
 * coding task is told all of it.
 */
import { defineResourceCollection, handler, sequencer } from "@flow-state-dev/core";
import { collectionAt, errorText, mergeRetryPolicy, readCommitted, retryOnConflict, runWithRetryPolicy } from "@flow-state-dev/core/helpers";
import { MAX_SUBSCRIPTION_EVENT_TEXT, type BlockContext, type BlockDefinition } from "@flow-state-dev/core/types";
import { MAX_DIFF_FILES, MAX_PATCH_CHARS } from "@flow-state-dev/workspace";
import { z } from "zod";
import { githubLoginId, githubThreadKey, obj } from "./normalize";
import { MAX_PAGES, type GitHubCall } from "./poll";
import type { GitHubSubscriptionProvider } from "./provider";
import { pullRequestAtSchema, pullRequestState, type PullRequestAt } from "./pull-request-facts";

/** What a reviewer is given: one pull request's change, as GitHub has it. Every word of it but the goal was written by others. */
export const pullRequestDiffSchema = z.object({
  title: z.string(),
  description: z.string(),
  /** What the pull request is for, as its work item says. */
  goal: z.string(),
  /** The changed files that fit, each with its whole diff. */
  files: z.array(
    z.object({
      path: z.string(),
      /** What happened to it, as GitHub says it: `added`, `modified`, `removed`, `renamed`. */
      status: z.string(),
      /** Its path before a rename, or null. */
      previousPath: z.string().nullable(),
      /** Its unified diff. Empty for a file that was only renamed. */
      patch: z.string(),
    }),
  ),
  /** The changed files left out, by path: too large to fit, or with no diff to read, as a binary has none. */
  omitted: z.array(z.string()),
});
/** {@link pullRequestDiffSchema}'s type. */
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
      text: z.string(),
    }),
  ),
});
/** {@link pullRequestReviewSchema}'s type. */
export type PullRequestReview = z.infer<typeof pullRequestReviewSchema>;

/** Every installed reviewer, by the name a review calls it. */
export type Reviewers = Readonly<Record<string, BlockDefinition<any, any>>>;

/** What one reviewer said of a commit. */
const saidSchema = z.object({ reviewer: z.string(), review: pullRequestReviewSchema });

/** GitHub, as a review needs it: reads, one post, and whose account posts. */
export type ReviewGitHub = Pick<GitHubSubscriptionProvider, "call" | "post" | "self">;

const pathOf = (pr: PullRequestAt) => `/repos/${pr.repository}/pulls/${pr.number}`;
const threadOf = (pr: PullRequestAt) => githubThreadKey(pr.repository, pr.number);
export const shortSha = (head: string) => head.slice(0, 7);
const list = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((v) => typeof v === "object" && v !== null) : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** GitHub gave no answer, and may give one in a moment. */
class NoAnswer extends Error {}
/** How a read is tried again. Reads only: a POST that got no answer may have landed. */
const RETRY = mergeRetryPolicy({ maxAttempts: 4, baseDelayMs: 500, retryableErrors: [NoAnswer] }, undefined);
/** What GitHub answers when it, not the request, is at fault. */
const BUSY = new Set([502, 503, 504]);
/** What `fetch` throws when the connection drops or times out. */
const DROPPED = new Set(["TypeError", "TimeoutError"]);

/** `call`, tried again when the connection drops or GitHub answers 502, 503 or 504. @throws when it still does. */
export const patientCall =
  (call: GitHubCall): GitHubCall =>
  (ctx, path, etag) =>
    runWithRetryPolicy(
      async () => {
        const res = await Promise.resolve(call(ctx, path, etag)).catch((error: unknown) => {
          throw error instanceof Error && DROPPED.has(error.name) ? new NoAnswer(error.message) : error;
        });
        if (res !== undefined && BUSY.has(res.status)) throw new NoAnswer(`GitHub ${path.split("?")[0]} answered ${res.status}`);
        return res;
      },
      RETRY,
      { signal: ctx.signal },
    );

/** One GitHub read's JSON. @throws when it can't be read. */
async function readJson(call: GitHubCall, ctx: BlockContext, path: string): Promise<unknown> {
  const res = await call(ctx, path);
  if (res === undefined) throw new Error("no GitHub account is connected");
  if (!res.ok) throw new Error(`GitHub ${path.split("?")[0]} answered ${res.status}`);
  return res.json();
}

/** Read a pull request: its latest commit, how it stands, and what it says it is. @throws when GitHub can't be read. */
async function readPullRequest(call: GitHubCall, ctx: BlockContext, at: PullRequestAt) {
  const pr = obj(await readJson(call, ctx, pathOf(at))) ?? {};
  return { head: str(obj(pr.head)?.sha), base: obj(pr.base)?.ref as string | undefined, state: pullRequestState(pr), title: str(pr.title), description: str(pr.body), changedFiles: typeof pr.changed_files === "number" ? pr.changed_files : 0 };
}

/** One review the app posted, or is about to. */
const appReviewSchema = z.object({
  /** The commit it reviews. */
  head: z.string().min(1),
  /** Its whole text, as the coding task is told it. */
  text: z.string().min(1),
  /** How many findings it has, and the most urgent of them, or null without any. */
  findings: z.number().int().nonnegative(),
  worst: reviewPrioritySchema.nullable(),
  /** How many changed files it didn't read. */
  unread: z.number().int().nonnegative(),
  at: z.number(),
  /** Whether the user asked for it. */
  again: z.boolean(),
  /** Whether it's known to be on GitHub. False while it's posted, and after when GitHub's answer was lost. */
  posted: z.boolean(),
});
/** {@link appReviewSchema}'s type. */
export type AppReview = z.infer<typeof appReviewSchema>;

/** The accessor the record is declared under. */
const APP_REVIEWS = "githubAppReviews";
/** The last review known to be on GitHub, and after it one that's being posted or whose answer was lost. */
const appReviewsSchema = z.object({ reviews: z.array(appReviewSchema).default([]) });
/** The reviews the app posted for a user, one record for each pull request. The pattern is **pinned**: it's persisted. */
export const appReviewResources = {
  [APP_REVIEWS]: defineResourceCollection({ pattern: "github/app-reviews/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: appReviewsSchema }),
} as const;

const recordsOf = (ctx: BlockContext) =>
  collectionAt<z.infer<typeof appReviewsSchema>>(ctx, APP_REVIEWS, (accessor) => `The running block doesn't declare "${accessor}". Spread \`appReviewResources\` into its resources.`);
const recordKey = (pr: PullRequestAt) => encodeURIComponent(threadOf(pr).toLowerCase());

/** The reviews on record of a pull request, the older first. */
async function appReviewsOf(ctx: BlockContext, pr: PullRequestAt): Promise<readonly AppReview[]> {
  const ref = await recordsOf(ctx).getOptional(recordKey(pr));
  return (ref && (await readCommitted(ref, (s) => s.reviews))) ?? [];
}

async function changeAppReviews(ctx: BlockContext, pr: PullRequestAt, change: (reviews: readonly AppReview[]) => AppReview[]): Promise<void> {
  const ref = await recordsOf(ctx).getOrCreate(recordKey(pr));
  await retryOnConflict(() =>
    ref.updateState((s) => {
      const reviews = change(s.reviews);
      return { ...s, reviews: reviews.slice(Math.max(0, reviews.map(({ posted }) => posted).lastIndexOf(true))) };
    }),
  );
}
const markPosted = (ctx: BlockContext, pr: PullRequestAt, at: number) => changeAppReviews(ctx, pr, (reviews) => reviews.map((r) => (r.at === at ? { ...r, posted: true } : r)));

/** The last review the app posted of a pull request for the running user, or `undefined`. */
export async function lastAppReview(ctx: BlockContext, pr: PullRequestAt): Promise<AppReview | undefined> {
  return (await appReviewsOf(ctx, pr)).filter(({ posted }) => posted).at(-1);
}

const firstLine = (text: string) => text.trim().split(/\r?\n/, 1)[0];

/**
 * Whether the app has reviewed `head` for the running user. A review whose post got no answer is looked
 * for on GitHub: one of that commit, from the user's own account, that opens as it does.
 */
async function appReviewed(github: ReviewGitHub, ctx: BlockContext, pr: PullRequestAt, head: string): Promise<boolean> {
  const its = (await appReviewsOf(ctx, pr)).filter((r) => r.head === head);
  const last = its.at(-1);
  if (last === undefined || its.some(({ posted }) => posted)) return last !== undefined;
  const account = await github.self?.(ctx, { sessionId: ctx.session.identity.id });
  if (account === undefined) throw new Error("GitHub didn't say whose account this is, so a review that may be there can't be looked for");
  const read = patientCall(github.call);
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const got = list(await readJson(read, ctx, `${pathOf(pr)}/reviews?per_page=100&page=${page}`));
    if (got.some((review) => review.commit_id === head && review.state !== "PENDING" && githubLoginId(str(obj(review.user)?.login)) === account && firstLine(str(review.body)) === firstLine(last.text))) {
      await markPosted(ctx, pr, last.at);
      return true;
    }
    if (got.length < 100) break;
  }
  return false;
}

/** The most of a pull request's description a reviewer is given. */
const MAX_DESCRIPTION_CHARS = 8_000;

/** The pull request's change, cut by whole files to the workspace's diff budgets, and how many changed files weren't even listed. */
export async function readDiff(call: GitHubCall, ctx: BlockContext, at: PullRequestAt): Promise<{ diff: Omit<PullRequestDiff, "goal">; unlisted: number; head: string; base: string | undefined }> {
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
    unlisted: Math.max(0, pr.changedFiles - files.length - omitted.length),
    head: pr.head,
    base: pr.base,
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

/** The most of a failure's reasons its line carries, reviewers' names aside: the user is asked with it, and the history keeps it. */
const MAX_REASON_CHARS = 300;

/** What a review is asked for. */
const targetSchema = z.object({
  pr: pullRequestAtSchema,
  goal: z.string(),
  /** Another review of a commit that has one: only when the user asks for it. */
  again: z.boolean(),
});
/** {@link targetSchema}'s type. */
export type ReviewTarget = z.infer<typeof targetSchema>;

/** What came of it: what was posted, why nothing had to be, or why it couldn't be. */
export const reviewedSchema = z.union([z.object({ posted: z.string() }), z.object({ nothing: z.string() }), z.object({ failed: z.string() })]);
/** {@link reviewedSchema}'s type. */
export type Reviewed = z.infer<typeof reviewedSchema>;

/** What the review keeps from step to step. */
const reviewStateSchema = z.object({
  target: targetSchema.nullable().default(null),
  head: z.string().default(""),
  /** When it began: a review posted since then, for the same commit, is this one. */
  began: z.number().default(0),
  unread: z.array(z.string()).default([]),
  unlisted: z.number().default(0),
});

/** What asking one reviewer came to: its review, or why it failed. */
const judgedSchema = z.object({ review: pullRequestReviewSchema.nullable(), failed: z.string().nullable() });

/**
 * A sequence that reviews a pull request's latest commit with every one of `reviewers` and posts one
 * review: {@link ReviewTarget} in, {@link Reviewed} out. It never throws. Every block in it is named after `name`.
 */
export function reviewing(name: string, reviewers: Reviewers, github: ReviewGitHub): BlockDefinition<any, any> {
  const names = Object.keys(reviewers);
  const read = patientCall(github.call);
  const stateOf = (ctx: BlockContext) => reviewStateSchema.parse(ctx.sequencer!.state);

  const begin = handler({
    name: `${name}-begin`,
    inputSchema: targetSchema,
    outputSchema: z.object({ nothing: z.string() }).nullable(),
    sequencerStateSchema: reviewStateSchema,
    resources: appReviewResources,
    execute: async (target, ctx) => {
      const began = Date.now();
      const { head, state } = await readPullRequest(read, ctx, target.pr);
      await ctx.sequencer!.patchState({ target, head, began });
      if (state === "merged" || state === "closed") return { nothing: `it's ${state}` };
      if (target.again) return null;
      if (state === "draft") return { nothing: "it's a draft" };
      return (await appReviewed(github, ctx, target.pr, head)) ? { nothing: `commit ${shortSha(head)} was already reviewed` } : null;
    },
  });

  const post = handler({
    name: `${name}-post`,
    inputSchema: z.array(saidSchema),
    outputSchema: reviewedSchema,
    sequencerStateSchema: reviewStateSchema,
    resources: appReviewResources,
    execute: async (said, ctx): Promise<Reviewed> => {
      const { target, head, began, unread, unlisted } = stateOf(ctx);
      if (target === null) throw new Error("there's no pull request to review");
      const { pr, again } = target;
      const text = reviewBody({ head, reviewers: names, said, unread, unlisted });
      // Every one counts, shown or not: a finding too long for the body still wakes the task, which reads that it was left out.
      const found = said.flatMap(({ review }) => review.findings.map(({ priority }) => priority));
      const worst = reviewPrioritySchema.options.find((priority) => found.includes(priority)) ?? null;
      const now = await readPullRequest(read, ctx, pr);
      if (now.state === "merged" || now.state === "closed") return { nothing: `it's ${now.state}` };
      if (now.head !== head) return { nothing: `commit ${shortSha(now.head)} came while ${shortSha(head)} was reviewed` };
      // Run again after a stop: what was posted before counts.
      if ((await appReviewed(github, ctx, pr, head)) && (!again || ((await lastAppReview(ctx, pr))?.at ?? 0) >= began)) return { nothing: `commit ${shortSha(head)} was already reviewed` };
      // On record first, so one whose answer is lost is found again. It replaces what was never posted.
      const at = Date.now();
      await changeAppReviews(ctx, pr, (reviews) => [...reviews.filter(({ posted }) => posted), { head, text, findings: found.length, worst, unread: unread.length + unlisted, at, again, posted: false }]);
      const res = await github.post(ctx, `${pathOf(pr)}/reviews`, { commit_id: head, event: "COMMENT", body: text });
      if (res === undefined) throw new Error("no GitHub account is connected");
      if (!res.ok) throw new Error(`GitHub answered ${res.status} to the review`);
      await markPosted(ctx, pr, at);
      return { posted: `reviewed ${shortSha(head)}: ${found.length === 0 ? "no findings" : `${found.length} finding${found.length === 1 ? "" : "s"}, the worst a ${worst}`}` };
    },
  });

  const failed = handler({
    name: `${name}-failed`,
    inputSchema: z.unknown(),
    outputSchema: reviewedSchema,
    sequencerStateSchema: reviewStateSchema,
    execute: (error, ctx): Reviewed => {
      const { head } = stateOf(ctx);
      return { failed: `The review of ${head === "" ? "the pull request" : `commit ${shortSha(head)}`} didn't work: ${errorText(error).replace(/\s+/g, " ").slice(0, 2 * MAX_REASON_CHARS).replace(/[.\s]+$/, "")}.` };
    },
  });

  /** Ask one reviewer. Its failure is an answer, so the others finish and the user is told every one that failed. */
  const judgeWith = (reviewer: BlockDefinition<any, any>, n: number) =>
    sequencer({ name: `${name}-judge-${n}`, inputSchema: pullRequestDiffSchema, outputSchema: judgedSchema })
      .step(reviewer as never)
      .map((review: unknown) => ({ review: pullRequestReviewSchema.parse(review), failed: null }))
      .rescue([{ block: handler({ name: `${name}-judge-${n}-failed`, inputSchema: z.unknown(), outputSchema: judgedSchema, execute: (error) => ({ review: null, failed: errorText(error) }) }) }]);

  /** Every reviewer on the same diff, none seeing what another found. @throws naming each that failed. */
  const judgeAll = sequencer({ name: `${name}-judge`, inputSchema: pullRequestDiffSchema, outputSchema: z.array(saidSchema) })
    .parallel(Object.fromEntries(Object.values(reviewers).map((reviewer, i) => [i, judgeWith(reviewer, i + 1)])) as never)
    .map((answers) => {
      const asked = names.map((reviewer, i) => ({ reviewer, ...(answers as Record<number, z.infer<typeof judgedSchema>>)[i]! }));
      const failures = asked.filter((each) => each.review === null);
      const share = Math.floor(MAX_REASON_CHARS / Math.max(1, failures.length));
      if (failures.length > 0) throw new Error(failures.map(({ reviewer, failed: why }) => `${reviewer}: ${why!.slice(0, share)}`).join("; "));
      return asked.map(({ reviewer, review }) => ({ reviewer, review: review! }));
    });

  return sequencer({ name, inputSchema: targetSchema, outputSchema: reviewedSchema, stateSchema: reviewStateSchema })
    .step(begin)
    .exitIf((nothing) => nothing !== null)
    // Read between steps, so no block's recorded output holds the whole diff.
    .map(async (_nothing, ctx) => {
      const { diff, unlisted } = await readDiff(read, ctx, ctx.sequencer!.state.target!.pr);
      await ctx.sequencer!.patchState({ unread: diff.omitted, unlisted });
      return { ...diff, goal: ctx.sequencer!.state.target!.goal };
    })
    .stepIf((diff) => diff.files.length > 0, judgeAll)
    // Nothing could be read, so nobody was asked: the review says what wasn't read.
    .map((said) => (Array.isArray(said) ? said : []))
    .step(post)
    .rescue([{ block: failed }]) as unknown as BlockDefinition<any, any>;
}
