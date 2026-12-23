/**
 * What an empty conversation says and offers, from what the page
 * read: the roster and the lab's context. No worker, file or project is named
 * here that wasn't read.
 */
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { AppContext } from "../../flows/lab-context.mts";
import { displayName, isTeammate, settingOf, suggestionsOf, takesTasks } from "./roster";

/**
 * The open sidebar's split: workers with no delegates of their own under
 * Experts, and the ones with some in the team list. The rule is "declares
 * none", not "a lead names it": it moves every worker
 * that hands nothing on, a new hire included, whatever a lead's list says.
 * Nobody moves until some worker declares delegates, or nobody is read yet.
 */
export function sidebarGroups(workers: readonly RosterEntry[], context: AppContext | undefined): { delegates: RosterEntry[]; team: RosterEntry[] } {
  const declared = context?.delegates;
  if (declared === undefined || !workers.some((w) => declared[w.id] !== undefined)) return { delegates: [], team: [...workers] };
  return { delegates: workers.filter((w) => declared[w.id] === undefined), team: workers.filter((w) => declared[w.id] !== undefined) };
}

/** A list as it is said aloud: "a", "a and b", "a, b and c". */
function spoken(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The empty conversation's sentence: who the worker is, and who it hands work to when it has delegates. */
export function emptyLine(worker: RosterEntry, delegates: readonly RosterEntry[]): string {
  if (delegates.length === 0) return `Say hello to ${displayName(worker)}. This is your one conversation with it.${worker.description ? ` ${worker.description}` : ""}`;
  const talkers = delegates.filter(isTeammate).map(displayName);
  // A coder is off the list of teammates too, and has its own words below.
  const background = delegates.filter((w) => !isTeammate(w) && !takesTasks(w)).map(displayName);
  const coders = delegates.filter(takesTasks).map(displayName);
  const parts = [
    ...(talkers.length > 0 ? [`asks ${spoken(talkers)}`] : []),
    ...(background.length > 0 ? [`hands tasks to ${spoken(background)}`] : []),
    ...(coders.length > 0 ? [`starts coding tasks on ${spoken(coders)}`] : []),
  ];
  return `${displayName(worker)} runs the work with you: it ${spoken(parts)}. This is your one conversation with it.`;
}

/**
 * Lines the empty conversation offers; a click puts one in the composer and nothing is sent.
 * The worker's own when its file sets `suggestions`, so each teammate shows what it is good at, in
 * place of the lines from who it hands work to; otherwise those, or two that fit anyone.
 */
export function starterLines(worker: RosterEntry, delegates: readonly RosterEntry[]): string[] {
  const own = suggestionsOf(worker);
  if (own.length > 0) return own;
  const talker = delegates.find(isTeammate);
  const coders = delegates.filter(takesTasks);
  // A coder is named only when it is the one a task would go to; otherwise the teammate says which.
  const coder = coders.find((w) => w.id === settingOf(worker, "preferredCoder")) ?? (coders.length === 1 ? coders[0] : undefined);
  if (delegates.length === 0) return ["What can you help me with?", "What have you worked on so far?"];
  return [
    "What can the team do for me?",
    ...(talker === undefined ? [] : [`Ask ${displayName(talker)} to look into something for me`]),
    ...(coders.length === 0 ? [] : [coder === undefined ? "Make a small change in the working folder" : `Have ${displayName(coder)} make a small change in the working folder`]),
  ];
}
