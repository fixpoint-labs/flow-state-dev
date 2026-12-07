/**
 * Workforce's delivery wiring for a conversation's boards: the board's own
 * delivery (`./conversation-board/delivery`: the pass, the notice entry, the
 * address, the midway question) with Workforce's `onUndeliverable`, which
 * reports an ending no conversation hears (`./error-reporter/undeliverable`).
 *
 * The board's ledgers are declared once, statically, so they take their
 * delivery from here; the board itself imports neither the reporter nor
 * subscriptions. What it does when a task settles is filled on
 * `orchestration.taskSettled` by the kit.
 */
import type { DeclaredDelivery } from "@flow-state-dev/orchestration/tasks";
import { conversationDelivery } from "./conversation-board/delivery";
import { reportUndeliverable } from "./error-reporter/undeliverable";

/** The delivery for the board whose notices name `ledgerId`. */
export function boardDelivery(ledgerId: string): DeclaredDelivery {
  return { ...conversationDelivery(), onUndeliverable: reportUndeliverable(ledgerId) };
}
