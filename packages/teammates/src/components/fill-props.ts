/**
 * What Teammates draws a plugin's UI fills with, for the slots that hand a fill props (`kit.mts`,
 * which re-exports these types for plugin authors): a right-panel tab, a sheet, and a part of the
 * *Hire a teammate* and *Edit teammate* forms.
 */
import type { ComponentType, ReactNode } from "react";

/**
 * What a `panelTabs` fill is drawn with: the teammate whose panel it is in, that teammate's
 * conversation, a call that opens a sheet of the `sheets` slot by its key (for one `item`, or
 * none), and `SheetItem`, a card of Teammates' own that opens one item in the sheet beside the
 * panel as a task's card does: ringed while it is the open one, closing it when clicked again,
 * the sheet docked beside the panel while the card is drawn. Opening the open sheet and item again
 * closes it.
 */
export interface TeammatesPanelTabProps {
  readonly workerId: string;
  readonly sessionId: string;
  readonly openSheet: (key: string, item?: string) => void;
  readonly SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }>;
}

/** What a `sheets` fill is drawn with: the item it was opened for, when a panel tab opened it for one. */
export interface TeammatesSheetProps {
  readonly item?: string;
}

// FIX-3295 D2.
/**
 * What a `workerSettings` fill is drawn with, in *Hire a teammate* (`mode: "hire"`) and *Edit
 * teammate* (`mode: "edit"`, with the teammate's `workerId`). `settings` is the teammate's shown
 * settings with what the form has staged over them; `setSetting` stages a value, which the form's own
 * Save (or Hire) writes with the rest, and `undefined` takes a staged value back.
 */
export interface TeammatesWorkerSettingsProps {
  readonly mode: "hire" | "edit";
  readonly workerId?: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly setSetting: (key: string, value: unknown) => void;
}
