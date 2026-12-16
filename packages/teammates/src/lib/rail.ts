/**
 * What the two rails remember, in this browser: the teammates pinned to the left rail, the
 * left rail's open tab, and whether the right panel is folded. Each is one `localStorage` key,
 * as the sidebar's other remembered choices are; a blocked store keeps the choice until reload.
 */
import { useCallback, useState } from "react";

const PINS = "teammates.railPins";
const TAB = "teammates.railTab";
const PANEL_FOLDED = "teammates.panelFolded";

/** The left rail's built-in tab: the team list, with Contributors under it. */
export const TEAM_TAB = "team";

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

/** The pins a person chose, or `undefined` while they never chose: then the default pin shows. */
function storedPins(): string[] | undefined {
  try {
    const parsed = JSON.parse(read(PINS) ?? "null") as unknown;
    return Array.isArray(parsed) && parsed.every((id) => typeof id === "string") ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The teammates pinned to the rail, in rail order, and a toggle that pins or unpins one.
 *
 * Until the person pins or unpins anything, `fallback` (the team list's first teammate) is the
 * one pin; their first change keeps the pins they then see, plus or minus that one. Pins are
 * worker ids; the rail draws only the ones still on the roster.
 */
export function useRailPins(fallback: string | undefined): { pins: readonly string[]; toggle: (worker: string) => void } {
  const [chosen, setChosen] = useState(storedPins);
  const pins = chosen ?? (fallback === undefined ? [] : [fallback]);
  const toggle = useCallback(
    (worker: string) => {
      const next = pins.includes(worker) ? pins.filter((id) => id !== worker) : [...pins, worker];
      setChosen(next);
      write(PINS, JSON.stringify(next));
    },
    [pins],
  );
  return { pins, toggle };
}

/** The left rail's open tab, {@link TEAM_TAB} until another is picked, and how to pick one. */
export function useRailTab(): [string, (tab: string) => void] {
  const [tab, setTab] = useState(() => read(TAB) ?? TEAM_TAB);
  const choose = useCallback((next: string) => {
    setTab(next);
    write(TAB, next);
  }, []);
  return [tab, choose];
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
