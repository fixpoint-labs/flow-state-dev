/**
 * What the plugin's screens share with the page: its connection and a live read. Only the page's own libraries.
 */
import { useSyncExternalStore } from "react";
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
  return UNREACHABLE.test(text) ? "Workstation isn't answering. Try again in a moment." : text;
}

/** The view `name` of flow `flow`, kept current. `failure` is set while the last read failed; `value` keeps the last answer. */
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}) {
  const client = usePageClient();
  const { value, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs: 2_000 });
  return { value: value as T | undefined, failed: stale ? (failure?.message ?? "Workstation isn't answering.") : undefined, refresh };
}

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

/** What Workstation may hand a sheet, a panel tab or a reply button to open other things with. When one is missing, draw plain text: nothing may need it. */
export type Links = {
  readonly openTeammate?: (workerId: string) => void;
  readonly openTask?: (task: { sessionId: string; taskId: string }) => void;
  readonly openSheet?: (key: string, item?: string) => void;
};
