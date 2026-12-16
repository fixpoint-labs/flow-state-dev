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

/** The teammates, other than `lead`, with lines you haven't seen, in the list's order. */
export function behindOf(workers: readonly RosterEntry[], reports: Readonly<Record<string, TeammateAttention>>, lead: string): RosterEntry[] {
  return workers.filter((w) => w.id !== lead && (reports[w.id]?.unread ?? 0) > 0);
}

/** What the lead is sent: the teammates by name, and what to do with them. */
export function catchUpText(behind: readonly RosterEntry[]): string {
  return `Catch me up: what have ${spoken(behind.map(displayName))} done since I last looked? Read their conversations rather than messaging them, and give me a few lines on each.`;
}
