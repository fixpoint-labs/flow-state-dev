/** What the screens read, all of it through the DevTool's debug reads. Nothing here writes. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { useClient, useFlowContext } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/workstation/plugin-ui";
import type { Address, OpenRecord, Resource, StoredRecord } from "./model";

/** Why a read has no answer, when the reason isn't a fault: the DevTool is off, or this Workstation can't do it yet. */
export type Closed = "off" | "old";
type Failure = { closed?: Closed; words: string };

function failureOf(error: unknown): Failure {
  const status = (error as { status?: number } | null)?.status;
  const code = (error as { body?: { error?: string } } | null)?.body?.error;
  if (status === 403 && code?.startsWith("debug_endpoints")) return { closed: "off", words: "The DevTool is off." };
  // An older server has no such route; one that has it names what it didn't find.
  if (status === 404 && code?.endsWith("_not_found") !== true) return { closed: "old", words: "Workstation is too old." };
  return { words: errorText(error) };
}

const EVERY_MS = 15_000;
/** Past this a read is given up on, with a word and a way to try again. */
const GIVE_UP_MS = 60_000;

const inTime = <T>(read: () => Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Workstation took more than a minute to answer.")), GIVE_UP_MS);
  });
  return Promise.race([Promise.resolve().then(read), late]).finally(() => clearTimeout(timer));
};

/**
 * Read now, again when `key` changes, and again while the window is looked at,
 * 15 seconds after the last read ended (longer after a slow one). A new `key`
 * drops the last answer; a failed re-read keeps it.
 */
function useRead<T>(key: string, read: (client: Client) => Promise<T>) {
  const client = useClient();
  const [state, setState] = useState<{ key: string; value?: T; failure?: Failure; busy: boolean }>({ key, busy: true });
  const latest = useRef(read);
  latest.current = read;
  const turn = useRef(0);
  /** When the timer may read again. Never while a read is under way: starting over each time, a slow one would never land. */
  const due = useRef(Infinity);
  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    const began = Date.now();
    due.current = Infinity;
    setState((now) => (now.key === key ? { ...now, busy: true } : { key, busy: true }));
    const next = await inTime(() => latest.current(client)).then(
      (value) => ({ value, failure: undefined }),
      (error: unknown) => ({ failure: failureOf(error) }),
    );
    if (mine !== turn.current) return;
    due.current = Date.now() + Math.max(EVERY_MS, 20 * (Date.now() - began));
    setState((now) => ({ ...now, ...next, busy: false }));
  }, [client, key]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => document.visibilityState === "visible" && Date.now() >= due.current && void refresh(), 1_000);
    return () => {
      turn.current += 1;
      clearInterval(timer);
    };
  }, [refresh]);
  const current = state.key === key ? state : { key, busy: true };
  return { value: current.value as T | undefined, failure: current.failure as Failure | undefined, busy: current.busy, refresh };
}

const supported = (client: Client): Client["debug"] => {
  if (typeof (client.debug as Partial<Client["debug"]> | undefined)?.fetchStoredRecord !== "function") throw Object.assign(new Error("Workstation is too old."), { status: 404 });
  return client.debug;
};

type Stored = ReturnType<Client["debug"]["listStored"]>;
/** The list read under way, by whose it is. On the page itself: the sidebar's list and the page are built apart, so a variable here would be one each. */
const underWay = ((globalThis as { [key: symbol]: unknown })[Symbol.for("resource-explorer.stored")] ??= new Map()) as Map<string, Stored>;

/** Everything stored, by count and size. The list and the page open together, so they share one read. */
export const useStored = () => {
  const { userId, baseUrl } = useFlowContext();
  const whose = JSON.stringify([userId, baseUrl]);
  return useRead("stored", (client) => {
    const known = underWay.get(whose);
    if (known !== undefined) return known;
    const answer = inTime(() => supported(client).listStored()).finally(() => underWay.delete(whose));
    underWay.set(whose, answer);
    return answer;
  });
};

/** Where the store keeps it all, and how big that is. */
export const useStorage = () => useRead("storage", (client) => client.debug.storage().then(({ storage }) => storage));

/** As many records as the page draws at once. Past it, a search narrows. */
export const MOST = 500;

/** The names and sizes of the first `limit` records of `resource` whose name contains `search`, and whether there are more. */
export const useRecords = (resource: Resource, search: string, limit: number) =>
  useRead<{ records: StoredRecord[]; more: boolean }>(JSON.stringify([resource.flow, resource.ref, search]), async (client) => {
    const page = await client.debug.listStoredRecords(resource.flow, resource.ref, { limit, ...(search === "" ? {} : { topic: search }) });
    return { records: page.items, more: page.nextCursor !== null };
  });

/** What one record holds. `null`: it isn't stored (any more). */
export const useRecord = (resource: Resource, key: string) =>
  useRead<OpenRecord | null>(JSON.stringify([resource.flow, resource.ref, key]), (client) =>
    client.debug.fetchStoredRecord(resource.flow, resource.ref, key).catch((error: unknown) => {
      if ((error as { body?: { error?: string } } | null)?.body?.error === "record_not_found") return null;
      throw error;
    }),
  );

/** One record's text. */
export const useText = (resource: Resource, record: OpenRecord) =>
  useRead(JSON.stringify([resource.flow, resource.ref, record.storageKey]), (client) => client.debug.fetchStoredContent(resource.flow, resource.ref, record.storageKey));

export const resourceAt = (resources: readonly Resource[], address: Address): Resource | undefined => resources.find((one) => one.flow === address.flow && one.ref === address.ref);
