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
export const roleWord = (w: RosterEntry): string => w.id.slice(w.id.lastIndexOf(".") + 1).replace(/[-_]+/g, " ");

const labelKey = (s: string) => s.trim().toLowerCase().replace(/[-_\s]+/g, " ");

/** The id-derived role label when it is not the same words as the display name. */
export const showRoleLabel = (w: RosterEntry): boolean => labelKey(roleWord(w)) !== labelKey(displayName(w));

/** Coding tasks run on it: it is not a teammate, so it is off the list and has no conversation. */
export const takesTasks = (w: RosterEntry): boolean => w.flow === CODER_FLOW;

/** A setting its file shows on its row (`icon`, `color`, a coding worker's `harness`), when it is a string. */
export function settingOf(worker: RosterEntry, key: string): string | undefined {
  const value = worker.settings[key];
  return typeof value === "string" ? value : undefined;
}

/** The first asks its file offers an empty conversation (`starters`): its non-empty strings, at most three. */
export function startersOf(worker: RosterEntry): string[] {
  const value = worker.settings.starters;
  return Array.isArray(value) ? value.filter((line): line is string => typeof line === "string" && line.trim() !== "").slice(0, 3) : [];
}

/** Workforce's client over the app's one client, the one a conversation sends and stops through: hire, edit, reset and fire, and the roster's own watch. */
export const useWorkforce = () => useAppClient().workforce;
