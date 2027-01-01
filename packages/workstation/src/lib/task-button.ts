// FIX-3461.
/**
 * The one button on a task's sheet: the task and the words typed in, what the
 * button says and does out. Every state goes through {@link taskButton}, and
 * nothing else on the sheet offers a way to finish a task.
 *
 * What the task waits on decides, first match first: a hold for you, then its
 * open pull request, then a run that stopped partway, else the run itself. So
 * an open pull request never hides a question, or work its place refused.
 */
import { waitsForRelease } from "@flow-state-dev/orchestration/tasks";
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { landLabel, type ReviewAnswer } from "@flow-state-dev/ui/components/review-hold.tsx";
import { pullRequestsOf } from "./pull-requests";
import { holdOf, plainLine, startsOnYes, taskStatus, waitsFor, waitsOnPullRequest } from "./task";

/** What a press does; the words typed go with it wherever it takes any. */
export type TaskPress =
  /** Words for the run: they join the task's brief. */
  | { do: "steer" }
  /** Words that answer its question. */
  | { do: "answer" }
  /** A yes or a no to what it asks to do. */
  | { do: "decide"; approved: boolean }
  /** A verdict on the review it waits on. */
  | { do: "verdict"; answer: ReviewAnswer }
  /** Open its pull request; nothing is sent. */
  | { do: "open"; url: string | null }
  /** Start a task that is held until you let it. */
  | { do: "start" }
  /** Run it again, as the same task. The board takes words for an ended task only once it is open again, for an open one before. */
  | { do: "retry"; words: "before" | "after" };

/** One button: what it says and what a press does. `off` while there is nothing for it to send. */
export interface TaskButton {
  label: string;
  press: TaskPress;
  off?: boolean;
}

/** The foot of a task's sheet. */
export interface TaskFootState {
  /** The box's placeholder; `null` for no box. */
  box: string | null;
  /** The button; `null` for none. */
  button: TaskButton | null;
  /** The one other choice: beside a push the button tries, leave the work on its branch; beside a yes, the no. */
  other?: TaskButton;
  /** What the button does, or why there is none, in a line. */
  hint?: string;
}

/** What went wrong at the place a review's work was to go, for the screen's place line; `null` when nothing did. */
export function placeRefusal(task: Pick<CodingBoardTask, "destination">, review: ReviewDetail | undefined): string | null {
  if (review === undefined || review.pullRequest?.state === "merged") return null;
  const onto = review.openPullRequest ?? null;
  if (review.openPullRequestTip === "diverged" && onto !== null) return `Nothing was pushed to PR #${onto.number}: its branch has commits this work doesn't.`;
  if (review.landFailed?.land === "pull-request") return review.landFailed.message;
  if (onto === null && canPush(review) && task.destination?.landOn === "pull-request") return "No pull request was opened: GitHub couldn't say whether one is already open from this branch.";
  return null;
}

const canPush = (review: ReviewDetail): boolean => (review.lands ?? []).includes("pull-request");

/** Accept the work and end the task, whatever pull request it was filed to: its branch stays as it is. */
const KEEP: ReviewAnswer = { verdict: "accepted", close: true };
const keepOnBranch: TaskButton = { label: "Keep it on its branch", press: { do: "verdict", answer: KEEP } };

/** What a review's button does with an empty box. */
function finishReview(task: Pick<CodingBoardTask, "destination">, review: ReviewDetail | undefined): Pick<TaskFootState, "button" | "other" | "hint"> {
  // A review nobody can read here still takes a yes, one that ends the task only where no pull request could be waiting.
  if (review === undefined) return { button: { label: "Accept", press: { do: "verdict", answer: task.destination?.landOn === "local-branch" ? KEEP : { verdict: "accepted" } } } };
  const onto = review.openPullRequest ?? null;
  const push: ReviewAnswer = { verdict: "accepted", land: "pull-request" };
  const refusal = placeRefusal(task, review);
  if (refusal !== null) {
    // Pushing the same commits again can't work once the pull request has others, or takes no push at all: the coder has to act.
    const words =
      review.openPullRequestTip === "diverged"
        ? `Pull request #${onto?.number} has new commits on its branch. Bring them in, then finish.`
        : `The work couldn't go to its pull request: ${refusal} Fix what stopped it, then finish.`;
    const answer: ReviewAnswer = canPush(review) && review.openPullRequestTip !== "diverged" ? push : { verdict: "revise", words };
    return { button: { label: "Try again", press: { do: "verdict", answer } }, other: keepOnBranch };
  }
  if (onto !== null && canPush(review)) return { button: { label: landLabel("pull-request", onto), press: { do: "verdict", answer: push } }, other: keepOnBranch };
  // Its pull request takes no push from here: it holds the work already, or is open from another branch. The task waits for its merge.
  // One recorded on a branch the run switched to may be all there is to name.
  const on = review.pullRequest ?? onto ?? (review.awaitsPullRequests === true ? (review.pullRequests?.at(-1) ?? null) : null);
  if (on !== null && review.pullRequest?.state !== "merged" && review.pullRequest?.state !== "closed" && task.destination?.landOn !== "local-branch") {
    return {
      button: { label: "Accept", press: { do: "verdict", answer: { verdict: "accepted" } } },
      ...(review.awaitsPullRequests === true ? { hint: `The task then waits for PR #${on.number} to merge.` } : {}),
    };
  }
  return { button: { label: "Accept", press: { do: "verdict", answer: KEEP } }, hint: "Ends the task. The branch stays as it is, and nothing is merged." };
}

/**
 * The foot for `task` with `words` in its box. `review` is the run's review
 * once it is on screen, `loading` while it is read (no verdict on work nobody
 * has seen), and `stuck` whether its run stopped partway (`isStuck`).
 */
export function taskButton(
  task: CodingBoardTask,
  { words, review, loading = false, stuck = false }: { words: string; review?: ReviewDetail; loading?: boolean; stuck?: boolean },
): TaskFootState {
  const typed = words.trim() !== "";
  const status = taskStatus(task);
  if (status === "done") return { box: null, button: null };
  if (status !== "running") return { box: "What it should do differently", button: { label: "Try again", press: { do: "retry", words: "after" } } };
  const hold = holdOf(task);
  const mayStart = startsOnYes(task);
  if (mayStart && hold!.unanswerable !== null) return { box: null, button: null, hint: hold!.unanswerable };
  if (mayStart || waitsForRelease(task)) return { box: null, button: { label: "Let it start", press: { do: "start" } }, hint: "It starts once you say so. Stop is the no." };

  const asked = waitsFor(task);
  if (hold !== undefined && asked !== "other") {
    if (hold.unanswerable !== null) return { box: null, button: null, hint: hold.unanswerable };
    if (asked === "question") return { box: "Your answer", button: { label: "Answer", press: { do: "answer" }, off: !typed } };
    if (asked === "approval") return { box: null, button: { label: "Approve", press: { do: "decide", approved: true } }, other: { label: "Don't", press: { do: "decide", approved: false } } };
    const box = "Ask for changes";
    const revise: TaskButton = { label: "Ask for changes", press: { do: "verdict", answer: { verdict: "revise", words: words.trim() } } };
    if (loading) return { box, button: { ...(typed ? revise : { label: "Accept", press: { do: "verdict", answer: KEEP } as const }), off: true }, hint: "Loading the review…" };
    // Typed words are asked for, never lost to the other choice.
    return typed ? { box, button: revise } : { box, ...finishReview(task, review) };
  }
  // A stop this screen has no answer for: what it asks shows, and words still reach the run.
  const hint = hold === undefined ? undefined : `${plainLine(hold.ask.prompt)} Workstation can't answer this kind of wait yet.`;
  if (waitsOnPullRequest(task)) {
    const pr = pullRequestsOf(task)[0] ?? null;
    const box = "Ask for changes on this pull request";
    if (typed) return { box, button: { label: "Ask for changes", press: { do: "steer" } } };
    return { box, button: { label: pr === null ? "View pull request" : `View PR #${pr.number}`, press: { do: "open", url: pr?.url ?? null }, off: pr?.url == null } };
  }
  if (stuck) return { box: "What it should do differently", button: { label: "Try again", press: { do: "retry", words: "before" } } };
  return { box: "What to do differently, or what else it should know", button: { label: "Send", press: { do: "steer" }, off: !typed }, ...(hint === undefined ? {} : { hint }) };
}
