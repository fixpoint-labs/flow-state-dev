/**
 * Which tasks the panel shows something for right now: a card in an open
 * section of its Tasks tab, or a row on its Pull Requests tab. Each such card
 * or row draws a `TaskAnchor`, there while it is drawn, so a collapsed
 * section, another tab, or a card past a section's first few counts for
 * nothing. A task popup docks beside the panel while its task is shown there
 * (`useTaskAnchored`) and centres over the conversation otherwise, whatever
 * opened it, and moves as the panel changes under it.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/** The tasks shown, each with how many cards or rows show it, and how one says it is shown. */
const Anchors = createContext<{ shown: ReadonlyMap<string, number>; show: (taskId: string) => () => void }>({
  shown: new Map(),
  show: () => () => undefined,
});

/** Holds what the panel shows, for the popup beside it to read. */
export function TaskAnchorsProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<ReadonlyMap<string, number>>(new Map());
  const show = useCallback((taskId: string) => {
    const by = (step: 1 | -1) =>
      setShown((was) => {
        const next = new Map(was);
        const count = (next.get(taskId) ?? 0) + step;
        if (count > 0) next.set(taskId, count);
        else next.delete(taskId);
        return next;
      });
    by(1);
    return () => by(-1);
  }, []);
  return <Anchors.Provider value={{ shown, show }}>{children}</Anchors.Provider>;
}

/** Drawn inside a panel card or row: the panel shows `taskId` while it is drawn. */
export function TaskAnchor({ taskId }: { taskId: string }) {
  const { show } = useContext(Anchors);
  useEffect(() => show(taskId), [show, taskId]);
  return null;
}

/** Whether the panel shows a card or row for `taskId` now. */
export function useTaskAnchored(taskId: string): boolean {
  return useContext(Anchors).shown.has(taskId);
}
