/**
 * What Workstation draws a plugin's UI fills with, for the slots that hand a fill props (`kit.mts`,
 * which re-exports these types for plugin authors): a page, a sidebar or a section of one, a
 * tab over a teammate's conversation, a right-panel tab, a button under a reply, a sheet, a section
 * under a task's result, a card in a conversation, and a part of the *Hire a teammate* and *Edit teammate* forms.
 */
import type { ComponentType, ReactNode } from "react";

/**
 * How a plugin's screen opens something, the same on every fill that is drawn with props. Each
 * opens what a click in Workstation itself opens, and none returns anything.
 */
export interface WorkstationLinks {
  /** Open a sheet of the `sheets` slot by its key, for one `item` or none. From a sheet, it takes that sheet's place. */
  readonly openSheet: (key: string, item?: string) => void;
  /** Open a teammate, on the conversation of theirs that Workstation picks, closing the sheet that is open. A plugin's teammate that is on neither list (`userSession: none`) opens its plugin's first page instead, and any other id the list doesn't show opens nothing. `at` names one of the tabs over their conversation, by its key in the `contentTabs` slot, and what to open there; the conversation's own is `"conversation"`. Without it, they open on the tab last open there, or their first. */
  readonly openTeammate: (workerId: string, at?: { readonly tab: string; readonly item?: string }) => void;
  /** Open a task over the conversation: `sessionId` is the conversation that filed it, `taskId` its id there. From a sheet, it takes that sheet's place. */
  readonly openTask: (task: { readonly sessionId: string; readonly taskId: string }) => void;
  /** Open a page of the `pages` slot by its key, for one `item` or none, in the conversation's place, closing the sheet that is open. The page's address names both, so Back, a reload and a link open it again. */
  readonly openPage: (key: string, item?: string) => void;
}

/** The page that is open in the main area, and the item it was opened for, when it was opened for one. */
export interface OpenPage {
  readonly key: string;
  readonly item?: string;
}

/**
 * What a `pages` fill is drawn with: {@link WorkstationLinks}, and the item it was opened for. Opened
 * on another item, the same page is drawn again with it. It has the main area under its title to
 * itself, edge to edge, and is gone once something else opens there: keep a draft in a record.
 */
export interface WorkstationPageProps extends WorkstationLinks {
  readonly item?: string;
}

/**
 * What a `contentTabs` fill is drawn with, in the main area in place of the teammate's conversation:
 * the teammate, that conversation, {@link WorkstationLinks}, and the item it was opened for. To open
 * another of its own, it calls `openTeammate(workerId, { tab, item })`: the address then names it, as
 * a page's does. `Conversation` is the whole conversation with its composer, for a screen that
 * keeps it beside what it draws: give it a sized box of its own, at least 360px wide, and draw it once.
 */
export interface WorkstationContentTabProps extends WorkstationLinks {
  readonly workerId: string;
  readonly sessionId: string;
  readonly item?: string;
  readonly Conversation: ComponentType;
}

/**
 * What a `sidebars` or `sections` fill is drawn with. The left side is for finding things, so what
 * it opens lands in the main area: a page or a teammate, never a sheet. `page` is the page open
 * there now, for marking its row; absent while a conversation is open.
 */
export interface WorkstationSidebarProps extends Pick<WorkstationLinks, "openPage" | "openTeammate"> {
  readonly page?: OpenPage;
}

/**
 * What a `panelTabs` fill is drawn with: the teammate whose panel it is in, that teammate's
 * conversation, {@link WorkstationLinks}, and `SheetItem`, a card of Workstation's own that opens one item in the sheet beside the
 * panel as a task's card does: ringed while it is the open one, closing it when clicked again,
 * the sheet docked beside the panel while the card is drawn. Opening the open sheet and item again
 * closes it: `openSheet` does so only here.
 */
export interface WorkstationPanelTabProps extends WorkstationLinks {
  readonly workerId: string;
  readonly sessionId: string;
  readonly SheetItem: ComponentType<{ sheet: string; item: string; label?: string; children: ReactNode }>;
}

/**
 * What a `replyButtons` fill is drawn with, once in each finished reply's toolbar in a conversation: the
 * teammate and its conversation, which reply it is on, and {@link WorkstationLinks}. Every reply draws the fill again, so read
 * one list of the plugin's records (the same `useView` is one read, however many buttons ask) and
 * find the reply's own in it. Draw nothing for a reply it isn't for.
 */
export interface WorkstationReplyButtonProps extends WorkstationLinks {
  readonly workerId: string;
  readonly sessionId: string;
  /** The reply's own id, the same after a reload or a restart: what a plugin keeps to find it again. */
  readonly replyId: string;
  /** The reply's Markdown, as Copy copies it. */
  readonly text: string;
  /** A button with Copy's look, shown when Copy is: the fill's `icon`, with the words the plugin gives in a tip. */
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

/** What a `sheets` fill is drawn with: {@link WorkstationLinks}, and the item it was opened for, when it was opened for one. */
export interface WorkstationSheetProps extends WorkstationLinks {
  readonly item?: string;
}

/**
 * What a `resultSections` fill is drawn with, under a task's result: the task (`taskId` is its id in
 * `sessionId`, the conversation that filed it) and {@link WorkstationLinks}. Workstation draws its
 * title and border. It can't move or hide the goal, the result or the task's button, nor press it.
 */
export interface WorkstationResultSectionProps extends WorkstationLinks {
  readonly sessionId: string;
  readonly taskId: string;
}

// FIX-3295 D2.
/**
 * What a `workerSettings` fill is drawn with, in *Hire a teammate* (`mode: "hire"`) and *Edit
 * teammate* (`mode: "edit"`, with the teammate's `workerId`). `settings` is the teammate's shown
 * settings with what the form has staged over them, and `saved` the same without; `setSetting` stages a value, which the form's own
 * Save (or Hire) writes with the rest, and `undefined` takes a staged value back.
 */
export interface WorkstationWorkerSettingsProps {
  readonly mode: "hire" | "edit";
  readonly workerId?: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly saved: Readonly<Record<string, unknown>>;
  readonly setSetting: (key: string, value: unknown) => void;
}

/**
 * What a card in a conversation is drawn with (`item-renderers.renderers`, keyed `data:<dataType>`):
 * the data item the tool wrote, whose `value` is what it carries, and {@link WorkstationLinks}. The
 * same card is drawn again wherever its conversation is, a task's own included.
 */
export interface WorkstationCardProps<TValue = unknown> extends WorkstationLinks {
  readonly item: { readonly id: string; readonly dataType: string; readonly value: TValue };
}
