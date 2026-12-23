/**
 * What the plugin's screens share with the page: its connection, a live read, a way to run the
 * plugin's actions, and a way to put a message to a teammate. Only the page's own libraries.
 */
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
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
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}) {
  const client = usePageClient();
  const { value, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs: 2_000 });
  return { value: value as T | undefined, failed: stale ? (failure?.message ?? "Teammates isn't answering.") : undefined, refresh };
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
type Listed = { id: string; flow: string; name: string | null; standard: boolean };

/** Everyone on the team, live. */
export const useTeam = () => useLive<Listed[]>(ROSTER, "roster").value;

/** The id of `worker`'s one conversation with this user, as Teammates computes it, so both open the same one. */
async function conversationId(userId: string, orgId: string, flow: string, worker: string): Promise<string> {
  const text = JSON.stringify(["worker-session/1", userId, orgId, flow, [["worker", worker]]]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `wks_${Array.from(digest.subarray(0, 20), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Put `message` to teammate `worker` in its own conversation, as if they typed it there.
 * Resolves once it was taken, not once it is answered: `client.flow(flow).request(requestId).result()` waits for that.
 */
export async function messageTeammate(client: Client, worker: string, message: string): Promise<{ flow: string; sessionId: string; requestId: string }> {
  const [roster, { orgId }] = await Promise.all([client.view(viewRef(ROSTER, "roster")).then((read) => read.value as Listed[]), client.flow(ROSTER).identity()]);
  const found = roster.find((entry) => entry.id === worker && !entry.standard) ?? roster.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  const sessionId = await conversationId(client.userId, orgId, found.flow, worker);
  await client
    .flow(found.flow)
    .createSession({ sessionId, state: { workerId: worker } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
  const sent = await client.flow(found.flow).send("respond", { message }, { sessionId });
  return { flow: found.flow, sessionId, requestId: sent.id };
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

/**
 * Teammates keeps a sheet at its end, as it does a conversation, and follows what is added there. A
 * room adds on top. Put this ref on the sheet's outer element: it starts at the beginning, and
 * after that only the user scrolls it.
 */
export function useStartAtTop() {
  const leave = useRef<() => void>(undefined);
  return useCallback((node: HTMLElement | null) => {
    leave.current?.();
    leave.current = undefined;
    if (node === null) return;
    const kept = new Map<EventTarget, number>();
    let until = 0;
    // The user's own scrolling: a wheel, a finger, a key, or the frame around the sheet.
    const mine = (event: Event) => {
      const inside = event.type === "pointerdown" && node.contains(event.target as Node);
      until = Math.max(until, performance.now() + (inside ? 0 : event.type === "keydown" ? 400 : 1_500));
    };
    const onScroll = ({ target }: Event) => {
      if (!(target instanceof HTMLElement) || !target.contains(node)) return;
      const was = kept.get(target) ?? 0;
      if (performance.now() < until || target.scrollTop <= was) kept.set(target, target.scrollTop);
      else target.scrollTop = was;
    };
    const heard = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const type of heard) document.addEventListener(type, mine, { capture: true, passive: true });
    document.addEventListener("scroll", onScroll, true);
    for (let up = node.parentElement; up !== null; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
    leave.current = () => {
      for (const type of heard) document.removeEventListener(type, mine, true);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, []);
}

/** What Teammates may hand a sheet, a panel tab or a reply button to open other things with. When one is missing, draw plain text: nothing may need it. */
export type Links = {
  readonly openTeammate?: (workerId: string) => void;
  readonly openTask?: (task: { sessionId: string; taskId: string }) => void;
  readonly openSheet?: (key: string, item?: string) => void;
};
