/**
 * Whether each collapsible sidebar section is open, kept in this browser.
 * Only sections you changed are remembered; the rest use their defaults.
 */
import { useCallback, useState } from "react";

const KEY = "teammates.sidebarSections";
const LEGACY_DELEGATES = "teammates.delegatesOpen";

function load(): Record<string, boolean> {
  try {
    const read = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as unknown;
    if (typeof read === "object" && read !== null && !Array.isArray(read)) {
      const kept = read as Record<string, boolean>;
      if (typeof kept.delegates === "boolean" && typeof kept.contributors !== "boolean") {
        const { delegates, ...rest } = kept;
        return { ...rest, contributors: delegates };
      }
      return kept;
    }
  } catch {
    // Fall through to legacy or empty.
  }
  try {
    const legacy = window.localStorage.getItem(LEGACY_DELEGATES);
    if (legacy === "collapsed") return { contributors: false };
    if (legacy === "open") return { contributors: true };
  } catch {
    // Storage blocked.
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
      const next = { ...before, [sectionId]: !was };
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