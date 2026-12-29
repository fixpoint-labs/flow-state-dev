/** What the screens read, all of it through the DevTool's debug reads. Nothing here writes. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { nameOf, type Address, type Resource, type StoredRecord } from "./model";
import { errorText, usePageClient } from "./shared/page";

/** Why a read has no answer, when the reason isn't a fault: the DevTool is off, or this Teammates can't do it yet. */
export type Closed = "off" | "old";
type Failure = { closed?: Closed; words: string };

function failureOf(error: unknown): Failure {
  const status = (error as { status?: number } | null)?.status;
  const code = (error as { body?: { error?: string } } | null)?.body?.error;
  if (status === 403 && code?.startsWith("debug_endpoints")) return { closed: "off", words: "The DevTool is off." };
  // An older server has no such route; one that has it names what it didn't find.
  if (status === 404 && code !== "resource_not_found" && code !== "content_not_found") return { closed: "old", words: "Teammates is too old." };
  return { words: errorText(error) };
}

const EVERY_MS = 15_000;

/**
 * Read now, again when `key` changes, and every 15 seconds while the window is
 * looked at. A new `key` drops the last answer; a failed re-read keeps it.
 */
function useRead<T>(key: string, read: (client: Client) => Promise<T>) {
  const client = usePageClient();
  const [state, setState] = useState<{ key: string; value?: T; failure?: Failure; busy: boolean }>({ key, busy: true });
  const latest = useRef(read);
  latest.current = read;
  const turn = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    setState((now) => (now.key === key ? { ...now, busy: true } : { key, busy: true }));
    const next = await latest.current(client).then(
      (value) => ({ value, failure: undefined }),
      (error: unknown) => ({ failure: failureOf(error) }),
    );
    if (mine === turn.current) setState((now) => ({ ...now, ...next, busy: false }));
  }, [client, key]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => document.visibilityState === "visible" && void refresh(), EVERY_MS);
    return () => {
      turn.current += 1;
      clearInterval(timer);
    };
  }, [refresh]);
  const current = state.key === key ? state : { key, busy: true };
  return { value: current.value as T | undefined, failure: current.failure as Failure | undefined, busy: current.busy, refresh };
}

const supported = (client: Client): Client["debug"] => {
  if (typeof (client.debug as Partial<Client["debug"]> | undefined)?.listStored !== "function") throw Object.assign(new Error("Teammates is too old."), { status: 404 });
  return client.debug;
};

/** Everything stored, by count and size. */
export const useStored = () => useRead("stored", (client) => supported(client).listStored());

/** Where the store keeps it all, and how big that is. */
export const useStorage = () => useRead("storage", (client) => client.debug.storage().then(({ storage }) => storage));

/** As many records as the page draws at once. Past it, a search narrows. */
export const MOST = 500;

/** The first `limit` records of `resource` whose name contains `search`, and whether there are more. */
export const useRecords = (resource: Resource, search: string, limit: number) =>
  useRead<{ records: StoredRecord[]; more: boolean }>(JSON.stringify([resource.flow, resource.ref, search]), async (client) => {
    const page = await client.debug.listStoredRecords(resource.flow, resource.ref, { limit, ...(search === "" ? {} : { topic: search }) });
    return { records: page.items, more: page.nextCursor !== null };
  });

/** One record by its key, wherever it is in the list. `null`: it isn't stored (any more). */
export const useRecord = (resource: Resource, key: string) =>
  useRead<StoredRecord | null>(JSON.stringify([resource.flow, resource.ref, key]), async (client) => {
    const prefix = `${nameOf(resource.key)}/`;
    const topic = resource.isCollection && key.startsWith(prefix) ? key.slice(prefix.length) : key;
    let cursor: string | null = null;
    do {
      const page: { items: StoredRecord[]; nextCursor: string | null } = await client.debug.listStoredRecords(resource.flow, resource.ref, { limit: MOST, cursor, topic });
      const found = page.items.find((one) => one.storageKey === key);
      if (found !== undefined) return found;
      cursor = page.nextCursor;
    } while (cursor !== null);
    return null;
  });

/** One record's text. */
export const useText = (resource: Resource, record: StoredRecord) =>
  useRead(JSON.stringify([resource.flow, resource.ref, record.storageKey]), (client) => client.debug.fetchStoredContent(resource.flow, resource.ref, record.storageKey));

export const resourceAt = (resources: readonly Resource[], address: Address): Resource | undefined => resources.find((one) => one.flow === address.flow && one.ref === address.ref);
