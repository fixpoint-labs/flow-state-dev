/**
 * Which of a teammate's panel tabs is open, a built-in one or a plugin's (its
 * `panelTabs` key), kept per teammate in this browser: a teammate opened again
 * shows the tab you left it on. A blocked or emptied
 * store only forgets, and every teammate starts on *Tasks*.
 */
import { useCallback, useState } from "react";

const KEY = "workstation.panelTab";

/** The panel's built-in tabs, in order. A plugin's tabs come after them. */
export const PANEL_TABS = ["tasks", "pull-requests", "routines"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

function load(): Record<string, string> {
  try {
    const read = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as unknown;
    return typeof read === "object" && read !== null ? (read as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/**
 * Teammate `workerId`'s open tab among `visible` (the built-in ones in {@link PANEL_TABS}' order, then the plugins'),
 * and a call that opens another and remembers it. A remembered tab that isn't
 * visible now opens the first visible one instead, and stays remembered, so it
 * opens again once it shows. While `pending` (the plugins' tabs not listed yet), a
 * remembered plugin tab is kept open rather than swapped for *Tasks* and back.
 */
export function usePanelTab(workerId: string, visible: readonly string[], pending = false): [string, (tab: string) => void] {
  const [tab, setTab] = useState<string>(() => {
    const kept = load()[workerId];
    return typeof kept === "string" && kept !== "" ? kept : "tasks";
  });
  const choose = useCallback(
    (next: string) => {
      setTab(next);
      try {
        window.localStorage.setItem(KEY, JSON.stringify({ ...load(), [workerId]: next }));
      } catch {
        // Storage blocked: the tab is kept until the page reloads.
      }
    },
    [workerId],
  );
  const waiting = pending && !(PANEL_TABS as readonly string[]).includes(tab);
  return [visible.includes(tab) || waiting ? tab : (visible[0] ?? tab), choose];
}
