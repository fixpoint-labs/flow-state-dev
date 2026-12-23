/**
 * What the plugin's screens share with the page: its connection, a live read and the few ways a
 * sheet behaves. Only the page's own libraries.
 */
import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createClient, viewRef, type Client } from "@flow-state-dev/client";
import { useFlowContext, useView } from "@flow-state-dev/react";

let held: { client: Client; from: readonly unknown[] } | undefined;
/** The page's own connection: its user, address and fetcher. One for every part drawn: live reads are shared by client, so a client each would mean a poll each. */
export function usePageClient(): Client {
  const { userId, baseUrl, apiPath, fetcher } = useFlowContext();
  const from = [userId, baseUrl, apiPath, fetcher];
  if (held === undefined || from.some((part, at) => part !== held!.from[at])) held = { client: createClient({ userId: userId!, baseUrl: baseUrl ?? "", apiPath, fetcher }), from };
  return held.client;
}

/** What Chrome, Firefox and Safari say when a request can't reach its server. */
const UNREACHABLE = /^(Failed to fetch|NetworkError when attempting|Load failed)/;
/** A thrown value in words. */
export function errorText(error: unknown): string {
  const text = error instanceof Error && error.message !== "" ? error.message : String(error);
  return UNREACHABLE.test(text) ? "Teammates isn't answering. Try again in a moment." : text;
}

/** A new id with `prefix`. `randomUUID` is missing on a page served over plain HTTP from another machine. */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The view `name` of flow `flow`, kept current. `failure` is set while the last read failed; `value` keeps the last answer. */
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}, pollIntervalMs = 2_000) {
  const client = usePageClient();
  const { value, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs });
  return { value: value as T | undefined, failed: stale ? (failure?.message ?? "Teammates isn't answering.") : undefined, refresh };
}

export const ROSTER = "workforce-roster";
export type Listed = { id: string; flow: string; name: string | null; standard: boolean };

const REDUCED = "(prefers-reduced-motion: reduce)";
/** Whether the user asked for less motion. CSS covers itself; use this for motion made in code. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(REDUCED);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    },
    () => window.matchMedia(REDUCED).matches,
  );
}

/** Teammates opens a tall sheet at its end, as it does a conversation. Put this ref on the sheet's outer element to start at its beginning, and again whenever `view` changes. */
export function useStartAtTop(view: string) {
  const release = useRef<() => void>(undefined);
  return useCallback((node: HTMLElement | null) => {
    release.current?.();
    release.current = undefined;
    if (node === null) return;
    const toTop = () => {
      for (let up = node.parentElement; up !== null; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
    };
    // What a slow read brings in moves the sheet to its end again, so hold it until the user does something.
    // Not for ever: a screen reader or the browser's own menu can scroll without any of these.
    const acts = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    const stop = () => {
      clearTimeout(limit);
      document.removeEventListener("scroll", toTop, true);
      for (const act of acts) document.removeEventListener(act, stop, true);
    };
    const limit = setTimeout(stop, 10_000);
    document.addEventListener("scroll", toTop, true);
    for (const act of acts) document.addEventListener(act, stop, { capture: true, passive: true });
    toTop();
    release.current = stop;
  }, [view]);
}

/** For an element whose content changes under a drag: while `on` it keeps the tallest height it had, so what is below it stays put. */
export function useHeld<T extends HTMLElement>(on: boolean) {
  const node = useRef<T>(null);
  useLayoutEffect(() => {
    const element = node.current;
    if (element === null) return;
    element.style.minHeight = on ? `${element.offsetHeight}px` : "";
  });
  return node;
}

/** What Teammates may hand a sheet to open other things with. When it is missing, draw plain text: nothing may need it. */
export type Openers = { readonly openTask?: (task: { sessionId: string; taskId: string }) => void };
