import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { DevtoolItem as OutputItem } from "../lib/item-types";
import type { TraceNode } from "../lib/trace-tree";

type Selection =
  | { kind: "item"; id: string; item: OutputItem }
  | { kind: "block"; id: string; node: TraceNode };

type SelectionState = {
  selectedItemId: string | null;
  selectedBlockNode: TraceNode | null;

  selectItem: (itemId: string, item: OutputItem) => void;
  selectBlock: (node: TraceNode) => void;
  clearSelection: () => void;
};

const SelectionContext = createContext<SelectionState | null>(null);

type SelectionProviderProps = {
  children: ReactNode;
  /**
   * Item and block inspection lives inline on the Trace tab. Call when
   * selection is made from another surface (Stream rows, ref badges) so the
   * panel can switch to Trace and show the detail there.
   */
  onSelectOutsideTrace?: () => void;
};

export function SelectionProvider({ children, onSelectOutsideTrace }: SelectionProviderProps) {
  const [selection, setSelection] = useState<Selection | null>(null);

  const selectItem = useCallback(
    (itemId: string, item: OutputItem) => {
      onSelectOutsideTrace?.();
      setSelection({ kind: "item", id: itemId, item });
    },
    [onSelectOutsideTrace],
  );

  const selectBlock = useCallback(
    (node: TraceNode) => {
      onSelectOutsideTrace?.();
      setSelection({ kind: "block", id: node.id, node });
    },
    [onSelectOutsideTrace],
  );

  const clearSelection = useCallback(() => {
    setSelection(null);
  }, []);

  const value = useMemo<SelectionState>(() => {
    const isBlock = selection?.kind === "block";
    return {
      selectedItemId: selection?.id ?? null,
      selectedBlockNode: isBlock ? selection.node : null,
      selectItem,
      selectBlock,
      clearSelection,
    };
  }, [selection, selectItem, selectBlock, clearSelection]);

  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useSelection(): SelectionState {
  const ctx = useContext(SelectionContext);
  if (!ctx) throw new Error("useSelection must be used within SelectionProvider");
  return ctx;
}