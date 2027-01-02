// FIX-3538.
/**
 * How a pull request's work item gets from opened to merged: reviewed until only small things are left,
 * its checks passed, and GitHub says it's merged. What a review finds, the coding task is told, straight
 * from here, and its next push is reviewed again. The copy on GitHub is for people: the task ignores it,
 * as the act of its own account.
 *
 * Everything that decides is plain code here, over what GitHub last said and the review on record. A
 * commit that was pushed once its milestone was met takes the item back to it.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { actOutputSchema, afterRoundsSchema, fileItemTask, itemTaskResources, itemTasks, judgementSchema, milestoneInputSchema, readWorkItem, workInputSchema, workOutputSchema, type AfterRounds, type DefinedWorkItemType, type Judgement, type MilestoneInput } from "@flow-state-dev/work-items";
import { subscriptionResources, type WorkerInstallation } from "@flow-state-dev/workforce";
import { sendServiceMessage, subscriptionsOf, workerMessagesResources } from "@flow-state-dev/workforce/internal";
import { worktreesCollection } from "@flow-state-dev/workspace";
import { z } from "zod";
import { GITHUB_PROVIDER, githubThreadKey } from "./normalize";
import { pullRequestAt, type PullRequestAt, type PullRequestFacts } from "./pull-request-facts";
import { checksOf } from "./pull-request-checks";
import { appReviewResources, lastAppReview, patientCall, readDiff, reviewedSchema, reviewing, shortSha, type AppReview, type Reviewed, type Reviewers, type ReviewGitHub, type ReviewTarget } from "./pull-request-review";
import { worksIn } from "./watch-repository";

/** How many commits get a review. Then only a P0 or a P1 earns one more, up to {@link SERIOUS_ROUNDS}. */
const ROUNDS = 3;
const SERIOUS_ROUNDS = 5;

const REVIEWED = "reviewed";
const CHECKS = "checks";

/** What an item leads to when nobody wrote its goal. */
export const PULL_REQUEST_GOAL = "The change is merged, with nothing serious left in it.";

/** The field that says what happens to a finding when no coding task is left to fix it, or the code is somebody else's, and what it can hold. */
const FIXES = "whoFixes";
const TASK = "Have a coding task fix it";
const USER = "Leave it to me";
const STOP = "Stop reviews";
/** The field that says who gets that coding task. */
const CODER = "coder";
/** The field that holds the commit the user was last asked about. Giving a finding to a coding task holds for that one alone. */
const ASKED = "askedAbout";

/** What the type's `fields` are. */
export const pullRequestFields = {
  [FIXES]: z.enum([TASK, USER, STOP]).optional().describe(`what happens to a review's finding when no coding task is left to fix it, or the code is somebody else's. "${STOP}" ends the reviews of this pull request`),
  [CODER]: z.string().min(1).optional().describe("the id of the hired worker who gets a coding task on this pull request"),
  [ASKED]: z.string().optional().describe(`the commit "${TASK}" was said about. Set with the question, never by hand`),
};

/** How an app's coders are found. */
export interface CodingWorkers {
  /** The worker flow they run on. */
  readonly flow: string;
}

const notYet = (reason: string, more: Partial<Judgement> = { waits: true }): Judgement => ({ verdict: "notYet", reason, ...more });
const factsOf = ({ item }: MilestoneInput) => item.facts as PullRequestFacts | null;
const atOf = ({ item }: MilestoneInput): PullRequestAt => {
  const at = pullRequestAt(item.key);
  if (at === undefined) throw new Error(`"${item.key}" isn't a pull request on GitHub`);
  return at;
};
/** Whether the user gave what the review of this very commit found to a coding task. A later commit may be anybody's. */
const isGiven = ({ item }: MilestoneInput, { head }: AppReview): boolean => item.fields[FIXES] === TASK && item.fields[ASKED] === head;
/**
 * Whether what a review says has to go past the user first: the code is somebody else's, so what it got a
 * reviewer to say may be theirs too, and the user hasn't given it to a coding task.
 */
const asksFirst = (given: MilestoneInput, review: AppReview): boolean => factsOf(given)?.fork === true && !isGiven(given, review);
const isSerious = (review: AppReview | undefined): boolean => review?.worst === "P0" || review?.worst === "P1";
const foundBy = ({ head, findings, worst }: AppReview): string => `The review of ${shortSha(head)} found ${findings} thing${findings === 1 ? "" : "s"} to fix, the worst a ${worst}.`;

/** The last review, and whether it's of the latest commit. */
interface Latest {
  readonly last: AppReview | undefined;
  readonly current: boolean;
}
async function reviewOfLatest(ctx: BlockContext, given: MilestoneInput): Promise<Latest> {
  const last = await lastAppReview(ctx, atOf(given));
  // A review that's newer than what GitHub last said is of a commit it hasn't said yet.
  const current = last !== undefined && (last.head === factsOf(given)?.head || last.at > Date.parse(given.item.lookedAt ?? ""));
  return { last, current };
}

/** What sends a later milestone back to the review, or nothing: a commit without one, or findings, while there may be another round. */
function needsReview(given: MilestoneInput, { last, current }: Latest): string | undefined {
  const { item } = given;
  if (factsOf(given)?.state !== "open" || item.fields[FIXES] === STOP || item.movedOn[REVIEWED] !== undefined) return undefined;
  if ((item.rounds[REVIEWED] ?? 0) >= (isSerious(last) ? SERIOUS_ROUNDS : ROUNDS)) return undefined;
  return !current ? "Its latest commit hasn't been reviewed." : last!.findings > 0 ? foundBy(last!) : undefined;
}

/** What a block that calls {@link tellTasks} declares. */
const tellResources = (installation: WorkerInstallation) => ({ ...installation.resources, ...subscriptionResources, ...workerMessagesResources, ...appReviewResources });

/** The kind of the flow this runs in, which a message records as its sender's. */
const ORCHESTRATOR_FLOW = "orchestrator";

/** The running user's coding tasks on this pull request. A cancelled or failed one follows only its close, and isn't one. */
async function tasksOn(ctx: BlockContext, at: PullRequestAt) {
  const thread = githubThreadKey(at.repository, at.number).toLowerCase();
  const all = (await subscriptionsOf(ctx).list()).map(({ state }) => state);
  return all.filter((state) => state.enabled && state.hearsClose === true && state.readsSource !== true && state.thread.toLowerCase() === thread && state.kinds?.length !== 0);
}

/**
 * Tell the running user's coding tasks on this pull request what `review` found. Each is told once, however often this runs, so one that
 * starts following later hears it too. @returns Whether any was told.
 */
async function tellTasks(ctx: BlockContext, installation: WorkerInstallation, at: PullRequestAt, review: AppReview): Promise<boolean> {
  let told = false;
  for (const state of await tasksOn(ctx, at)) {
    const sent = await sendServiceMessage(
      ctx,
      installation,
      ORCHESTRATOR_FLOW,
      {
        sender: `service:${GITHUB_PROVIDER}`,
        to: { sessionId: state.sessionId, flow: state.flow, worker: state.worker },
        text: `This app reviewed the pull request you work on, https://github.com/${at.repository}/pull/${at.number}:\n\n${review.text}`,
        id: `app-review_${review.head}_${review.at}:${state.sessionId}`,
        // Installing a reviewer trusted it to steer this user's coding tasks, on their own code. On anybody else's, the user said so.
        outside: false,
      },
      "pull-request-review",
    );
    told ||= sent.ok;
  }
  return told;
}

/** What a pull request's milestones are built with. */
export interface PullRequestStepsOptions {
  readonly github: ReviewGitHub;
  readonly reviewers: Reviewers;
  readonly coding?: CodingWorkers;
  /** The type these are for, once it's built. */
  readonly type: () => DefinedWorkItemType;
}

/** The milestones, the `work` block and the orchestrator's own tool. */
export function pullRequestSteps({ github, reviewers, coding, type }: PullRequestStepsOptions) {
  const reviewed = Object.keys(reviewers).length > 0;
  const read = patientCall(github.call);

  // ---- the review -----------------------------------------------------------------

  const review = sequencer({ name: "review-pull-request", inputSchema: milestoneInputSchema })
    .stepIf(
      ({ item }: MilestoneInput) => item.fields[FIXES] !== STOP,
      (given: MilestoneInput): ReviewTarget => ({ pr: atOf(given), goal: given.item.goal?.text ?? PULL_REQUEST_GOAL, again: false }),
      reviewing("pull-request-review", reviewers, github) as never,
    )
    .map((answer: unknown): z.infer<typeof actOutputSchema> => {
      const came = reviewedSchema.safeParse(answer).data;
      return came === undefined || "nothing" in came ? null : "posted" in came ? came.posted : came;
    });

  /** What to do about findings that no coding task was told. */
  async function nobodyHears(ctx: BlockContext, installation: WorkerInstallation, given: MilestoneInput, last: AppReview): Promise<Judgement> {
    const { item } = given;
    const at = atOf(given);
    const said = item.fields[FIXES];
    const line = `Fix what the review of ${shortSha(last.head)} found`;
    const task = (await itemTasks(ctx, item)).find((each) => each.line === line);
    if (task?.status === "open") return notYet(`${foundBy(last)} A coding task is on it.`);
    if (said === USER) return notYet(`${foundBy(last)} You said you'd fix it. Your next push is reviewed.`);
    const coders = coding === undefined || task !== undefined || !(await worksIn(ctx, at.repository)) ? [] : (await installation.roster(ctx)).filter((worker) => worker.problem === undefined && worker.flow === coding.flow).map(({ id }) => id);
    const named = item.fields[CODER];
    const coder = typeof named === "string" && coders.includes(named) ? named : coders.length === 1 ? coders[0] : undefined;
    if (isGiven(given, last) && coders.length > 0) {
      if (coder === undefined) return notYet(foundBy(last), { question: { text: "Who should fix it?", options: coders, field: CODER } });
      const url = `https://github.com/${at.repository}/pull/${at.number}`;
      await fileItemTask(ctx, installation, item, {
        line,
        assignee: coder,
        title: `Fix what the review found in #${at.number}`,
        goal: `Fix what the last review of ${url} found, and push the fix to that pull request.`,
        context: `The pull request is for this: ${item.goal?.text ?? PULL_REQUEST_GOAL}\n\nThe review is on GitHub, of commit ${last.head}, and its first line says "Review of ${shortSha(last.head)}". The task that opened the pull request isn't working on it any more.`,
        input: { pullRequest: at.number },
      });
      return notYet(`${foundBy(last)} A coding task is on it.`);
    }
    const waits = asksFirst(given, last);
    const canFix = coders.length > 0 || (waits && (await tasksOn(ctx, at)).length > 0);
    const ended = waits ? "It's somebody else's code, so no coding task was told." : task === undefined ? "No coding task is working on it any more." : `The coding task for it ${task.status === "refused" ? "was refused" : `is ${task.status}`}${task.why === undefined ? "." : `: ${task.why}`}`;
    return notYet(foundBy(last), { question: { text: `${foundBy(last)} ${ended} What now?`, options: [...(canFix ? [TASK] : []), USER, STOP], field: FIXES, also: { [ASKED]: last.head } } });
  }

  const isReviewed = (installation: WorkerInstallation) =>
    handler({
      name: "is-pull-request-reviewed",
      inputSchema: milestoneInputSchema,
      outputSchema: judgementSchema,
      resources: { ...itemTaskResources(installation), ...tellResources(installation), worktrees: worktreesCollection } as never,
      execute: async (given, ctx): Promise<Judgement> => {
        const { item, lastRound } = given;
        if (item.fields[FIXES] === STOP) return { verdict: "met", reason: "You stopped its reviews." };
        if (factsOf(given)?.state === "draft") return notYet("It's a draft. It's reviewed once it's marked ready.");
        const { last, current } = await reviewOfLatest(ctx, given);
        if (last === undefined || !current) return notYet("Its latest commit hasn't been reviewed.", {});
        if (last.findings === 0) return { verdict: "met", reason: `The review of ${shortSha(last.head)} found nothing to fix.` };
        // No round is left, so `afterReviews` says what's next before any task is told. A round more, its own or the user's, comes back here.
        if (lastRound && (item.rounds[REVIEWED] ?? 0) >= given.round) return notYet(foundBy(last), {});
        const told = !asksFirst(given, last) && (await tellTasks(ctx, installation, atOf(given), last));
        return told ? notYet(foundBy(last)) : nobodyHears(ctx, installation, given, last);
      },
    });

  const afterReviews = handler({
    name: "pull-request-reviews-used",
    inputSchema: milestoneInputSchema,
    outputSchema: afterRoundsSchema,
    resources: appReviewResources,
    execute: async (given, ctx): Promise<AfterRounds> => {
      const last = await lastAppReview(ctx, atOf(given));
      if (!isSerious(last)) return { then: "moveOn", reason: "Only small things are left." };
      return given.round < SERIOUS_ROUNDS ? { then: "again", reason: `A ${last!.worst} is still there.` } : { then: "ask", reason: `A ${last!.worst} is still there after ${given.round} reviews.` };
    },
  });

  // ---- what GitHub decides ----------------------------------------------------------

  const back = async (ctx: BlockContext, installation: WorkerInstallation, given: MilestoneInput, latest: Latest | undefined): Promise<Judgement | undefined> => {
    if (latest === undefined) return undefined;
    const { last, current } = latest;
    // One the user asked for counts whatever rounds are left. What any other found was settled when the item went on.
    if (current && last!.again && last!.findings > 0 && given.item.fields[FIXES] !== STOP && !asksFirst(given, last!)) await tellTasks(ctx, installation, atOf(given), last!);
    const why = needsReview(given, latest);
    return why === undefined ? undefined : notYet(why, { back: REVIEWED });
  };
  const latestOf = async (ctx: BlockContext, given: MilestoneInput): Promise<Latest | undefined> => (reviewed ? reviewOfLatest(ctx, given) : undefined);
  /** What its checks say, or why that isn't a pass. */
  const checksSay = (facts: PullRequestFacts | null): { passed: string } | { missing: string } => {
    if (facts === null) return { missing: "GitHub hasn't been read yet." };
    if (facts.checks === "green") return { passed: "Its checks passed." };
    if (facts.checks === "none") return { passed: "Nothing has checked it, and nothing has to." };
    return { missing: facts.checks === "red" ? "A check failed." : facts.checks === "running" ? "Its checks are running." : "Its checks can't all be read." };
  };
  const checksPassed = (installation: WorkerInstallation) =>
    handler({
      name: "pull-request-checks-passed",
      inputSchema: milestoneInputSchema,
      outputSchema: judgementSchema,
      resources: tellResources(installation) as never,
      execute: async (given, ctx): Promise<Judgement> => {
        const again = await back(ctx, installation, given, await latestOf(ctx, given));
        if (again !== undefined) return again;
        const say = checksSay(factsOf(given));
        return "passed" in say ? { verdict: "met", reason: say.passed } : notYet(say.missing);
      },
    });
  const isMerged = (installation: WorkerInstallation) =>
    handler({
      name: "is-pull-request-merged",
      inputSchema: milestoneInputSchema,
      outputSchema: judgementSchema,
      resources: tellResources(installation) as never,
      // Merged and closed never get here: only the source closes an item.
      execute: async (given, ctx): Promise<Judgement> => {
        const latest = await latestOf(ctx, given);
        const again = await back(ctx, installation, given, latest);
        if (again !== undefined) return again;
        const facts = factsOf(given);
        const say = checksSay(facts);
        if ("missing" in say) return notYet(say.missing, { back: CHECKS });
        const unreviewed = latest === undefined ? " Nobody reviewed it: no reviewer is installed." : !latest.current ? " Its latest commit wasn't reviewed." : latest.last!.unread > 0 ? ` Its review couldn't read ${latest.last!.unread} of the changed files.` : "";
        return notYet(`${facts?.conflicts === true ? "It conflicts with its base branch." : "GitHub hasn't said it's merged."}${unreviewed}`);
      },
    });

  // ---- asked for by the user ----------------------------------------------------------

  const hereSchema = z.object({ item: z.object({ type: z.string(), key: z.string() }), said: z.string().nullable().default(null) });
  const saidSchema = z.object({ done: z.string().optional(), refused: z.string().optional() });
  const reviewAgain = sequencer({
    name: "reviewAgain",
    description: "Review the pull request's latest commit once more, though it was reviewed already. Only when the user asks for another review. It uses up no round.",
    inputSchema: z.object({}).strict(),
  })
    .map(async (_input: unknown, ctx: BlockContext): Promise<ReviewTarget | null> => {
      const { item, said } = hereSchema.parse(ctx.session.state);
      const pr = pullRequestAt(item.key);
      // Another item's orchestrator can write here too, and only the user may ask for one.
      if (said === null || pr === undefined) return null;
      return { pr, goal: (await readWorkItem(ctx, type(), item.key))?.goal?.text ?? PULL_REQUEST_GOAL, again: true };
    })
    .stepIf((target: ReviewTarget | null) => target !== null, reviewing("pull-request-review-again", reviewers, github) as never)
    .map((answer: unknown): z.infer<typeof saidSchema> => {
      const came = reviewedSchema.safeParse(answer).data as Reviewed | undefined;
      if (came === undefined) return { refused: "Only the user can ask for another review, in a message of their own." };
      return "posted" in came ? { done: `It's on GitHub: ${came.posted}.` } : { refused: "nothing" in came ? `Nothing was posted: ${came.nothing}.` : came.failed };
    });

  // ---- the work itself ------------------------------------------------------------------

  const work = handler({
    name: "read-pull-request-work",
    inputSchema: workInputSchema,
    outputSchema: workOutputSchema,
    execute: async ({ key }, ctx) => {
      const at = pullRequestAt(key);
      if (at === undefined) return { failed: `"${key}" isn't a pull request on GitHub.` };
      const { diff, unlisted, head, base } = await readDiff(read, ctx, at);
      const checks = await checksOf(read, ctx, `/repos/${at.repository}`, head, base);
      return {
        work: [
          `Pull request: ${diff.title}`,
          diff.description,
          `Its checks: ${checks}`,
          ...diff.files.map(({ path, status, previousPath, patch }) => `--- ${path} (${status}${previousPath === null ? "" : `, was ${previousPath}`})\n${patch}`),
          ...(diff.omitted.length + unlisted === 0 ? [] : [`Left out, too large or with no text to read: ${[...diff.omitted, ...(unlisted === 0 ? [] : [`${unlisted} more`])].join(", ")}`]),
        ].join("\n\n"),
      };
    },
  });

  return {
    milestones: {
      ...(reviewed ? { [REVIEWED]: { act: review as never, judge: isReviewed, rounds: ROUNDS, afterRounds: afterReviews } } : {}),
      [CHECKS]: { judge: checksPassed },
      merged: { judge: isMerged },
    },
    work,
    tools: reviewed ? [reviewAgain as never] : [],
  };
}
