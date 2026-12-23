/**
 * What Teammates draws a plugin's UI fills with, for the slots that hand a fill props (`kit.mts`,
 * which re-exports these types for plugin authors): a right-panel tab, a button under a reply, a
 * sheet, and a part of the *Hire a teammate* and *Edit teammate* forms.
 */
import type { ComponentType, ReactNode } from "react";

/**
 * How a plugin's screen opens something, the same on every fill that is drawn with props. Each
 * opens what a click in Teammates itself opens, and none returns anything.
 */
export interface TeammatesLinks {
  /** Open a sheet of the `sheets` slot by its key, for one `item` or none. From a sheet, it takes that sheet's place. */
  readonly openSheet: (key: string, item?: string) => void;
  /** Open a teammate, on the conversation of theirs that Teammates picks, closing the sheet that is open. An id the teammates list doesn't show opens nothing. */
  readonly openTeammate: (workerId: string) => void;
  /** Open a task over the conversation: `sessionId` is the conversation that filed it, `taskId` its id there. From a sheet, it takes that sheet's place. */
  readonly openTask: (task: { readonly sessionId: string; readonly taskId: string }) => void;
}

/**
 * What a `panelTabs` fill is drawn with: the teammate whose panel it is in, that teammate's
 * conversation, {@link TeammatesLinks}, and `SheetItem`, a card of Teammates' own that opens one item in the sheet beside the
 * panel as a task's card does: ringed while it is the open one, closing it when clicked again,
 * the sheet docked beside the panel while the card is drawn. Opening the open sheet and item again
 * closes it: `openSheet` does so only here.
 */
export interface TeammatesPanelTabProps extends TeammatesLinks {
  readonly workerId: string;
  readonly sessionId: string;
  readonly SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }>;
}

/**
 * What a `replyButtons` fill is drawn with, once under each finished reply of a conversation: the
 * teammate and its conversation, which reply it is under, and {@link TeammatesLinks}. Every reply draws the fill again, so read
 * one list of the plugin's records (the same `useView` is one read, however many buttons ask) and
 * find the reply's own in it. Draw nothing for a reply it isn't for.
 */
export interface TeammatesReplyButtonProps extends TeammatesLinks {
  readonly workerId: string;
  readonly sessionId: string;
  /** The reply's own id, the same after a reload or a restart: what a plugin keeps to find it again. */
  readonly replyId: string;
  /** The reply's Markdown, as Copy copies it. */
  readonly text: string;
  /** A button with Copy's look, shown when Copy is: the plugin gives its words and its click. */
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

/** What a `sheets` fill is drawn with: {@link TeammatesLinks}, and the item it was opened for, when it was opened for one. */
export interface TeammatesSheetProps extends TeammatesLinks {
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
