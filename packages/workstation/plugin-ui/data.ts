/** How a plugin's screen reads and writes: its flow's views and actions, the team, and a message to a teammate, all through the page's one client. */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { viewRef, type Client } from "@flow-state-dev/client";
import { saysNothing } from "@flow-state-dev/client/internal";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { useClient, useView } from "@flow-state-dev/react";
import { createWorkforceClient, rosterView } from "@flow-state-dev/workforce/browser";
import { answersOf, type Kept } from "./kept";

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

/**
 * The view `name` of flow `flow`, kept current. `value` keeps the last answer, also while the screen
 * is closed: opened again, it starts from that one and reads anew behind it, unless that one says
 * there is nothing (no rows, or `null`), which is `undefined` until the read lands. `failed` says why the
 * last read failed, while it is out of date. `answered` is false until a read since the screen opened
 * lands or fails, so until then `value` is from before: wait for it to start work on what was read.
 * `enabled: false` reads nothing, and `every` is the milliseconds between reads (2,000).
 */
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}, { enabled = true, every = 2_000 }: { enabled?: boolean; every?: number } = {}) {
  const { value, kept, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client: useClient(), pollIntervalMs: every, enabled });
  return { value: value as T | undefined, failed: stale ? errorText(failure?.message ?? NOT_ANSWERING) : undefined, answered: (value !== undefined && !kept) || failure !== undefined, refresh };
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

/** How often an open screen looks whether its answer has gone stale. */
const LOOK_MS = 5_000;
/** How long a read may take before it is asked again, as one that will never end. */
const GIVE_UP_MS = 120_000;

/**
 * What action `action` of flow `flow` answers to `input`, for data that no view has, such as what
 * another service holds. The last answer shows at once, also when the screen is opened again, and is
 * read anew behind it once it is `staleAfter` milliseconds old (a minute), or when `when` changes.
 * One that old which says there is nothing isn't shown to a screen that opens: it waits for the read.
 * Screens that ask the same share one read. `failed` says why the last
 * read failed, `at` is when `value` was read, and `again` reads it now. The action runs without a
 * press, so it must only read.
 */
export function useAnswer<T>(flow: string, action: string, input: Record<string, unknown> = {}, { staleAfter = 60_000, when = "" }: { staleAfter?: number; when?: string } = {}) {
  const answers = answersOf(useClient());
  const run = useRun(flow);
  const body = JSON.stringify(input);
  const key = JSON.stringify(["action", flow, action, body]);
  const kept = useSyncExternalStore(answers.watch, () => answers.get(key));
  const again = useCallback(() => {
    const asked = { triedAt: Date.now(), when };
    answers.set(key, { ...asked, busy: true, failed: undefined });
    // Of two reads on their way, only the later one may answer.
    const settle = (next: Partial<Kept>) => {
      const now = answers.get(key);
      if (now.triedAt === asked.triedAt && now.when === when) answers.set(key, { ...next, busy: false });
    };
    run<T>(action, JSON.parse(body) as Record<string, unknown>).then((value) => settle({ value, at: Date.now() }), (error: unknown) => settle({ failed: errorText(error) }));
  }, [answers, run, key, action, body, when]);
  useEffect(() => {
    const look = () => {
      const now = answers.get(key);
      const wait = now.busy === true ? Math.max(staleAfter, GIVE_UP_MS) : staleAfter;
      if (!document.hidden && Date.now() - (now.triedAt ?? 0) >= wait) again();
    };
    // `when` is compared once, not at each look: two screens with a different one would take turns reading.
    const first = answers.get(key);
    if (first.triedAt === undefined || first.when !== when) again();
    else look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [answers, key, when, staleAfter, again]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- when this screen began to ask `key`
  const openedAt = useMemo(() => Date.now(), [key]);
  const waits = kept.failed === undefined && openedAt - (kept.at ?? openedAt) >= staleAfter && saysNothing(kept.value);
  return { value: waits ? undefined : (kept.value as T | undefined), failed: kept.failed, busy: kept.busy === true || kept.triedAt === undefined, at: kept.at, again };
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
