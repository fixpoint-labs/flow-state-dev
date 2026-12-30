/**
 * What the two rails remember, in this browser: the teammates pinned to the left rail, the
 * sidebar the left rail has open, and whether the right panel is folded on a wide window. Each is one `localStorage` key,
 * as the sidebar's other remembered choices are; a blocked store keeps the choice until reload.
 */
import { useCallback, useState } from "react";
import { useFoldable } from "./foldable";
import { readStored, writeStored } from "./stored";

const PINS = "workstation.railPins";
const SIDEBAR = "workstation.openSidebar";

/** The default sidebar: the team list, with Experts and every plugin's section under it. */
export const DEFAULT_SIDEBAR = "team";

/** The pins the user chose; none until they pin one. */
function storedPins(): string[] {
  try {
    const parsed = JSON.parse(readStored(PINS) ?? "null") as unknown;
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * The teammates pinned to the rail, in rail order, and a toggle that pins or unpins one. None
 * until the user pins one, so a team with no plugin sidebar starts with no rail. Pins are worker
 * ids; the rail draws only the ones still on the roster.
 */
export function useRailPins(): { pins: readonly string[]; toggle: (worker: string) => void } {
  const [pins, setPins] = useState(storedPins);
  const toggle = useCallback((worker: string) => {
    setPins((before) => {
      const next = before.includes(worker) ? before.filter((id) => id !== worker) : [...before, worker];
      writeStored(PINS, JSON.stringify(next));
      return next;
    });
  }, []);
  return { pins, toggle };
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
