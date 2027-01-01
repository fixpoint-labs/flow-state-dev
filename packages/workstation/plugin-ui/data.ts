/** How a plugin's screen reads and writes: its flow's views and actions, the team, and a message to a teammate, all through the page's one client. */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { viewRef, type Client } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useClient, useView } from "@flow-state-dev/react";
import { createWorkforceClient, rosterView } from "@flow-state-dev/workforce/browser";

/** What Chrome, Firefox and Safari say when a request can't reach its server. */
const UNREACHABLE = /^(Failed to fetch|NetworkError when attempting|Load failed)/;
const NOT_ANSWERING = "Workstation isn't answering.";
/** A thrown value in words for the user. */
export function errorText(error: unknown): string {
  const text = error instanceof Error && error.message !== "" ? error.message : String(error);
  return UNREACHABLE.test(text) ? `${NOT_ANSWERING} Try again in a moment.` : text;
}

/** A new id with `prefix`. `randomUUID` is missing on a page served over plain HTTP from another machine. */
export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** How many answers a page keeps: enough for every tab the user goes between. */
const MOST_KEPT = 200;
/** The last answers read through each client, the one used longest ago first, so a screen that is opened again starts from them. */
const answers = new WeakMap<Client, Map<string, unknown>>();

function keep(client: Client, key: string, value: unknown): void {
  const kept = answers.get(client) ?? new Map<string, unknown>();
  answers.set(client, kept);
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!);
}

/**
 * The view `name` of flow `flow`, kept current. `value` keeps the last answer, also while the screen
 * is closed: opened again, it starts from that one and reads anew behind it. `failed` says why the
 * last read failed, while it is out of date. `answered` is false until a read since the screen opened
 * lands or fails, so until then `value` is from before: wait for it to start work on what was read.
 * `enabled: false` reads nothing, and `every` is the milliseconds between reads (2,000).
 */
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}, { enabled = true, every = 2_000 }: { enabled?: boolean; every?: number } = {}) {
  const client = useClient();
  const { value: read, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs: every, enabled });
  const key = JSON.stringify([flow, name, input]);
  useEffect(() => {
    if (read !== undefined) keep(client, key, read);
  }, [client, key, read]);
  const value = (read !== undefined || !enabled ? read : answers.get(client)?.get(key)) as T | undefined;
  return { value, failed: stale ? errorText(failure?.message ?? NOT_ANSWERING) : undefined, answered: read !== undefined || failure !== undefined, refresh };
}

/** Run an action of flow `flow`: resolves with its answer once it finished, and rejects with its reason. */
export function useRun(flow: string) {
  const client = useClient();
  return useCallback(
    async <T = unknown>(action: string, input: Record<string, unknown> = {}): Promise<T> => {
      const sent = await client.flow(flow).send(action, input, { sessionId: oneOffSessionId() });
      const done = await sent.result({ pollMs: 100 });
      if (done.status !== "completed") throw new Error(done.error?.message ?? "That didn't work. Try again.");
      return done.output as T;
    },
    [client, flow],
  );
}

/** Everyone on the team, live; `undefined` until the first read. */
export function useTeam() {
  return useView(rosterView, undefined, { client: useClient(), pollIntervalMs: 2_000 }).value;
}

/**
 * Put `message` to teammate `worker` as if the user typed it: in the conversation Workstation opens for
 * that teammate, or in `sessionId`, another of the user's with them, made if there is none yet. Send only
 * what the user typed or agreed to. Resolves once it was taken, not once it is answered:
 * `client.flow(flow).request(requestId).result()` waits for that.
 */
export async function messageTeammate(client: Client, worker: string, message: string, { sessionId }: { sessionId?: string } = {}): Promise<{ flow: string; sessionId: string; requestId: string }> {
  // A page served over plain HTTP from another machine has no `subtle`, which a conversation's id is worked out with.
  if (sessionId === undefined && globalThis.crypto?.subtle === undefined) throw new Error("Workstation can reach a teammate from here only over HTTPS, or on the computer it runs on.");
  const workforce = createWorkforceClient(client);
  const team = await workforce.roster();
  const found = team.find((entry) => entry.id === worker && !entry.standard) ?? team.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  const to = sessionId ?? (await workforce.ensureWorkerSession({ worker })).id;
  const { requestId } = await workforce.send(to, message).catch(async (error: { status?: number }) => {
    // 404: a conversation of the caller's own that isn't there yet, and nothing was sent.
    if (sessionId === undefined || error.status !== 404) throw error;
    await client.flow(found.flow).createSession({ sessionId, state: { workerId: worker } }).catch((late: { status?: number }) => {
      if (late.status !== 409) throw late; // 409: another message made it meanwhile.
    });
    return workforce.send(to, message);
  });
  return { flow: found.flow, sessionId: to, requestId };
}

const REDUCED = "(prefers-reduced-motion: reduce)";
const watchReduced = (changed: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};
/** Whether the user asked for less motion. The parts' own CSS covers itself; use this for motion made in code. */
export const useReducedMotion = () => useSyncExternalStore(watchReduced, () => window.matchMedia(REDUCED).matches);
