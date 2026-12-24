/**
 * The roster as the screen draws it: workforce's own rows (`RosterEntry`,
 * from its roster view), and what each screen works out from one where it
 * draws it, its name, its role, whether it takes coding tasks, and the
 * settings its file shows. Writes go through workforce's client
 * (`useWorkforce`), over the app's one client.
 */
import { CODER_FLOW } from "@flow-state-dev/harness-manager/browser";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { useAppClient } from "../app/provider";

/** The name the user reads: its own, else its id's last part. */
export const displayName = (w: RosterEntry): string => w.name ?? w.id.slice(w.id.lastIndexOf(".") + 1);

/** The short role beside a name: the worker id's last segment, with separators read as words. */
const roleWord = (w: RosterEntry): string => w.id.slice(w.id.lastIndexOf(".") + 1).replace(/[-_]+/g, " ");

const labelKey = (s: string) => s.trim().toLowerCase().replace(/[-_\s]+/g, " ");

/**
 * The role label beside a name in the list under `heading`: the id-derived role, without the
 * heading's words when it starts with them (`artifacts-maker` under *Artifacts* is "maker").
 * `undefined` when what is left is the same words as the display name.
 */
export function roleLabel(w: RosterEntry, heading: string): string | undefined {
  const role = roleWord(w);
  const under = `${labelKey(heading)} `;
  const label = labelKey(role).startsWith(under) ? labelKey(role).slice(under.length) : role;
  return [labelKey(role), labelKey(label)].includes(labelKey(displayName(w))) ? undefined : label;
}

/** A worker you talk to here, so it is listed and has a conversation: any but one whose `userSession` is `none`. */
export const isTeammate = (w: RosterEntry): boolean => w.userSession !== "none";

/** Coding tasks run on it. It words coding; who is listed is `isTeammate`. */
export const takesTasks = (w: RosterEntry): boolean => w.flow === CODER_FLOW;

/** The lead's worker id on the built-in team: a reserved name, which no folder or plugin can claim. */
const LEAD_WORKER = "teammates.chief-of-staff";

/** The roster with the lead first and the rest in the order read: the page opens on the first teammate. */
export const leadFirst = (roster: readonly RosterEntry[]): RosterEntry[] => [
  ...roster.filter((w) => w.id === LEAD_WORKER),
  ...roster.filter((w) => w.id !== LEAD_WORKER),
];

/** A setting its file shows on its row (`icon`, `color`, a coding worker's `harness`), when it is a string. */
export function settingOf(worker: RosterEntry, key: string): string | undefined {
  const value = worker.settings[key];
  return typeof value === "string" ? value : undefined;
}

/** Whether its flow shows the setting `key`. A form offers no other: a save its flow refuses writes nothing. */
export const takesSetting = (worker: RosterEntry, key: string): boolean => worker.shownSettings.includes(key);

/** The lines its file suggests for an empty conversation (`suggestions`, at most three, checked when the file loads). */
export function suggestionsOf(worker: RosterEntry): string[] {
  const value = worker.settings.suggestions;
  return Array.isArray(value) ? value.filter((line): line is string => typeof line === "string") : [];
}

/** Workforce's client over the app's one client, the one a conversation sends and stops through: hire, edit, reset and fire, and the roster's own watch. */
export const useWorkforce = () => useAppClient().workforce;
