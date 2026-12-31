/**
 * How loud a task, an ask or a message between workers is in a conversation:
 * one choice for the whole app, this viewer's own, kept in the browser as the
 * theme is. It applies at once, in every open conversation and tab.
 */
import { createContext, useContext, useSyncExternalStore } from "react";
import { readRecord, writeStored } from "./stored";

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

const KEY = "workstation.conversationLook";

/** `value` when it is one of `all`, else the first of them. */
const oneOf = <T extends string>(all: readonly T[], value: unknown): T => all.find((each) => each === value) ?? all[0]!;

/** What is kept, with the default for whatever isn't, or isn't a choice any more. */
function read(): ConversationLook {
  const kept = readRecord<unknown>(KEY);
  return { size: oneOf(SIZES, kept.size), line: oneOf(LINE_STYLES, kept.line) };
}

let look: ConversationLook | undefined;
const readers = new Set<() => void>();
const current = (): ConversationLook => (look ??= read());
const tell = () => readers.forEach((changed) => changed());

/** Another tab chose: read it again. A cleared store (`key` null) counts. */
function onStorage(event: StorageEvent) {
  if (event.key !== KEY && event.key !== null) return;
  look = read();
  tell();
}

function subscribe(changed: () => void): () => void {
  if (readers.size === 0) window.addEventListener("storage", onStorage);
  readers.add(changed);
  return () => {
    readers.delete(changed);
    if (readers.size === 0) window.removeEventListener("storage", onStorage);
  };
}

/** Choose `next`, for every conversation, and keep it. */
export function setConversationLook(next: Partial<ConversationLook>): void {
  look = { ...current(), ...next };
  writeStored(KEY, JSON.stringify(look));
  tell();
}

/** This viewer's choice, live. */
export const useConversationLook = (): ConversationLook => useSyncExternalStore(subscribe, current);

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
