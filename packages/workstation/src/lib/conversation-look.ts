/**
 * How loud a task or a message between workers is in a conversation:
 * one choice for the whole app, this viewer's own, kept in the browser as the
 * theme is. It applies at once, in every open conversation and tab.
 */
import { createContext, useContext } from "react";
import { oneOf, storedChoice } from "./stored-choice";

/** How much space an entry takes: a line of text, the line in a box, or the full-width card with everything on it. */
export type EntrySize = "line" | "small" | "large";
/** What an entry is, for the size that goes by it. */
export type EntryKind = "coding" | "task" | "message";

/** The sizes to choose from: one for every entry, or one for each kind of entry. The first is the default. */
export const SIZES = ["line", "small", "large", "kind"] as const;
/** Where a line says how it stands: after its words with an icon, after them as a word alone, or at the line's end. The first is the default. */
export const LINE_STYLES = ["icon", "text", "end"] as const;

export interface ConversationLook {
  readonly size: (typeof SIZES)[number];
  readonly line: (typeof LINE_STYLES)[number];
}

/** The size of each kind under `kind`: the longer the work, the more there is to show. */
const SIZE_OF: Readonly<Record<EntryKind, EntrySize>> = { coding: "large", task: "small", message: "line" };

/** This viewer's choice, live, and how it is changed. */
export const { use: useConversationLook, set: setConversationLook } = storedChoice<ConversationLook>("workstation.conversationLook", (kept) => ({
  size: oneOf(SIZES, kept.size),
  line: oneOf(LINE_STYLES, kept.line),
}));

/**
 * Lines drawn in a popup: a run's or a worker's own work, whose Markdown is drawn compact
 * (`MarkdownText compact`). A conversation's messages keep their document headings.
 */
export const InPopup = createContext(false);

/** The size an entry of `kind` draws in here. A popup is where its work is read, so there everything is on show. */
export function useEntrySize(kind: EntryKind): EntrySize {
  const { size } = useConversationLook();
  const inPopup = useContext(InPopup);
  if (inPopup) return "large";
  return size === "kind" ? SIZE_OF[kind] : size;
}
