/**
 * Whether each collapsible sidebar section is open, kept in this browser.
 * Only sections you changed are remembered; the rest use their defaults.
 */
import { useCallback, useState } from "react";

const KEY = "teammates.sidebarSections";

function load(): Record<string, boolean> {
  try {
    const read = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as unknown;
    if (typeof read === "object" && read !== null && !Array.isArray(read)) return read as Record<string, boolean>;
  } catch {
    // Storage blocked or invalid JSON: sections use their defaults.
  }
  return {};
}

/**
 * Section `sectionId`: open or closed (your last choice, else `defaultOpen`),
 * and a toggle that remembers it.
 */
export function useSidebarSectionOpen(sectionId: string, defaultOpen = true): [boolean, () => void] {
  const [kept, setKept] = useState<Record<string, boolean>>(load);
  const open = typeof kept[sectionId] === "boolean" ? kept[sectionId] : defaultOpen;
  const toggle = useCallback(() => {
    setKept((before) => {
      const was = typeof before[sectionId] === "boolean" ? before[sectionId] : defaultOpen;
      // Merge into what is stored now, not this section's snapshot: another section may have folded since.
      const next = { ...load(), [sectionId]: !was };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Storage blocked: state holds until reload.
      }
      return next;
    });
  }, [sectionId, defaultOpen]);
  return [open, toggle];
}