/**
 * What the plugin's screens share with the page: its connection, a live read, and a way to run
 * the plugin's actions. Only the page's own libraries.
 */
import { useCallback, useMemo, useRef } from "react";
import { createClient, viewRef, type Client } from "@flow-state-dev/client";
import { useFlowContext, useView } from "@flow-state-dev/react";

/** The page's own connection: its user, address and fetcher. */
export function usePageClient(): Client {
  const { userId, baseUrl, apiPath, fetcher } = useFlowContext();
  return useMemo(() => createClient({ userId: userId!, baseUrl: baseUrl ?? "", apiPath, fetcher }), [userId, baseUrl, apiPath, fetcher]);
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
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}, every = 2_000) {
  const client = usePageClient();
  const { value, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs: every });
  return { value: value as T | undefined, failed: stale ? (failure?.message ?? "Teammates isn't answering.") : undefined, refresh };
}

/** Run an action of flow `flow`; resolves with its answer once it finished. */
export function useRun(flow: string) {
  const client = usePageClient();
  return useCallback(
    async <T = unknown>(action: string, input: Record<string, unknown> = {}, pollMs = 100): Promise<T> => {
      const sent = await client.flow(flow).send(action, input, { sessionId: newId(flow) });
      const done = await sent.result({ pollMs });
      if (done.status !== "completed") throw new Error(done.error?.message ?? "That didn't work. Try again.");
      return done.output as T;
    },
    [client, flow],
  );
}

/** Teammates opens a tall sheet at its end, as it does a conversation. Put this ref on the sheet's outer element to start at its beginning. */
export function useStartAtTop() {
  const leave = useRef<() => void>(undefined);
  return useCallback((node: HTMLElement | null) => {
    leave.current?.();
    leave.current = undefined;
    if (node === null) return;
    const toTop = () => {
      for (let up = node.parentElement; up !== null; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
    };
    // What arrives late moves the sheet to its end again, so hold it until the user does something.
    const acts = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    const stop = () => {
      document.removeEventListener("scroll", toTop, true);
      for (const act of acts) document.removeEventListener(act, stop, true);
    };
    document.addEventListener("scroll", toTop, true);
    for (const act of acts) document.addEventListener(act, stop, { capture: true, passive: true });
    toTop();
    leave.current = stop;
  }, []);
}

/** What Teammates may hand a sheet, a panel tab or a reply button to open other things with. When one is missing, draw plain text: nothing may need it. */
export type Links = {
  readonly openTeammate?: (workerId: string) => void;
  readonly openTask?: (task: { sessionId: string; taskId: string }) => void;
  readonly openSheet?: (key: string, item?: string) => void;
};
