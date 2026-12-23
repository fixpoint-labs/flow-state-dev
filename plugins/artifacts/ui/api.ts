/** The plugin's data as its screens read and change it, and how they put work to Maker. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { viewRef, type Client } from "@flow-state-dev/client";
import type { Artifact, Listed } from "./rules";
import { mainScreenOpener, type MainScreenLinks } from "./shared/main-screen";
import { errorText, useLive, usePageClient, useRun, useTeam } from "./shared/page";

const FLOW = "artifacts";
export const SHEET = "artifacts/main";
export const MAKER = "teammates.artifacts-maker";

/** Every artifact in short, newest change first. */
export function useList() {
  const { value, failed, refresh } = useLive<{ artifacts: readonly Listed[] }>(FLOW, "list");
  return { artifacts: value?.artifacts, failed, refresh };
}

/** One artifact with its versions. `null` once it was deleted. */
export function useOne(id: string) {
  const { value, failed, refresh } = useLive<{ artifact: Artifact | null }>(FLOW, "one", { id });
  return { artifact: value?.artifact, failed, refresh };
}

type Answer = { readonly ok: boolean; readonly said?: string; readonly id?: string; readonly version?: number };
/** Run an action; a refusal is thrown in its own words. */
export function useAct() {
  const run = useRun(FLOW);
  return useCallback(
    async (action: string, input: Record<string, unknown> = {}): Promise<Answer> => {
      const answer = await run<Answer>(action, input);
      if (!answer.ok) throw new Error(answer.said ?? "That didn’t work. Try again.");
      return answer;
    },
    [run],
  );
}

/** Content already read. A version never changes, so once is enough. The last few, since one can be large. */
const held = new Map<string, string>();
const HELD = 12;
/** One version's content. */
export function useContent(key: string) {
  const client = usePageClient();
  const [read, setRead] = useState<{ key: string; text?: string; failed?: string }>({ key: "" });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (held.has(key)) return;
    let current = true;
    setRead({ key });
    client
      .view(viewRef(FLOW, "content"), { key } as never)
      .then(({ value }) => {
        const { text } = value as { text: string | null };
        if (text === null) throw new Error("This version isn’t kept any more.");
        held.set(key, text);
        if (held.size > HELD) held.delete(held.keys().next().value!);
        if (current) setRead({ key, text });
      })
      .catch((error: unknown) => current && setRead({ key, failed: errorText(error) }));
    return () => {
      current = false;
    };
  }, [client, key, tries]);
  const own = read.key === key ? read : undefined;
  return { text: held.get(key) ?? own?.text, failed: own?.failed, retry: () => setTries((n) => n + 1) };
}

/** A teammate's name for its id; "You" for none. */
export function useNames(): (id: string) => string {
  const team = useTeam();
  return useCallback(
    (id) => {
      if (id === "") return "You";
      const last = id.split(".").at(-1)!;
      return team?.find((one) => one.id === id)?.name ?? (last === "artifacts-maker" ? "Maker" : last.charAt(0).toUpperCase() + last.slice(1).replace(/-/g, " "));
    },
    [team],
  );
}

/** Opens the main screen of another plugin, or nothing when it isn't installed or can't be opened from here. */
export function useOther(slug: string, { openPage, openSheet }: MainScreenLinks): ((item?: string) => void) | undefined {
  const paged = openPage !== undefined;
  const { value } = useLive<readonly { key: string }[]>("app-ui", "fills", { slot: paged ? "teammates.pages" : "teammates.sheets" });
  return value?.some((one) => one.key === (paged ? slug : `${slug}/main`)) ? mainScreenOpener({ openPage, openSheet }, slug) : undefined;
}

// --- Work put to Maker. It goes on when the sheet closes or the page reloads, so it is kept with the page and not a screen.

/** Something Maker was asked for: a change to artifact `about`, or "" for something new. */
export interface Order {
  readonly about: string;
  readonly text: string;
  readonly flow: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly state: "working" | "done" | "failed";
  /** Maker's words once it is done, or what went wrong. */
  readonly said?: string;
}
const STORED = "artifacts.orders";
const readOrders = (): readonly Order[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORED) ?? "[]");
    return Array.isArray(stored) ? (stored as Order[]) : [];
  } catch {
    return [];
  }
};
let orders: readonly Order[] | undefined;
const listeners = new Set<() => void>();
const allOrders = (): readonly Order[] => (orders ??= readOrders());
function setOrders(next: readonly Order[]) {
  orders = next;
  localStorage.setItem(STORED, JSON.stringify(next));
  for (const tell of listeners) tell();
}
const subscribe = (tell: () => void) => {
  listeners.add(tell);
  // Another window, or another part of this page, asked or finished.
  const elsewhere = (event: StorageEvent) => {
    if (event.key !== STORED) return;
    orders = readOrders();
    tell();
  };
  window.addEventListener("storage", elsewhere);
  return () => {
    listeners.delete(tell);
    window.removeEventListener("storage", elsewhere);
  };
};

/** Requests this page is waiting on already. */
const followed = new Set<string>();
function follow(client: Client, one: Order) {
  if (followed.has(one.requestId)) return;
  followed.add(one.requestId);
  const end = (state: "done" | "failed", said: string) => setOrders(allOrders().map((other) => (other.requestId === one.requestId ? { ...other, state, said } : other)));
  client
    .flow(one.flow)
    .request(one.requestId)
    .result()
    .then((result) => (result.status === "completed" ? end("done", typeof result.output === "string" ? result.output : "") : end("failed", result.error?.message ?? "Maker stopped before it was done.")))
    .catch((error: unknown) => {
      followed.delete(one.requestId);
      end("failed", errorText(error));
    });
}

type Row = { id: string; flow: string };
async function post(client: Client, message: string, session: string): Promise<{ flow: string; sessionId: string; requestId: string }> {
  const roster = (await client.view(viewRef("workforce-roster", "roster"))).value as Row[];
  const maker = roster.find((one) => one.id === MAKER);
  if (maker === undefined) throw new Error("Maker isn’t on your team any more.");
  // A change goes on in the conversation that made the artifact, when that was Maker's.
  const theirs = session === "" ? [] : ((await client.view(viewRef("workforce-roster", "workerSessions"), { worker: MAKER } as never)).value as { id: string }[]);
  const sessionId = theirs.some((one) => one.id === session) ? session : (await client.flow(maker.flow).createSession({ state: { workerId: MAKER } })).id;
  const sent = await client.flow(maker.flow).send("respond", { message }, { sessionId });
  return { flow: maker.flow, sessionId, requestId: sent.id };
}

/** What Maker was asked about `about`, and a way to ask. */
export function useMaker(about: string) {
  const client = usePageClient();
  const all = useSyncExternalStore(subscribe, allOrders);
  const mine = useMemo(() => all.find((one) => one.about === about), [all, about]);
  useEffect(() => {
    for (const one of all) if (one.state === "working") follow(client, one);
  }, [client, all]);
  const forget = useCallback(() => setOrders(allOrders().filter((one) => one.about !== about)), [about]);
  const send = useCallback(
    async (text: string, message: string, session = "") => {
      const sent = await post(client, message, session);
      setOrders([...allOrders().filter((one) => one.about !== about), { about, text, state: "working", ...sent }]);
    },
    [client, about],
  );
  return { order: mine, send, forget };
}
