/**
 * A plugin tab's item that opens in the sheet beside the panel, as a task's card does: the
 * `SheetItem` a `panelTabs` fill is drawn with (`WorkstationPanelTabProps`). It is a `PanelCard`
 * opening item `item` of the plugin's sheet `sheet`, which gets it as `WorkstationSheetProps.item`;
 * the open one is ringed, a click on it closes the sheet, and the sheet docks beside the panel
 * while the item is drawn. The panel says which sheet is open (`PanelSheetsProvider`).
 */
import { createContext, useContext, type ReactNode } from "react";
import { PanelCard } from "./PanelCard";
import { SheetAnchor } from "./task-anchors";

/** The sheet open beside the panel, by its key and item, and how a tab opens (or closes) one. */
export interface PanelSheets {
  readonly opened: { readonly sheet: string; readonly item?: string } | undefined;
  readonly open: (sheet: string, item?: string) => void;
}

const Sheets = createContext<PanelSheets>({ opened: undefined, open: () => undefined });

/** What the panel's plugin tabs read: the sheet open beside it, and how to open one. */
export function PanelSheetsProvider({ value, children }: { value: PanelSheets; children: ReactNode }) {
  return <Sheets.Provider value={value}>{children}</Sheets.Provider>;
}

/** One item of a plugin tab's list: a card that opens `item` in the plugin's sheet `sheet`. */
export function SheetItem({ sheet, item, label, children }: {
  /** The `sheets` slot's key of the sheet it opens. */
  sheet: string;
  /** The item, handed to the sheet as its `item`. */
  item: string;
  /** Its accessible name, when its text isn't one. */
  label?: string;
  children: ReactNode;
}) {
  const { opened, open } = useContext(Sheets);
  return (
    <PanelCard
      open={opened?.sheet === sheet && opened.item === item}
      label={label}
      data={{ "data-sheet-item": item }}
      onClick={() => open(sheet, item)}
      anchor={<SheetAnchor sheet={sheet} item={item} />}
    >
      {children}
    </PanelCard>
  );
}
