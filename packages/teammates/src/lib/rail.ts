/**
 * What the two rails remember, in this browser: the teammates pinned to the left rail, the
 * sidebar the left rail has open, and whether the right panel is folded. Each is one `localStorage` key,
 * as the sidebar's other remembered choices are; a blocked store keeps the choice until reload.
 */
import { useCallback, useState } from "react";

const PINS = "teammates.railPins";
const SIDEBAR = "teammates.openSidebar";
const PANEL_FOLDED = "teammates.panelFolded";

/** The default sidebar: the team list, with Contributors and every plugin's section under it. */
export const DEFAULT_SIDEBAR = "team";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice holds until the page reloads.
  }
}

/** The pins the user chose; none until they pin one. */
function storedPins(): string[] {
  try {
    const parsed = JSON.parse(read(PINS) ?? "null") as unknown;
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
      write(PINS, JSON.stringify(next));
      return next;
    });
  }, []);
  return { pins, toggle };
}

/** The sidebar the list panel shows, {@link DEFAULT_SIDEBAR} until another is picked on the rail, and how to pick one. */
export function useOpenSidebar(): [string, (sidebar: string) => void] {
  const [open, setOpen] = useState(() => read(SIDEBAR) ?? DEFAULT_SIDEBAR);
  const choose = useCallback((next: string) => {
    setOpen(next);
    write(SIDEBAR, next);
  }, []);
  return [open, choose];
}

/** Whether the right panel is folded to its rail, and the toggle. Open until folded. */
export function usePanelFolded(): [boolean, (folded: boolean) => void] {
  const [folded, setFolded] = useState(() => read(PANEL_FOLDED) === "folded");
  const choose = useCallback((next: boolean) => {
    setFolded(next);
    write(PANEL_FOLDED, next ? "folded" : "open");
  }, []);
  return [folded, choose];
}
