/**
 * What the page last showed, kept in the browser, so that a reload, a restart or a new window starts from it and reads
 * behind it. It is only ever a starting point: everything in it is read anew at once. One user's at a time, and no older than
 * a list goes back. Where the browser won't keep it, the page starts from nothing.
 */
import { useEffect, useState } from "react";
import type { Client } from "@flow-state-dev/client";

const NAME = "my-work";
const ENTRIES = "last";
/** Raise it when what is kept changes its shape: what an older version kept is then dropped. */
const SHAPE = 1;
const OLD = 8 * 24 * 60 * 60_000;
/** The page doesn't wait longer than this for the browser. */
const PATIENCE = 500;
/** As often as it is written. */
const EVERY = 2_000;
/** Set while the page is first drawn from what was kept. Still there the next time, that failed: then nothing is used. */
const OPENING = "my-work.opening";

interface Entry {
  readonly key: string;
  readonly user: string;
  /** When it was read. */
  readonly at: number;
  /** The value, as JSON. */
  readonly text: string;
}
interface Memory {
  ready: boolean;
  readonly loaded: Promise<void>;
  entries: ReadonlyMap<string, Entry>;
  readonly put: (key: string, text: () => string) => void;
}
const memories = new WeakMap<Client, Memory>();

const asked = <T>(request: IDBRequest<T>) =>
  new Promise<T>((done, failed) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => failed(request.error);
  });
async function openEntries(): Promise<IDBDatabase> {
  const request = indexedDB.open(NAME, SHAPE);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (db.objectStoreNames.contains(ENTRIES)) db.deleteObjectStore(ENTRIES);
    db.createObjectStore(ENTRIES, { keyPath: "key" });
  };
  return asked(request).then((db) => {
    // A newer version in another window may change it.
    db.onversionchange = () => db.close();
    return db;
  });
}
const entriesOf = (db: IDBDatabase, mode: IDBTransactionMode) => db.transaction(ENTRIES, mode).objectStore(ENTRIES);

function memoryOf(client: Client): Memory {
  const had = memories.get(client);
  if (had !== undefined) return had;
  const user = client.userId;
  const opened = typeof indexedDB === "undefined" ? undefined : openEntries();
  const waiting = new Map<string, () => string>();
  const written = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = async () => {
    clearTimeout(timer);
    timer = undefined;
    const now = [...waiting].map(([key, text]): Entry => ({ key, user, at: Date.now(), text: text() })).filter(({ key, text }) => written.get(key) !== text);
    waiting.clear();
    if (now.length === 0) return;
    const db = (await opened)!;
    // Each by itself, so one there is no room for doesn't take the others with it.
    for (const entry of now) {
      entriesOf(db, "readwrite").put(entry);
      written.set(entry.key, entry.text);
    }
  };
  // No room, or a private window: the page works the same without.
  const save = () => void write().catch(() => {});
  const load = async () => {
    const db = await opened!;
    const all = (await asked(entriesOf(db, "readonly").getAll())) as Entry[];
    const fits = localStorage.getItem(OPENING) === null && all.every((entry) => entry.user === user) && all.some((entry) => entry.at > Date.now() - OLD);
    if (!fits) return void (all.length > 0 && entriesOf(db, "readwrite").clear());
    if (memory.ready) return;
    localStorage.setItem(OPENING, "1");
    memory.entries = new Map(all.map((entry) => [entry.key, entry]));
  };
  const memory: Memory = {
    ready: opened === undefined,
    loaded:
      opened === undefined
        ? Promise.resolve()
        : Promise.race([load().catch(() => {}), new Promise<void>((done) => setTimeout(done, PATIENCE))]).then(() => {
            memory.ready = true;
          }),
    entries: new Map(),
    put: (key, text) => {
      if (opened === undefined) return;
      waiting.set(key, text);
      timer ??= setTimeout(save, EVERY);
    },
  };
  // What is still to be written goes when the window does.
  if (opened !== undefined) window.addEventListener("pagehide", save);
  memories.set(client, memory);
  return memory;
}

/** Whether what was kept is at hand. Nothing may be read through `store.ts` before that. */
export function useRemembered(client: Client): boolean {
  const memory = memoryOf(client);
  const [, ready] = useState(memory.ready);
  useEffect(() => {
    if (memory.ready) return;
    let on = true;
    void memory.loaded.then(() => on && ready(true));
    return () => {
      on = false;
    };
  }, [memory]);
  const now = memory.ready;
  useEffect(() => {
    if (now) localStorage.removeItem(OPENING);
  }, [now]);
  return now;
}
export const remember = (client: Client, key: string, text: () => string) => memoryOf(client).put(key, text);
/** What was kept under `key`, and when it was read. */
export const remembered = (client: Client, key: string): { readonly text: string; readonly at: number } | undefined => memoryOf(client).entries.get(key);
