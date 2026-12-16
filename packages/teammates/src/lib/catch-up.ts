/**
 * Catch me up: back after a while, with several teammates holding unread lines, one click asks
 * the lead (the worker that delegates to all) what they did, instead of opening each in turn. The
 * lead reads their conversations with its consult tool, which wakes none of them, so their lines
 * stay unread for you to open after.
 */
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { AppContext } from "../../flows/lab-context.mts";
import type { TeammateAttention } from "./attention";
import { spoken } from "./first-run";
import { displayName } from "./roster";

/** The fewest teammates with unread lines that the button shows for: one is quicker to open. */
export const CATCH_UP_FROM = 2;

/** The worker that runs the team's work: the one that delegates to all, else none. */
export function leadOf(context: AppContext | undefined): string | undefined {
  return Object.entries(context?.delegates ?? {}).find(([, delegates]) => delegates === "all")?.[0];
}

/** One teammate you are behind on, and how many of its lines you haven't seen. */
export type Behind = { readonly worker: RosterEntry; readonly unread: number };

/**
 * The teammates, other than `lead`, with lines you haven't seen, in the list's order. Contributors
 * count too: any teammate whose work you missed is one to be caught up on.
 */
export function behindOf(workers: readonly RosterEntry[], reports: Readonly<Record<string, TeammateAttention>>, lead: string): Behind[] {
  return workers.filter((w) => w.id !== lead).map((worker) => ({ worker, unread: reports[worker.id]?.unread ?? 0 })).filter((b) => b.unread > 0);
}

/**
 * What the lead is sent: each teammate by name with its unseen count, and what to do with them. What
 * you have seen is kept in this browser, not on the server, so the count is the boundary the lead
 * gets: the newest updates in each conversation are the ones you missed.
 */
export function catchUpText(behind: readonly Behind[]): string {
  const named = behind.map(({ worker, unread }) => `${displayName(worker)} (${unread} new ${unread === 1 ? "update" : "updates"})`);
  return `Catch me up: what have ${spoken(named)} done since I last looked? Read their conversations rather than messaging them. Only their newest updates are new to me, so cover those and skip what came before. Give me a few lines on each.`;
}
