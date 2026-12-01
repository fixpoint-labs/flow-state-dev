// FIX-3019.
/**
 * One task's work out of its run session, in rounds. A run session can hold
 * several tasks' work (a follow-up runs in the same session) and several
 * attempts of one task, so the task's items are the ones of its own requests
 * (the coding board's `requests`, else its current run's), never matched by
 * text. A keyed item takes the request of its latest write, so one a later
 * task wrote again is that task's.
 *
 * A round ends at its review stop, not at its request: a revise continues the
 * same request. The message the run wrote last before a stop, with no step
 * after it, is that round's report, which the stop's review carries (harness-manager's `reviewDetail`).
 * An earlier round's report is left out of the steps and drawn as one line
 * that unfolds to it; the latest round's is left out when the popup shows it
 * on top: the review waiting on you, or an ended task's result when the
 * message is that answer (a worker's output can differ from its last message).
 */
import type { OutputItem } from "@flow-state-dev/core/items";
import { reviewDetail, type CodingBoardTask, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { suspensionHoldId } from "@flow-state-dev/orchestration/inbox";
import { conversationLines, type RendererRegistry } from "@flow-state-dev/react";
import { plainLine, waitsFor } from "./task";

/** A review stop item, as the run session keeps it. */
type Stop = OutputItem & { data?: unknown; suspensionId?: string };

const isStop = (item: OutputItem): item is Stop => item.type === "suspension" && (item as { kind?: string }).kind === "review";
const isReply = (item: OutputItem) => item.type === "message" && (item as { role?: string }).role === "assistant";
const textOf = (item: OutputItem) => ((item as { content?: Array<{ text?: unknown }> }).content ?? []).map((part) => (typeof part.text === "string" ? part.text : "")).join("");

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

/**
 * The task's items split into rounds, each ending at its review stop. Items
 * after the last stop that hold no message (a landing after Accept) belong to
 * the round they follow.
 */
function roundsOf(items: readonly OutputItem[]): Array<{ items: OutputItem[]; stop?: Stop }> {
  const rounds: Array<{ items: OutputItem[]; stop?: Stop }> = [{ items: [] }];
  items.forEach((item, i) => {
    const round = rounds[rounds.length - 1]!;
    round.items.push(item);
    if (isStop(item)) round.stop ??= item;
    if (isStop(item) && i < items.length - 1) rounds.push({ items: [] });
  });
  const tail = rounds[rounds.length - 1]!;
  if (rounds.length > 1 && tail.stop === undefined && !tail.items.some(isReply)) {
    rounds.pop();
    rounds[rounds.length - 1]!.items.push(...tail.items);
  }
  return rounds;
}

/** An earlier round, drawn as one line after its steps: its number, its stop's id (the line goes after it), and its review. */
type EarlierRound = { n: number; stop: string; review: ReviewDetail };

/**
 * The task's items as its popup draws them: every item but each round's
 * report that is drawn elsewhere, and a line for each earlier round whose
 * stop carries a review. `top` says what the popup shows on top: `"result"`
 * (an ended task's `answer`, the latest round's report when that message is
 * it) or `"review"` (the review waiting on you, when the latest round ends at its stop).
 */
export function taskRounds(items: readonly OutputItem[], top: "result" | "review" | null, answer: string | null = null) {
  const rounds = roundsOf(items);
  const dropped = new Set<string>();
  const earlier: EarlierRound[] = [];
  rounds.forEach((round, i) => {
    const latest = i === rounds.length - 1;
    const before = round.stop === undefined ? round.items : round.items.slice(0, round.items.indexOf(round.stop));
    // The round's report is its final message: a reply with no step after it.
    const last = [...before].reverse().find((item) => isReply(item) || item.type === "tool_output" || item.type === "reasoning");
    const report = last !== undefined && isReply(last) ? last : undefined;
    const review = round.stop === undefined ? undefined : (reviewDetail(round.stop.data) ?? undefined);
    if (!latest) {
      if (review === undefined) return;
      if (report !== undefined) dropped.add(report.id);
      earlier.push({ n: i + 1, stop: round.stop!.id, review });
      return;
    }
    const onTop = top === "result" ? answer !== null && report !== undefined && echoes(textOf(report), answer) : top === "review" && round.stop !== undefined;
    if (report !== undefined && onTop) dropped.add(report.id);
  });
  return { items: items.filter((item) => !dropped.has(item.id)), earlier };
}

/**
 * A task's popup feed from its own items ({@link ownItems}): its lines, with each round's report left
 * out where {@link taskRounds} leaves it; each earlier round's line (`rounds`, drawn after `after` of
 * the lines); and its latest review stop's review, with as `reviewStop` the id the board's hold for it
 * has (`suspensionHoldId`) and as `reviewRequest` the request it stopped in.
 */
export function taskFeed(own: readonly OutputItem[], top: "result" | "review" | null, answer: string | null, renderers: RendererRegistry) {
  const stop = latestStop(own);
  const { items, earlier } = taskRounds(own, top, answer);
  const lines = conversationLines(items, [], { renderers });
  const at = new Map(items.map((item, i) => [item.id, i]));
  return {
    lines,
    rounds: earlier.map(({ n, stop: id, review }) => ({ n, review, after: lines.filter((line) => (at.get(line.id) ?? -1) <= (at.get(id) ?? -1)).length })),
    review: latestReview(own),
    reviewStop: stop?.suspensionId === undefined ? undefined : suspensionHoldId(stop.requestId, stop.suspensionId),
    reviewRequest: stop?.requestId,
  };
}

const latestStop = (own: readonly OutputItem[]) => [...own].reverse().find(isStop);

/** The review of a task's latest review stop, out of its own items: all a card needs of its run. */
export const latestReview = (own: readonly OutputItem[]): ReviewDetail | undefined => {
  const stop = latestStop(own);
  return stop === undefined ? undefined : (reviewDetail(stop.data) ?? undefined);
};

/** What a task's popup shows on top: an ended task's answer (`"result"`), the review waiting on you (`"review"`), or neither. */
export function topOf(task: CodingBoardTask | undefined, running: boolean): "result" | "review" | null {
  if (task === undefined) return null;
  return !running && task.detail?.answer != null ? "result" : waitsFor(task) === "review" ? "review" : null;
}
