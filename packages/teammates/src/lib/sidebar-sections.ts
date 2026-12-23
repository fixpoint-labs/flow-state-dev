/**
 * Whether each collapsible sidebar section is open, kept in this browser.
 * Only sections you changed are remembered; the rest are open.
 */
import { useCallback, useState } from "react";
import { readRecord, writeEntry } from "./stored";

const KEY = "teammates.sidebarSections";

/** Whether section `sectionId` is open (your last choice, else yes), and a toggle that remembers it. */
export function useSidebarSectionOpen(sectionId: string): [boolean, () => void] {
  const [kept, setKept] = useState(() => readRecord<boolean>(KEY));
  const toggle = useCallback(() => setKept((before) => writeEntry(KEY, sectionId, before[sectionId] === false, before)), [sectionId]);
  return [kept[sectionId] !== false, toggle];
}
