// FIX-3019.
/**
 * One task's work out of its run session, in rounds. A run session can hold
 * several tasks' work (a follow-up runs in the same session) and several
 * attempts of one task, so the task's items are the ones of its own requests
 * (the coding board's `requests`, else its current run's), never matched by
 * text. A keyed item takes the request of its latest write, so one a later
 * task wrote again is that task's.
 *
 * A round ends at its review stop (harness-manager's `reviewRounds`). The
 * message the run wrote last before a stop, with no step after it, is that
 * round's report, which the stop's review carries.
 * An earlier round's report is left out of the steps and drawn as one line
 * that unfolds to it; the latest round's is left out when the popup shows it
 * on top: the review waiting on you, or an ended task's result when the
 * message is that answer (a worker's output can differ from its last message).
 *
 * Beside the rounds: whether a run session's history is read yet (`historyRead`) and can be drawn (`workRead`),
 * and the call a run is in now (`inFlightOf`).
 */
import type { MessageItem, OutputItem } from "@flow-state-dev/core/items";
import { latestReviewStop, reviewRounds, type CodingBoardTask, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { conversationLines, type RendererRegistry } from "@flow-state-dev/react";
import { toolInFlight } from "@flow-state-dev/ui/components/working-status.ts";
import { holdOf, plainLine, waitsFor, waitsOnPullRequest } from "./task";

const isReply = (item: OutputItem): item is MessageItem => item.type === "message" && item.role === "assistant";
const textOf = (item: MessageItem) => item.content.map((part) => ("text" in part ? part.text : "")).join("");

/**
 * Whether a message is the stored answer, plain: equal, or, when both are long enough for a window to
 * mean something, the same first or last 80 characters, so a cut or extended copy still is.
 */
function echoes(text: string, answer: string): boolean {
  const [a, b] = [plainLine(text), plainLine(answer)];
  if (a.length < ECHO_WINDOW || b.length < ECHO_WINDOW) return a !== "" && a === b;
  return a.slice(0, ECHO_WINDOW) === b.slice(0, ECHO_WINDOW) || a.slice(-ECHO_WINDOW) === b.slice(-ECHO_WINDOW);
}
const ECHO_WINDOW = 80;

/** The task's own items of its run session: those of `requests`, in the session's order. */
export function ownItems(items: readonly OutputItem[], requests: readonly string[]): OutputItem[] {
  const own = new Set(requests);
  return items.filter((item) => own.has(item.requestId));
}

/** An earlier round, drawn as one line after its steps: its number, its stop's id (the line goes after it), and its review. */
type EarlierRound = { n: number; stop: string; review: ReviewDetail };

/**
 * The task's items as its popup draws them: every item but each round's
 * report that is drawn elsewhere, and a line for each earlier round whose
 * stop carries a review. Rounds are harness-manager's `reviewRounds`. `top`
 * says what the popup shows on top: `"result"` (an ended task's `answer`, the
 * latest round's report when that message is it) or `"review"` (the review
 * waiting on you, when the latest round ends at its stop).
 */
export function taskRounds(items: readonly OutputItem[], top: "result" | "review" | null, answer: string | null = null) {
  const rounds = reviewRounds(items);
  const dropped = new Set<string>();
  const earlier: EarlierRound[] = [];
  rounds.forEach(({ items: own, stop }, i) => {
    const before = stop === null ? own : own.slice(0, own.indexOf(stop.item));
    // The round's report is its final message: a reply with no step after it.
    const last = [...before].reverse().find((item) => isReply(item) || item.type === "tool_output" || item.type === "reasoning");
    const report = last !== undefined && isReply(last) ? last : undefined;
    if (i < rounds.length - 1) {
      if (stop?.review == null) return;
      if (report !== undefined) dropped.add(report.id);
      earlier.push({ n: i + 1, stop: stop.item.id, review: stop.review });
      return;
    }
    const onTop = top === "result" ? answer !== null && report !== undefined && echoes(textOf(report), answer) : top === "review" && stop !== null;
    if (report !== undefined && onTop) dropped.add(report.id);
  });
  return { items: items.filter((item) => !dropped.has(item.id)), earlier };
}

/**
 * A task's popup feed from its own items ({@link ownItems}): its lines, with each round's report left
 * out where {@link taskRounds} leaves it; each earlier round's line (`rounds`, drawn after `after` of
 * the lines); and its latest review stop's review, with as `reviewStop` the id the board's hold for it has.
 */
export function taskFeed(own: readonly OutputItem[], top: "result" | "review" | null, answer: string | null, renderers: RendererRegistry) {
  const stop = latestReviewStop(own);
  const { items, earlier } = taskRounds(own, top, answer);
  const lines = conversationLines(items, [], { renderers });
  const at = new Map(items.map((item, i) => [item.id, i]));
  return {
    lines,
    rounds: earlier.map(({ n, stop: id, review }) => ({ n, review, after: lines.filter((line) => (at.get(line.id) ?? -1) <= (at.get(id) ?? -1)).length })),
    review: stop?.review ?? undefined,
    reviewStop: stop?.holdId,
  };
}

/** What a task's popup shows on top: an ended task's answer, or what a task that waits on its pull request came back with (`"result"`), the review waiting on you (`"review"`), or neither. */
export function topOf(task: CodingBoardTask | undefined, running: boolean): "result" | "review" | null {
  if (task === undefined) return null;
  if (waitsFor(task) === "review") return "review";
  return (!running && task.detail?.answer != null) || (waitsOnPullRequest(task) && task.result?.answer != null) ? "result" : null;
}

/**
 * Whether a run session's history is read, as `useSessionFeed` holds it: its items landed (not the ones `kept` from
 * before this screen), or the feed gave up (`stopped`), so what was read is all there is. Until then "no review in it" isn't known: a screen draws the
 * review's place, never the hold's prompt.
 */
export function historyRead(feed: { items: readonly unknown[] | undefined; state: string; kept: boolean } | undefined): boolean {
  return (feed?.items !== undefined && !feed.kept) || feed?.state === "stopped";
}

/**
 * Whether a task's work can be drawn. `loaded` once its run session's history is read ({@link historyRead}), or what this
 * page showed of it before is enough: it holds steps, and the review the task waits on, when it waits on one. `failing`
 * while that read fails and is tried again.
 */
export function workRead(
  feed: { items: readonly unknown[] | undefined; state: string; kept: boolean; error: unknown } | undefined,
  { lines, reviewStop }: { lines: readonly unknown[]; reviewStop: string | undefined },
  task: CodingBoardTask | undefined,
): { loaded: boolean; failing: boolean } {
  const enough = feed?.kept === true && lines.length > 0 && (task === undefined || waitsFor(task) !== "review" || reviewStop === holdOf(task)?.id);
  return { loaded: task?.run?.sessionId == null || historyRead(feed) || enough, failing: feed?.error != null };
}

/** A board read's rows for the popup of `taskId`. Rows from before it opened (`kept`) can show the task, never say that it is gone. */
export function tasksWith({ value, kept }: { value: CodingBoardTask[] | undefined; kept: boolean }, taskId: string): CodingBoardTask[] | undefined {
  return kept && value?.some((task) => task.id === taskId) !== true ? undefined : value;
}

/**
 * The call a run is in now: the request's own stream, which sends a call as it
 * starts, and the session feed, whose finished copy of a call wins. The feed's
 * own candidates are the run request's only: a reused session keeps the call a
 * crashed earlier request left half-done for good.
 */
export function inFlightOf(streamed: readonly OutputItem[], fed: readonly OutputItem[], requestId: string | null) {
  const finished = new Set(fed.filter((item) => item.status !== "in_progress").map((item) => item.id));
  return toolInFlight(streamed.filter((item) => !finished.has(item.id))) ?? toolInFlight(fed.filter((item) => item.requestId === requestId));
}
