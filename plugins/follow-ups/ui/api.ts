/** The record as the screens read and change it. */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { errorText, useLive, useRun } from "./shared/page";
import { type Act, type Book, dayOf } from "./rules";

const FLOW = "follow-ups";
export const useBook = () => useLive<Book>(FLOW, "show");
export const useNoteText = (id: string) => useLive<{ text: string | null }>(FLOW, "note", { id });

/** The user's own day, also when the sheet stays open past midnight. */
export function useToday(): string {
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    const timer = setInterval(() => setToday(dayOf(new Date())), 30_000);
    return () => clearInterval(timer);
  }, []);
  return today;
}

export interface Held {
  readonly book: Book | undefined;
  readonly failed: string | undefined;
  readonly refresh: () => void;
  readonly problem: string | undefined;
  /** `problem` is only an answer ("you added these before"), nothing that failed. */
  readonly refused: boolean;
  readonly busy: boolean;
  /** Each resolves to the record after it, or to nothing when it wasn't done: then `problem` says why. */
  readonly act: (act: Act) => Promise<Book | undefined>;
  readonly send: (action: string, input: Record<string, unknown>) => Promise<Book | undefined>;
}
export function useHeld(): Held {
  const { value, failed, refresh } = useBook();
  const run = useRun(FLOW);
  const [answered, setAnswered] = useState<Book>();
  const [problem, setProblem] = useState<string>();
  const [refused, setRefused] = useState(false);
  const [running, setRunning] = useState(0);
  // The newer of the last read and the last answer: a read that began before a change can land after it.
  const book = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const send = useCallback(
    async (action: string, input: Record<string, unknown>) => {
      setProblem(undefined);
      setRunning((n) => n + 1);
      try {
        const done = await run<{ book: Book; refused?: string }>(action, input);
        setAnswered((now) => (now !== undefined && now.version > done.book.version ? now : done.book));
        setProblem(done.refused);
        setRefused(done.refused !== undefined);
        return done.refused === undefined ? done.book : undefined;
      } catch (error) {
        // It may have been stored and only the answer lost, so the next read decides.
        setRefused(false);
        setProblem(`That wasn't confirmed. What you see is what is saved. ${errorText(error)}`);
        return undefined;
      } finally {
        setRunning((n) => n - 1);
        refresh();
      }
    },
    [run, refresh],
  );
  return { book, failed, refresh, problem, refused, busy: running > 0, send, act: useCallback((act: Act) => send("act", { act }), [send]) };
}

// --- Notes not sent yet, kept in this browser: a reload closes the sheet --------------------------

const DRAFT = "follow-ups.draft";
export interface Draft {
  readonly text: string;
  readonly title: string;
  /** `null`: today. */
  readonly day: string | null;
}
export const NONE: Draft = { text: "", title: "", day: null };
export function readDraft(): Draft {
  try {
    return { ...NONE, ...(JSON.parse(localStorage.getItem(DRAFT) ?? "{}") as Partial<Draft>) };
  } catch {
    return NONE;
  }
}
export function keepDraft(draft: Draft): void {
  if (draft.text === "" && draft.title === "" && draft.day === null) localStorage.removeItem(DRAFT);
  else localStorage.setItem(DRAFT, JSON.stringify(draft));
}

// --- Taking words out ----------------------------------------------------------------------------

/** Put `text` on the clipboard. The clipboard is missing on a page served over plain HTTP, where the old way still works. */
export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const before = document.activeElement as HTMLElement | null;
    const field = document.createElement("textarea");
    field.value = text;
    field.style.position = "fixed";
    field.style.opacity = "0";
    // Inside the sheet, which keeps the keyboard to itself.
    (before?.parentElement ?? document.body).append(field);
    field.select();
    const done = document.execCommand?.("copy") ?? false;
    field.remove();
    before?.focus();
    return done;
  }
}
export function download(name: string, text: string): void {
  // The mark at the start tells Excel the file is UTF-8.
  const url = URL.createObjectURL(new Blob([`\uFEFF${text}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Escape inside `T` closes only that. Teammates' sheet would otherwise hear it first, and close with all that was typed. */
export function useEscape<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const node = useRef<T>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || node.current?.contains(document.activeElement) !== true) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return node;
}

/** Where the keyboard goes when card `at` of a list has been answered: the one that took its place, else the last, else on. */
export const nextCard = (list: string, at: number): string[] => [`[data-cards="${list}"] > li:nth-child(${at + 1}) [data-first]`, `[data-cards="${list}"] > li:last-child [data-first]`, "[data-cards=\"news\"] [data-first]", "[data-cards] [data-first]", "[data-undo]", "[data-add]"];
/** Put the keyboard on the first of `targets` that is there once the screen has caught up: what was pressed may be gone. */
export function focusOn(...targets: string[]): void {
  setTimeout(() => {
    for (const target of targets) {
      const found = document.querySelector<HTMLElement>(`.fu-root ${target}`);
      if (found !== null) return found.focus();
    }
  }, 30);
}
