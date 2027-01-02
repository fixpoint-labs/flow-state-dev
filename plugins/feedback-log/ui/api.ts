/** The log as the screens read and change it, and what they need of Workstation. */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { errorText, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
export { many } from "./csv";
import type { Edit, Entry, RequestLine, Shown, Source } from "./rules";

const FLOW = "feedback-log";
export const useShown = () => useLive<Shown>(FLOW, "show");

/** One page's data, read again whenever the lists have moved on. */
export function usePage<T extends { readonly version: number }>(view: "theme" | "customer" | "source" | "release" | "letters", id?: string) {
  const { value, failed, refresh } = useLive<{ page: T | null }>(FLOW, view, id === undefined ? {} : { id });
  const { shown } = useLog();
  const behind = value?.page != null && value.page.version < shown.version;
  // A page and the lists are read apart: when the lists show a newer log, read the page again.
  useEffect(() => {
    if (behind) refresh();
  }, [behind, shown.version, refresh]);
  return { page: value?.page, failed, refresh };
}

export type Place = { readonly tab: "themes" | "review" | "customers" | "releases" | "sources" } | { readonly theme: string } | { readonly customer: string } | { readonly source: string; readonly at?: string } | { readonly release: string } | { readonly check: true } | { readonly add: true };
const TABS = ["themes", "review", "customers", "releases", "sources"] as const;
/** A place as one short text, for an address: `review`, `theme~<id>`, `source~<id>~<request>`. */
export const itemOf = (place: Place): string =>
  "tab" in place ? place.tab : "add" in place ? "add" : "check" in place ? "check" : "release" in place ? `release~${place.release}` : "theme" in place ? `theme~${place.theme}` : "customer" in place ? `customer~${place.customer}` : ["source", place.source, ...(place.at === undefined ? [] : [place.at])].join("~");
/** The place `item` names. An address can hold anything: what names nothing is the themes. */
export function placeOf(item: string): Place {
  const [kind, id, at] = item.split("~");
  const tab = TABS.find((one) => one === kind);
  if (tab !== undefined) return { tab };
  if (kind === "add") return { add: true };
  if (kind === "check") return { check: true };
  if (id !== undefined && id !== "") {
    if (kind === "theme") return { theme: id };
    if (kind === "release") return { release: id };
    if (kind === "customer") return { customer: id };
    if (kind === "source") return at === undefined ? { source: id } : { source: id, at };
  }
  return { tab: "themes" };
}
export interface LogContext {
  readonly shown: Shown;
  /** Make a change. `said` is what the notice reads once it held, with Undo when it can be taken back. Answers whether it held. */
  readonly act: (edit: Edit, said?: string) => Promise<boolean>;
  readonly busy: boolean;
  readonly go: (place: Place) => void;
  readonly notice: (words: string) => void;
}
export const Log = createContext<LogContext | null>(null);
export const useLog = (): LogContext => useContext(Log)!;

export interface Notice {
  readonly words: string;
  readonly undo?: Edit;
  readonly failed?: boolean;
}
/** The way every screen changes the log, and the notice each change leaves. */
export function useActs(refresh: () => void) {
  const run = useRun(FLOW);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  const act = useCallback(
    async (edit: Edit, said?: string): Promise<boolean> => {
      setBusy(true);
      try {
        const done = await run<{ refused?: string; undo?: Edit }>("edit", edit as never);
        if (done.refused !== undefined) setNotice({ words: done.refused, failed: true });
        // A quiet change leaves the last notice, with its Undo, where it is.
        else setNotice((now) => (said !== undefined ? { words: said, undo: done.undo } : now?.failed ? undefined : now));
        return done.refused === undefined;
      } catch (error) {
        setNotice({ words: errorText(error), failed: true });
        return false;
      } finally {
        refresh();
        setBusy(false);
      }
    },
    [run, refresh],
  );
  return { act, busy, notice, setNotice };
}

/** Add a source and have it read. Resolves once it is kept; the reading goes on by itself. @throws In words. */
export function useAdd() {
  const run = useRun(FLOW);
  return useCallback(
    async (source: Pick<Source, "id" | "title" | "kind">, entries: readonly Entry[]): Promise<void> => {
      const { refused } = await run<{ refused?: string }>("add", { ...source, entries });
      if (refused !== undefined) throw new Error(refused);
      // A reading that can't start leaves the source waiting, and its line offers to read it.
      run("read", { source: source.id }).catch((error) => console.warn(`feedback-log: ${errorText(error)}`));
    },
    [run],
  );
}
export function useSample(refresh: () => void) {
  const run = useRun(FLOW);
  return useCallback(
    async (action: "loadSample" | "clearSample") => {
      const { refused } = await run<{ refused?: string }>(action);
      refresh();
      if (refused !== undefined) throw new Error(refused);
    },
    [run, refresh],
  );
}
/** Read on: a source that stopped, or that left something undone. */
export function useReadOn() {
  const run = useRun(FLOW);
  return useCallback((source: string) => run("read", { source }), [run]);
}
/** Hold release notes against the open themes, and have replies drafted. Each is one model call. @throws In words. */
export function useReleases() {
  const run = useRun(FLOW);
  return useMemo(
    () => ({
      check: (release: { readonly id: string; readonly title: string; readonly on: string | null; readonly notes: string }) => run("check", release),
      draft: (customer?: string) => run("draft", customer === undefined ? {} : { customer }),
    }),
    [run],
  );
}
export function useEverything() {
  const client = useClient();
  return useCallback(async () => ((await client.view(viewRef(FLOW, "everything"), {} as never)).value as { requests: RequestLine[] }).requests, [client]);
}

export interface TeamTask {
  readonly id: string;
  readonly ownerSessionId: string;
  readonly title: string;
  readonly status: string;
}
/** The team's tasks, newest first. Until `answered`, they are as they were when a screen last read them. */
export function useTeamTasks(): { readonly tasks: readonly TeamTask[] | undefined; readonly answered: boolean } {
  const { value, answered } = useLive<{ tasks: (TeamTask & { createdAt?: number })[] }>("workforce-roster", "inbox", { done: true });
  return { tasks: value?.tasks, answered };
}
/** The name a teammate goes by. */
export function useNameOf() {
  const client = useClient();
  return useCallback(async (worker: string) => ((await client.view(viewRef("workforce-roster", "roster"), {} as never)).value as { id: string; name: string | null }[]).find((one) => one.id === worker)?.name ?? "a teammate", [client]);
}

/** Copy `text`. Answers whether it worked: a page served without HTTPS has no clipboard of its own. */
export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement("textarea");
    const before = document.activeElement as HTMLElement | null;
    field.value = text;
    field.style.cssText = "position:fixed;opacity:0";
    // Beside what had the keyboard: an open dialog takes it back from anywhere else.
    (before?.parentElement ?? document.body).append(field);
    field.select();
    const copied = document.execCommand?.("copy") ?? false;
    field.remove();
    before?.focus();
    return copied;
  }
}
/** Hand the browser a file to save. */
export function save(name: string, text: string, type: string): void {
  const link = document.createElement("a");
  // The mark in front tells Excel that the file is UTF-8.
  const url = URL.createObjectURL(new Blob([type === "text/csv" ? `\uFEFF${text}` : text], { type: `${type};charset=utf-8` }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A day as people write it, with its year when that isn't this one. */
export function dayWords(day: string | null): string {
  if (day === null) return "No date";
  const at = new Date(`${day}T00:00:00Z`);
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...(at.getUTCFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}
/** Today where the user is. */
export function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
