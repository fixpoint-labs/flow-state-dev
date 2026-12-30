/**
 * What the two rails remember, in this browser: the teammates pinned to the left rail and its other
 * items, each in the user's order, the sidebar the left rail has open, and whether the right panel is folded on a wide window. Each is one `localStorage` key,
 * as the sidebar's other remembered choices are; a blocked store keeps the choice until reload.
 */
import { useCallback, useMemo, useState } from "react";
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
 * The teammates pinned to the rail, in rail order, a toggle that pins or unpins one, and `move`,
 * which puts one in another's place. The lead is always pinned. Pins are worker
 * ids; the rail draws only the ones still on the roster.
 */
export function useRailPins(): { pins: readonly string[]; toggle: (worker: string) => void; move: (worker: string, place: string) => void } {
  const [stored, change] = useStoredIds(PINS);
  const pins = useMemo(() => withLead(stored), [stored]);
  const toggle = useCallback((worker: string) => change((before) => (before.includes(worker) ? before.filter((id) => id !== worker) : [...before, worker])), [change]);
  const move = useCallback((worker: string, place: string) => change((before) => moved(withLead(before), worker, withLead(before).indexOf(place))), [change]);
  return { pins, toggle, move };
}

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
