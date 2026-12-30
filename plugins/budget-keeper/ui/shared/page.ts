/**
 * What the plugin's screens share with the page: its connection, a live read, and a way to run
 * the plugin's actions. Only the page's own libraries.
 */
import { useCallback, useMemo } from "react";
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
  return UNREACHABLE.test(text) ? "Workstation isn't answering. Try again in a moment." : text;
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
  return { value: value as T | undefined, failed: stale ? (failure?.message ?? "Workstation isn't answering.") : undefined, refresh };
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

/** What the page hands on to open other things with. The sample has no tasks to open, so there it is missing: draw plain text. */
export type Links = {
  readonly openTask?: (task: { sessionId: string; taskId: string }) => void;
};
