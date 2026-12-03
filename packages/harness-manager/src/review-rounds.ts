// FIX-3028.
/**
 * A coding run's session items, read as review rounds, for a browser.
 *
 * With `reviewChanges` on, a run that made commits stops for review
 * (`suspendForUser({ kind: "review" })`), and a revise continues the same
 * request. So a round ends at its review stop, not at its request:
 * {@link reviewRounds} splits the items there and reads each stop as
 * {@link ReviewStop}: its item, the board's hold id for it, the request it
 * stopped in, and its review ({@link reviewDetail}). Pure, and browser-safe:
 * the items come from the caller's session feed.
 *
 * {@link readReviewStops} reads a run session's stops once, for a screen that
 * shows a stop without following the session: a card in a list of waiting
 * tasks, where a stream each would use up the browser's connections.
 */
import { readSessionTail, type SessionItemsSource } from "@flow-state-dev/client";
import { isSuspensionItem, type OutputItem, type SuspensionItem } from "@flow-state-dev/core/items";
import { suspensionHoldId } from "@flow-state-dev/orchestration/inbox";
import { reviewDetail, type ReviewDetail } from "./review-detail";

/** One review stop of a run. */
export interface ReviewStop {
  /** The stop's suspension item. */
  item: SuspensionItem;
  /** The board's hold id for the stop (`suspensionHoldId`): one per round, which is how an answer names the round on screen. */
  holdId: string;
  /** The request the run stopped in. */
  requestId: string;
  /** The stop's review, or `null` when its data isn't a review's. */
  review: ReviewDetail | null;
}

/** One round of a run. */
export interface ReviewRound {
  /** Its items in order, its stop among them. Items folded in after Accept (a landing) follow the stop, so the stop is not always last. */
  items: OutputItem[];
  /** Its stop, or `null` while the round has not stopped. */
  stop: ReviewStop | null;
}

const isStop = (item: OutputItem): item is SuspensionItem => isSuspensionItem(item) && item.kind === "review";
const isReply = (item: OutputItem) => item.type === "message" && (item as { role?: string }).role === "assistant";

function stopOf(item: SuspensionItem): ReviewStop {
  return { item, holdId: suspensionHoldId(item.requestId, item.suspensionId), requestId: item.requestId, review: reviewDetail(item.data) };
}

/**
 * The items split into rounds, each ending at its review stop, in order.
 * Items after the last stop that hold no message (a landing after Accept)
 * belong to the round they follow. No items, no rounds.
 */
export function reviewRounds(items: readonly OutputItem[]): ReviewRound[] {
  const rounds: ReviewRound[] = [];
  let open: OutputItem[] = [];
  for (const item of items) {
    open.push(item);
    if (isStop(item)) {
      rounds.push({ items: open, stop: stopOf(item) });
      open = [];
    }
  }
  if (open.length === 0) return rounds;
  const last = rounds[rounds.length - 1];
  if (last !== undefined && !open.some(isReply)) last.items.push(...open);
  else rounds.push({ items: open, stop: null });
  return rounds;
}

/** The latest review stop: a run sent back for changes stops again, and the latest wins. Undefined before the first. */
export function latestReviewStop(items: readonly OutputItem[]): ReviewStop | undefined {
  const item = [...items].reverse().find(isStop);
  return item === undefined ? undefined : stopOf(item);
}

/** The one session read {@link readReviewStops} makes: any `Client` from `@flow-state-dev/client` fits. */
export type ReviewStopsClient = { sessions: SessionItemsSource };

/**
 * Run session `runSessionId`'s review stops, oldest first, read once: the
 * session's newest stops (`readSessionTail`, its suspension items alone), with
 * no stream. Read it again when the task's hold changes; the board says so.
 *
 * A read that fails throws the client's own error unchanged; the caller words
 * it for its own screen, as for `readRecordedWork`.
 *
 * ```ts
 * const stops = await readReviewStops(client, task.run.sessionId);
 * const review = stops.at(-1)?.review; // the latest stop's, when the session ran one task
 * ```
 */
export async function readReviewStops(client: ReviewStopsClient, runSessionId: string): Promise<ReviewStop[]> {
  const read = await readSessionTail(client.sessions, runSessionId, { itemTypes: ["suspension"] });
  return read.items.filter(isStop).map(stopOf);
}
