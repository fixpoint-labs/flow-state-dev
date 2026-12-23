/**
 * What an empty conversation says and offers, from what the page
 * read: the roster and the lab's context. No worker, file or project is named
 * here that wasn't read.
 */
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import type { AppContext } from "../../flows/lab-context.mts";
import { displayName, suggestionsOf, takesTasks } from "./roster";

/** The workers `worker` hands work to, by name: its declared delegates, from the roster as read, the ones plugins added last. */
export function delegatesOf(worker: RosterEntry, workers: readonly RosterEntry[], context: AppContext | undefined): RosterEntry[] {
  const declared = context?.delegates[worker.id];
  if (declared === undefined) return [];
  const others = workers.filter((w) => w.id !== worker.id);
  const delegates = declared === "all" ? others : others.filter((w) => declared.includes(w.id));
  const added = (w: RosterEntry) => context?.plugins[w.id] !== undefined;
  return [...delegates.filter((w) => !added(w)), ...delegates.filter(added)];
}

/** A plugin's folder name as the sidebar says it: "field-crew" as "Field Crew". */
const titleOf = (plugin: string) => plugin.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

/**
 * The open sidebar's split. A worker a plugin added is under that plugin, by
 * the plugin's name, whatever it hands on: the user's own team stays as they
 * made it however many plugins are on. The rest are split in two: workers with
 * no delegates of their own under Experts, and the ones with some in the team list. The rule is "declares
 * none", not "a lead names it" (`delegatesOf`): it moves every worker
 * that hands nothing on, a new hire included, whatever a lead's list says.
 * Nobody moves until some worker declares delegates, or nobody is read yet.
 */
export function sidebarGroups(everyone: readonly RosterEntry[], context: AppContext | undefined) {
  const from = context?.plugins ?? {};
  const names = [...new Set(everyone.flatMap((w) => from[w.id] ?? []))].sort();
  const plugins = names.map((plugin) => ({ plugin, title: titleOf(plugin), workers: everyone.filter((w) => from[w.id] === plugin) }));
  const workers = everyone.filter((w) => from[w.id] === undefined);
  const declared = context?.delegates;
  if (declared === undefined || !workers.some((w) => declared[w.id] !== undefined)) return { delegates: [], team: workers, plugins };
  return { delegates: workers.filter((w) => declared[w.id] === undefined), team: workers.filter((w) => declared[w.id] !== undefined), plugins };
}

/** A list as it is said aloud: "a", "a and b", "a, b and c". */
export function spoken(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The empty conversation's sentence: who the worker is, and who it hands work to when it has delegates. */
export function emptyLine(worker: RosterEntry, delegates: readonly RosterEntry[]): string {
  if (delegates.length === 0) return `Say hello to ${displayName(worker)}. This is your one conversation with it.${worker.description ? ` ${worker.description}` : ""}`;
  const talkers = delegates.filter((w) => !takesTasks(w)).map(displayName);
  const coders = delegates.filter(takesTasks).map(displayName);
  const parts = [
    ...(talkers.length > 0 ? [`asks ${spoken(talkers)}`] : []),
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
  const talker = delegates.find((w) => !takesTasks(w));
  const coder = delegates.find(takesTasks);
  if (delegates.length === 0) return ["What can you help me with?", "What have you worked on so far?"];
  return [
    "What can the team do for me?",
    ...(talker === undefined ? [] : [`Ask ${displayName(talker)} to look into something for me`]),
    ...(coder === undefined ? [] : [`Have ${displayName(coder)} make a small change in the working folder`]),
  ];
}
