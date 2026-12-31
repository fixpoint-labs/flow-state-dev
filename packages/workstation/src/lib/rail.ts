/**
 * What the two rails remember, in this browser: the teammates and sessions pinned to the left rail and its other
 * items, each in the user's order, the sidebar the left rail has open, and whether the right panel is folded on a wide window. Each is one `localStorage` key,
 * as the sidebar's other remembered choices are; a blocked store keeps the choice until reload.
 */
import { useCallback, useMemo, useState } from "react";
import type { ListedWorkerSession, RosterEntry } from "@flow-state-dev/workforce/browser";
import { useFoldable } from "./foldable";
import { moved } from "./moved";
import { LEAD_WORKER, type TeammateListKey } from "./roster";
import { readStored, writeStored } from "./stored";

const PINS = "workstation.railPins";
const ORDER = "workstation.railOrder";
const SIDEBAR = "workstation.openSidebar";

/** The default sidebar: *Direct Reports*, with every plugin's section under it. */
export const DEFAULT_SIDEBAR: TeammateListKey = "direct-reports";
/** The other list of teammates. */
export const SESSIONS_SIDEBAR: TeammateListKey = "sessions";

/** The ids kept under `key`; none when it holds no list of them. */
function storedIds(key: string): string[] {
  try {
    const parsed = JSON.parse(readStored(key) ?? "null") as unknown;
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : [];
  } catch {
    return [];
  }
}

/** A list of ids kept under `key`, and how to change it. */
function useStoredIds(key: string): [readonly string[], (change: (before: readonly string[]) => readonly string[]) => void] {
  const [ids, setIds] = useState<readonly string[]>(() => storedIds(key));
  const change = useCallback((next: (before: readonly string[]) => readonly string[]) => {
    setIds((before) => {
      const after = next(before);
      writeStored(key, JSON.stringify(after));
      return after;
    });
  }, [key]);
  return [ids, change];
}

/** The pins with the lead among them: first until the user moves it. */
const withLead = (pins: readonly string[]) => (pins.includes(LEAD_WORKER) ? pins : [LEAD_WORKER, ...pins]);

/**
 * What is pinned to the rail, in rail order, a toggle that pins or unpins one, and `move`,
 * which puts one in another's place. A pin is a teammate, by worker id, or one of its sessions beside
 * the main one, by session id. The lead is always pinned. The rail draws only the ones still there (`railPins`).
 */
export function useRailPins(): { pins: readonly string[]; toggle: (pin: string) => void; move: (pin: string, place: string) => void } {
  const [stored, change] = useStoredIds(PINS);
  const pins = useMemo(() => withLead(stored), [stored]);
  const toggle = useCallback((pin: string) => change((before) => (before.includes(pin) ? before.filter((id) => id !== pin) : [...before, pin])), [change]);
  const move = useCallback((pin: string, place: string) => change((before) => moved(withLead(before), pin, withLead(before).indexOf(place))), [change]);
  return { pins, toggle, move };
}

/** One pin on the rail: a teammate, or `session`, one of its sessions. */
export type RailPin = { readonly id: string; readonly worker: RosterEntry; readonly session?: ListedWorkerSession };

/** `pins` as the rail draws them, from the teammates and the sessions `listed` with each: a teammate who left and a closed session keep their place and aren't drawn. */
export const railPins = (pins: readonly string[], workers: readonly RosterEntry[], listed: Readonly<Record<string, readonly ListedWorkerSession[]>>): RailPin[] =>
  pins.flatMap((id): RailPin[] => {
    for (const worker of workers) {
      if (worker.id === id) return [{ id, worker }];
      const session = listed[worker.id]?.find((s) => s.id === id);
      if (session !== undefined) return session.closed ? [] : [{ id, worker, session }];
    }
    return [];
  });

/** `ids` in the kept order, the ones it doesn't name after the ones it does. */
export const inKeptOrder = (ids: readonly string[], kept: readonly string[]): string[] => [...kept.filter((id) => ids.includes(id)), ...ids.filter((id) => !kept.includes(id))];

/**
 * The order the user put the rail's tabs in, by tab id, and `move`, which puts one in another's
 * place among `ids`, the tabs now. A kept id with no tab now (its plugin is off) keeps its place.
 */
export function useRailOrder(): { order: readonly string[]; move: (ids: readonly string[], tab: string, place: string) => void } {
  const [order, change] = useStoredIds(ORDER);
  const move = useCallback((ids: readonly string[], tab: string, place: string) => change((before) => {
    const all = [...before, ...ids.filter((id) => !before.includes(id))];
    return moved(all, tab, all.indexOf(place));
  }), [change]);
  return { order, move };
}

/** The sidebar the list panel shows, {@link DEFAULT_SIDEBAR} until another is picked on the rail, and how to pick one. */
export function useOpenSidebar(): [string, (sidebar: string) => void] {
  const [open, setOpen] = useState(() => readStored(SIDEBAR) ?? DEFAULT_SIDEBAR);
  const choose = useCallback((next: string) => {
    setOpen(next);
    writeStored(SIDEBAR, next);
  }, []);
  return [open, choose];
}

/**
 * Below this width the right panel gives up its column: its rail stays, and the panel opens over the
 * conversation from it, so a tablet or a phone keeps the conversation (the panel alone is wider than a phone).
 */
export const PANEL_NARROW_QUERY = "(max-width: 1279px)";

/**
 * Whether the right panel is folded to its rail, whether the window is `narrow` (an open panel lies over the
 * conversation rather than taking a column), and `setFolded` ({@link useFoldable}): a phone opens on the conversation.
 */
export const usePanelFolded = () => useFoldable(PANEL_NARROW_QUERY, "workstation.panelFolded", "folded");
