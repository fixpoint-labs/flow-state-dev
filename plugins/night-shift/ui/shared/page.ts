/**
 * What the plugin's screens share with the page: its connection, a live read, a way to run the
 * plugin's actions, and the user's conversation with a teammate. Only the page's own libraries.
 */
import { useCallback, useRef } from "react";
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
export function useLive<T>(flow: string, name: string, input: Record<string, unknown> = {}, enabled = true) {
  const client = usePageClient();
  const { value, failure, stale, refresh } = useView(viewRef(flow, name), input as never, { client, pollIntervalMs: 2_000, enabled });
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

/** A conversation of the plugin's own with a teammate, beside the one the user opens in Teammates. */
export interface OwnConversation {
  /** Tells it apart from the teammate's other conversations: the same name opens the same one. */
  readonly name: string;
  /** Tools its teammate goes without there, for as long as it lives. */
  readonly disabledTools: readonly string[];
}

/** The id of `worker`'s one conversation with this user, as Teammates computes it, so both open the same one; or of the plugin's `own`. */
async function conversationId(userId: string, orgId: string, flow: string, worker: string, own?: string): Promise<string> {
  // A page served over plain HTTP from another machine has no `subtle`, and Teammates can't open a conversation there either.
  if (crypto.subtle === undefined) throw new Error("Teammates can only reach a teammate from here over HTTPS, or on the computer it runs on.");
  const text = JSON.stringify(["worker-session/1", userId, orgId, flow, [["worker", worker], ...(own === undefined ? [] : [["own", own]])]]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  // `wks_` is for the one conversation Teammates works out itself: the server takes no other under it.
  return `${own === undefined ? "wks" : "own"}_${Array.from(digest.subarray(0, 20), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

type Conversation = { flow: string; sessionId: string };
const opened = new Map<string, Promise<Conversation>>();

/** The user's own conversation with teammate `worker`, or the plugin's `own`, opened when there is none yet. Asked for once per page. */
export function conversationWith(client: Client, worker: string, own?: OwnConversation): Promise<Conversation> {
  const key = `${client.userId} ${worker} ${own?.name ?? ""}`;
  const known = opened.get(key) ?? openConversation(client, worker, own);
  opened.set(key, known);
  known.catch(() => opened.delete(key));
  return known;
}

/** Teammate `worker` as the team lists them now. */
export async function teammateOf(client: Client, worker: string): Promise<Listed> {
  const roster = (await client.view(viewRef(ROSTER, "roster"))).value as Listed[];
  const found = roster.find((entry) => entry.id === worker && !entry.standard) ?? roster.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  return found;
}

async function openConversation(client: Client, worker: string, own?: OwnConversation): Promise<Conversation> {
  const [found, { orgId }] = await Promise.all([teammateOf(client, worker), client.flow(ROSTER).identity()]);
  const sessionId = await conversationId(client.userId, orgId, found.flow, worker, own?.name);
  await client
    .flow(found.flow)
    .createSession({ sessionId, state: { workerId: worker, ...(own === undefined ? {} : { disabledTools: own.disabledTools }) } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
  return { flow: found.flow, sessionId };
}

/** Teammates opens a tall sheet at its end, as it does a conversation. Put this ref on the sheet's outer element to start at its beginning. */
export function useStartAtTop() {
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
  }, []);
}

/** What Teammates may hand a sheet, a panel tab or a reply button to open other things with. When one is missing, draw plain text: nothing may need it. */
export type Links = {
  readonly openTeammate?: (workerId: string) => void;
  readonly openTask?: (task: { sessionId: string; taskId: string }) => void;
  readonly openSheet?: (key: string, item?: string) => void;
};
