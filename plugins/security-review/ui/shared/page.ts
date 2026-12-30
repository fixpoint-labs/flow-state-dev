/**
 * What the plugin's screens share with the page: its connection, a live read, a way to run the
 * plugin's actions, and a way to put a message to a teammate. Only the page's own libraries.
 */
import { useCallback } from "react";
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

/** A new id with `prefix`. `randomUUID` is missing on a page served over plain HTTP from another machine. */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The view `name` of flow `flow`, kept current. `failure` is set while the last read failed; `value` keeps the last answer. */
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}, on = true) {
  const client = usePageClient();
  const { value, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs: 2_000, enabled: on });
  return { value: value as T | undefined, failed: stale ? (failure?.message ?? "Workstation isn't answering.") : undefined, refresh };
}

/** Run an action of flow `flow`; resolves with its answer once it finished. */
export function useRun(flow: string) {
  const client = usePageClient();
  return useCallback(
    async <T = unknown>(action: string, input: Record<string, unknown> = {}): Promise<T> => {
      const sent = await client.flow(flow).send(action, input, { sessionId: newId(flow) });
      const done = await sent.result({ pollMs: 100 });
      if (done.status !== "completed") throw new Error(done.error?.message ?? "That didn't work. Try again.");
      return done.output as T;
    },
    [client, flow],
  );
}

const ROSTER = "workforce-roster";
type Listed = { id: string; flow: string; name: string | null; standard: boolean; settings: Readonly<Record<string, unknown>> };

/** Everyone on the team, live. */
export const useTeam = () => useLive<Listed[]>(ROSTER, "roster").value;

/** The id of `worker`'s one conversation with this user, as Workstation computes it, so both open the same one. */
async function conversationId(userId: string, orgId: string, flow: string, worker: string): Promise<string> {
  const text = JSON.stringify(["worker-session/1", userId, orgId, flow, [["worker", worker]]]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `wks_${Array.from(digest.subarray(0, 20), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The conversation `worker` has with this user, opened when there is none yet. */
export async function conversationWith(client: Client, worker: string): Promise<{ flow: string; sessionId: string }> {
  const [roster, { orgId }] = await Promise.all([client.view(viewRef(ROSTER, "roster")).then((read) => read.value as Listed[]), client.flow(ROSTER).identity()]);
  const found = roster.find((entry) => entry.id === worker && !entry.standard) ?? roster.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  const open = (await client.view(viewRef(ROSTER, "workerSessions"), { worker } as never)).value as { id: string; isDefault?: boolean }[];
  const main = open.find((one) => one.isDefault === true);
  if (main !== undefined) return { flow: found.flow, sessionId: main.id };
  const sessionId = await conversationId(client.userId, orgId, found.flow, worker);
  await client
    .flow(found.flow)
    .createSession({ sessionId, state: { workerId: worker } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
  return { flow: found.flow, sessionId };
}

/** What Workstation may hand a page to open other things with. When one is missing, draw plain text: nothing may need it. */
export type Links = {
  readonly openTask?: (task: { sessionId: string; taskId: string }) => void;
};
