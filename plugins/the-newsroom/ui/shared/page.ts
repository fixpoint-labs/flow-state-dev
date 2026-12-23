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

/** How long after a key, wheel or press a scroll still counts as the user's, in milliseconds. */
const BY_HAND_MS = 700;
/**
 * Teammates keeps a sheet at its end, as it does a conversation: it opens there, and goes there when
 * something is added. Put this ref on the sheet's outer element to start at its beginning and stay
 * where the user scrolled to while the screen changes by itself.
 */
export function useSteadyScroll() {
  const undo = useRef<() => void>(undefined);
  return useCallback((node: HTMLElement | null) => {
    undo.current?.();
    undo.current = undefined;
    if (node === null) return;
    let place = 0;
    let touched = -Infinity;
    /** The button is down: on the scrollbar, say, which sends nothing while it is dragged. */
    let pressed = false;
    for (let up = node.parentElement; up !== null; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
    const hold = (scrolled: HTMLElement) => {
      if (scrolled.scrollTop === place) return;
      if (pressed || performance.now() - touched < BY_HAND_MS) place = scrolled.scrollTop;
      else scrolled.scrollTop = place;
    };
    const onScroll = (event: Event) => {
      const at = event.target;
      if (at instanceof HTMLElement && at !== node && at.contains(node)) hold(at);
    };
    const onInput = (event: Event) => {
      touched = performance.now();
      if (event instanceof PointerEvent) pressed = event.type === "pointerdown";
    };
    // The end of a scrollbar's drag isn't always told, but the next move without a button is.
    const onMove = (event: PointerEvent) => void (event.buttons === 0 && (pressed = false));
    const inputs = ["wheel", "touchmove", "keydown", "pointerdown", "pointerup", "pointercancel"] as const;
    for (const name of inputs) window.addEventListener(name, onInput, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove, true);
    document.addEventListener("scroll", onScroll, true);
    undo.current = () => {
      for (const name of inputs) window.removeEventListener(name, onInput, true);
      window.removeEventListener("pointermove", onMove, true);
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
