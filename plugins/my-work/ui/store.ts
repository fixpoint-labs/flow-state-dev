/**
 * What the page has read, kept for as long as the app is open, so that coming back to it starts from the last list
 * instead of from nothing. `remember.ts` keeps it for the next time the app is opened.
 *
 * Each source reads while something on the page uses it. After that it rests: it still hears that something changed
 * but doesn't read it, so another page costs nothing and coming back reads only what did change. After a long rest it stops
 * listening. What it last had stays, and is shown until everything was read anew.
 */
import { createContext, type RefObject, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { type Client, type LiveRead, sessionFeed, viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { errorText } from "@flow-state-dev/workstation/plugin-ui";
import { remember, remembered } from "./remember";

/** What a source has now. `current`: read since the page last came back, or nothing has changed since. */
export interface Read<T> {
  readonly value: T | undefined;
  readonly failed: string | undefined;
  readonly current: boolean;
  /** When `value` last changed. */
  readonly at: number;
}
/** There is something to show for it, or a reason why not. */
export const isRead = ({ value, failed }: Read<unknown>) => value !== undefined || failed !== undefined;
export interface Source<T> {
  readonly get: () => Read<T>;
  readonly subscribe: (changed: () => void) => () => void;
  readonly refresh: () => void;
}
interface Running {
  readonly wake: () => void;
  readonly rest: () => void;
  readonly refresh: () => void;
  readonly close: () => void;
}
type Put<T> = (next: Partial<Omit<Read<T>, "at">>) => void;

/** How long a source goes on listening with nobody on the page. */
const REST = 30 * 60_000;

/** What `run` puts, for as long as something looks at it. `rest` and `wake` are called as the page is left and come back to. */
export function source<T>(run: (put: Put<T>) => Running, first?: { readonly value: T; readonly at: number }): Source<T> {
  let now: Read<T> = { value: undefined, at: 0, ...first, failed: undefined, current: false };
  let running: Running | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const put: Put<T> = (next) => {
    const then = { ...now, ...next };
    if (then.value !== now.value) then.at = Date.now();
    else if (then.failed === now.failed && then.current === now.current) return;
    now = then;
    for (const changed of [...listeners]) changed();
  };
  return {
    get: () => now,
    refresh: () => running?.refresh(),
    subscribe(changed) {
      // One function may listen twice, so each time is one of its own.
      const own = () => changed();
      listeners.add(own);
      if (listeners.size === 1) {
        clearTimeout(timer);
        if (running === undefined) running = run(put);
        else running.wake();
      }
      return () => {
        if (!listeners.delete(own) || listeners.size > 0) return;
        running?.rest();
        timer = setTimeout(() => {
          running?.close();
          running = undefined;
          put({ current: false });
        }, REST);
      };
    },
  };
}

/** Everything read through one client, so another user starts with nothing. */
const stores = new WeakMap<Client, Map<string, unknown>>();
export function perClient<T>(client: Client, key: string, make: () => T): T {
  let store = stores.get(client);
  if (store === undefined) stores.set(client, (store = new Map()));
  if (!store.has(key)) store.set(key, make());
  return store.get(key) as T;
}

/**
 * The answer of view `name`, read again when it changes, and no faster than every `minIntervalMs`. Until the first answer it is
 * what was kept in the browser, if anything was. `passing`: not worth keeping there.
 */
export const viewOf = <T>(client: Client, flow: string, name: string, input: Record<string, unknown> = {}, { minIntervalMs = 0, passing = false } = {}): Source<T> => {
  const key = `view ${flow} ${name} ${JSON.stringify(input)}`;
  return perClient(client, key, () => {
    const before = passing ? undefined : remembered(client, key);
    const first = before && { value: JSON.parse(before.text) as T, at: before.at };
    return source<T>((put) => {
      let resting = false;
      let missed = false;
      let text = before?.text;
      let held = first?.value;
      type Answer = Awaited<ReturnType<Client["view"]>>;
      let last: { value: T; topics: Answer["topics"]; hears: Answer["hears"] } | undefined;
      let why = "Workstation isn’t answering.";
      const live: LiveRead = client.live<null>([], {
        topicsFromResult: true,
        read: async () => {
          if (resting && last !== undefined) {
            missed = true;
            return { ...last, value: null };
          }
          missed = false;
          try {
            const { value, topics, hears } = await client.view(viewRef(flow, name), input as never);
            const next = JSON.stringify(value);
            if (next !== text) {
              held = value as T;
              text = next;
              if (!passing && next !== undefined) remember(client, key, () => next);
            }
            last = { value: held as T, topics, hears };
            put({ value: last.value, failed: undefined, current: !missed });
            return { value: null, topics, hears };
          } catch (error) {
            why = errorText(error);
            throw error;
          }
        },
        pollIntervalMs: 2_000,
        ...(minIntervalMs === 0 ? {} : { pace: { quietMs: 0, minIntervalMs } }),
        onError: () => put({ failed: why }),
      });
      return {
        rest: () => (resting = true),
        wake: () => {
          resting = false;
          if (!missed) return;
          put({ current: false });
          live.refresh();
        },
        refresh: live.refresh,
        close: live.close,
      };
    }, first);
  });
};

export type Feed = ReturnType<typeof sessionFeed>;
/**
 * What `make` works out from a conversation's entries and one view about it. `make` is asked after every change, and answers
 * undefined while it isn't complete. `had`: something is on show already. A conversation's own follow reads only what is new in it, so it goes on while the page rests.
 */
export const conversationOf = <T, V>(client: Client, session: string, itemTypes: readonly string[], view: Source<V>, make: (feed: Feed) => (about: Read<V>, had: boolean, again: () => void) => T | undefined): Source<T> & { readonly look: () => void } =>
  perClient(client, `conversation ${session}`, () => {
    let step = () => {};
    const own = source<T>((put) => {
      const feed = sessionFeed(client, session, { itemTypes: [...itemTypes] });
      const made = make(feed);
      step = () => {
        const value = made(view.get(), own.get().value !== undefined, step);
        if (value !== undefined) put({ value, current: true });
      };
      const offFeed = feed.subscribe(() => step());
      let offView = view.subscribe(() => step());
      return {
        rest: () => offView(),
        wake: () => {
          offView = view.subscribe(() => step());
          step();
        },
        refresh: view.refresh,
        close: () => {
          step = () => {};
          offFeed();
          feed.close();
        },
      };
    });
    return { ...own, look: () => step() };
  });

export const useSource = <T>(one: Source<T>): Read<T> => useSyncExternalStore(one.subscribe, one.get);

/** What each of `sources` has now. Pass the same array for the same sources. */
export function useSources<T>(sources: readonly Source<T>[]): readonly Read<T>[] {
  const last = useRef<readonly Read<T>[]>([]);
  const subscribe = useCallback(
    (changed: () => void) => {
      const offs = sources.map((one) => one.subscribe(changed));
      return () => {
        for (const off of offs) off();
      };
    },
    [sources],
  );
  const get = useCallback(() => {
    const now = sources.map((one) => one.get());
    if (now.length !== last.current.length || now.some((one, at) => one !== last.current[at])) last.current = now;
    return last.current;
  }, [sources]);
  return useSyncExternalStore(subscribe, get);
}

/** How the page was left: what was open on it, how much of each list it showed, and how far down it was. */
const leftOf = (client: Client) => perClient(client, "left", () => new Map<string, unknown>());
/** The sample starts afresh each time. */
export const Fleeting = createContext(false);
/** `useState` that is still there after leaving the page. */
export function useLeft<T>(key: string, first: T | (() => T)): [T, (next: T) => void] {
  const fleeting = useContext(Fleeting);
  const left = leftOf(useClient());
  const [value, setValue] = useState<T>(() => (!fleeting && left.has(key) ? (left.get(key) as T) : first instanceof Function ? first() : first));
  const set = useCallback(
    (next: T) => {
      if (!fleeting) left.set(key, next);
      setValue(next);
    },
    [fleeting, left, key],
  );
  return [value, set];
}

/** `value`, or while it is undefined the one `key` had last, also from before the page was left. */
export function useLastText(key: string, value: string | null | undefined): string | null | undefined {
  const left = leftOf(useClient());
  useEffect(() => {
    if (value !== undefined) left.set(key, value);
  }, [left, key, value]);
  return value === undefined ? (left.get(key) as string | null | undefined) : value;
}

/** Puts the page back as far down as it was left. `view` is the part of the page on show, each with a place of its own. */
export function useLeftPlace(page: RefObject<HTMLElement | null>, view: string) {
  const left = leftOf(useClient());
  const shown = useRef(view);
  shown.current = view;
  useLayoutEffect(() => {
    let box = page.current?.parentElement ?? null;
    while (box !== null && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (box === null) return;
    const own = box;
    const was = left.get(`place.${shown.current}`) as number | undefined;
    if (was !== undefined) own.scrollTop = was;
    const onScroll = () => void left.set(`place.${shown.current}`, own.scrollTop);
    own.addEventListener("scroll", onScroll, { passive: true });
    return () => own.removeEventListener("scroll", onScroll);
    // Once: Workstation itself keeps the place when the view changes.
  }, [page, left]);
}

/** `value`, or the last one that was not undefined, also from before the page was left or the app was closed. It must survive being written as JSON. */
export function useLast<T>(client: Client, key: string, value: T | undefined): T | undefined {
  const held = perClient(client, `last ${key}`, (): { value: T | undefined } => {
    const before = remembered(client, key);
    return { value: before && (JSON.parse(before.text) as T) };
  });
  useEffect(() => {
    if (value === undefined) return;
    held.value = value;
    remember(client, key, () => JSON.stringify(value));
  }, [client, key, held, value]);
  return value ?? held.value;
}
