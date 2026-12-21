/**
 * Which tasks, and which items of a plugin's sheet, the panel shows something
 * for right now: a card in an open section of its Tasks tab, a row on its Pull
 * Requests tab, or a plugin tab's `SheetItem`. Each such card or row draws a
 * `TaskAnchor` (`SheetAnchor`), there while it is drawn, so a collapsed
 * section, another tab, a folded panel, or a card past a section's first few
 * counts for nothing. A task popup docks beside the panel while its task is shown there
 * (`useTaskAnchored`) and centres over the conversation otherwise, whatever
 * opened it, and moves as the panel changes under it; a sheet opened for an item
 * does the same (`useSheetAnchored`). A task is known by its conversation and
 * its id together: another teammate's panel can show a task of the same id.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

/** One shown task's key: its conversation and its id. */
const keyOf = (sessionId: string, taskId: string) => JSON.stringify([sessionId, taskId]);

/** The tasks shown, each with how many cards or rows show it, and how one says it is shown. */
const Anchors = createContext<{ shown: ReadonlyMap<string, number>; show: (key: string) => () => void }>({
  shown: new Map(),
  show: () => () => undefined,
});

/** Holds what the panel shows, for the popup beside it to read. */
export function TaskAnchorsProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(new Map());
  const show = useCallback((key: string) => {
    const by = (step: 1 | -1) =>
      setShown((was) => {
        const next = new Map(was);
        const count = (next.get(key) ?? 0) + step;
        if (count > 0) next.set(key, count);
        else next.delete(key);
        return next;
      });
    by(1);
    return () => by(-1);
  }, []);
  const value = useMemo(() => ({ shown, show }), [shown, show]);
  return <Anchors.Provider value={value}>{children}</Anchors.Provider>;
}

/** Nothing shown, for a provider's `show` while its cards are out of sight. */
const NOT_SHOWN = () => () => undefined;

/** Around the panel's body: while `off` (the panel folded to its rail), the cards kept under it show no task, so a popup centres. */
export function AnchorsOff({ off, children }: { off: boolean; children: ReactNode }) {
  const outer = useContext(Anchors);
  const value = useMemo(() => (off ? { shown: outer.shown, show: NOT_SHOWN } : outer), [off, outer]);
  return <Anchors.Provider value={value}>{children}</Anchors.Provider>;
}

/** Drawn inside a panel card or row: the panel shows the task while it is drawn. */
export function TaskAnchor({ sessionId, taskId }: { sessionId: string; taskId: string }) {
  const { show } = useContext(Anchors);
  // Before the browser paints, so the popup never draws a frame on the wrong side as a card comes or goes.
  useLayoutEffect(() => show(keyOf(sessionId, taskId)), [show, sessionId, taskId]);
  return null;
}

/** Whether the panel shows a card or row for the task now. */
export function useTaskAnchored(sessionId: string, taskId: string): boolean {
  return useContext(Anchors).shown.has(keyOf(sessionId, taskId));
}

/** One shown sheet item's key: the sheet's key and the item, apart from any task's. */
const sheetKeyOf = (sheet: string, item: string) => JSON.stringify(["sheet", sheet, item]);

/** Drawn inside a plugin tab's `SheetItem`: the panel shows that item of the sheet while it is drawn. */
export function SheetAnchor({ sheet, item }: { sheet: string; item: string }) {
  const { show } = useContext(Anchors);
  useLayoutEffect(() => show(sheetKeyOf(sheet, item)), [show, sheet, item]);
  return null;
}

/** Whether the panel shows a `SheetItem` for `item` of `sheet` now; never for a sheet opened with no item. */
export function useSheetAnchored(sheet: string, item: string | undefined): boolean {
  const { shown } = useContext(Anchors);
  return item !== undefined && shown.has(sheetKeyOf(sheet, item));
}
