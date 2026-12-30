/**
 * A teammate's sessions as the screen draws and changes them. The worker sessions view alone says
 * which there are, their names and which are closed, and the inbox view what waits on you in any of
 * them: the app keeps no list. The writes are workforce's `startSession` and `closeSession`, and the
 * client's metadata call for a name; workforce's `send`, which a line goes through, opens a closed
 * session again.
 */
import { useEffect, useMemo } from "react";
import { useView } from "@flow-state-dev/react";
import { inboxViewRef, workerSessionsViewRef, type InboxViewValue, type ListedWorkerSession } from "@flow-state-dev/workforce/browser";
import { useAppClient } from "../app";

/** What the main session is called on every screen; it can't be renamed. */
export const MAIN = "Main";
/** What the view answers for a session nobody has named. */
const UNTITLED = "Untitled";
/** How many sessions beside Main a short list shows, the latest first. */
const LATEST = 5;
/** The longest name a first line gives a session: a sidebar entry's worth, twice over. */
const NAME_MAX = 60;

/** What a session is called: *Main*, else its title. */
export const sessionName = (session: Pick<ListedWorkerSession, "isDefault" | "title"> | undefined): string =>
  session === undefined ? UNTITLED : session.isDefault ? MAIN : session.title;

/** Whether nobody has named the session yet: it may be a new one nothing was written in. */
export const isUnnamed = (session: Pick<ListedWorkerSession, "isDefault" | "title">): boolean => !session.isDefault && session.title === UNTITLED;

/** `listed`, in the worker sessions view's order (Main, then the latest first), as the screens show them. `current` is the session on screen, if one of them is. */
export function sessionGroups(listed: readonly ListedWorkerSession[], waitsOnYou: (sessionId: string) => boolean, current?: string) {
  const open = listed.filter((s) => !s.closed || waitsOnYou(s.id));
  const latest = new Set(open.filter((s) => !s.isDefault).slice(0, LATEST));
  return {
    /** Every one that isn't closed; a closed one that waits on you is among them until you answer. */
    open,
    /** The ones a short list shows: Main, the latest few, the one on screen, and every one that waits on you. */
    short: open.filter((s) => s.isDefault || latest.has(s) || s.id === current || waitsOnYou(s.id)),
    closed: listed.filter((s) => !open.includes(s)),
  };
}

/** The name a session takes from `line`, the first one written in it: its first line with words, cut to fit; `undefined` when it has none. */
export function nameFromLine(line: string): string | undefined {
  const words = line.split("\n").map((each) => each.replace(/\s+/g, " ").trim()).find((each) => each !== "");
  if (words === undefined || words.length <= NAME_MAX) return words;
  const cut = words.slice(0, NAME_MAX - 1);
  // At a word's end, unless that would leave little of it.
  const space = cut.lastIndexOf(" ");
  return `${(space > NAME_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Your sessions with `worker`, Main first and the rest latest first, live; `undefined` until read. */
export function useWorkerSessions(worker: string): ListedWorkerSession[] | undefined {
  const { client, pollIntervalMs } = useAppClient();
  return useView(workerSessionsViewRef(), { worker }, { client, pollIntervalMs }).value;
}

/** Follows `worker`'s sessions for the page, handing it each read. Draws nothing. */
export function WorkerSessionsFollower({ worker, onRead }: { worker: string; onRead: (worker: string, sessions: ListedWorkerSession[]) => void }): null {
  const listed = useWorkerSessions(worker);
  useEffect(() => {
    if (listed !== undefined) onRead(worker, listed);
  }, [worker, listed, onRead]);
  return null;
}

/** Everything that waits on you, and the open tasks, in every session with any worker, live; `undefined` until read. */
export function useInbox(): InboxViewValue | undefined {
  const { client, pollIntervalMs } = useAppClient();
  return useView(inboxViewRef, {}, { client, pollIntervalMs }).value;
}

/** What you do to a teammate's sessions. The same object while the provider holds. */
export function useSessionCalls() {
  const { client, workforce } = useAppClient();
  return useMemo(() => {
    const starting = new Map<string, Promise<string>>();
    // The sessions known to have a name: read once each, so a line costs no read after the first.
    const named = new Set<string>();
    const listedNow = async (worker: string) => (await client.view(workerSessionsViewRef(), { worker })).value;
    const start = async (worker: string) => {
      for (const session of await listedNow(worker)) {
        if (!isUnnamed(session) || session.closed || session.running) continue;
        if ((await client.sessions.requests(session.id, { limit: 1 })).length === 0) return session.id;
      }
      return (await workforce.startSession(worker)).id;
    };
    return {
      /** The teammate among `workers` whose session `sessionId` is, read now; `undefined` when it is none of theirs. */
      async ownerOf(sessionId: string, workers: readonly string[]): Promise<string | undefined> {
        const lists = await Promise.all(workers.map(async (worker) => ({ worker, listed: await listedNow(worker) })));
        return lists.find(({ listed }) => listed.some((session) => session.id === sessionId))?.worker;
      },
      /** A new session with `worker`, or the one already started that nothing was written in; its id. Pressed twice at once, one session. */
      start(worker: string): Promise<string> {
        const under = starting.get(worker) ?? start(worker).finally(() => starting.delete(worker));
        starting.set(worker, under);
        return under;
      },
      /** Name a session that has no name after `line`, the line just written in it. One that has a name keeps it. */
      async nameFrom(sessionId: string, line: string): Promise<void> {
        const title = nameFromLine(line);
        if (title === undefined || named.has(sessionId)) return;
        named.add(sessionId);
        try {
          if ((await client.sessions.get(sessionId)).title === undefined) await client.sessions.updateMetadata(sessionId, { title });
        } catch {
          // Not named: the next line tries again.
          named.delete(sessionId);
        }
      },
      /** Give a session the name you typed. */
      async rename(sessionId: string, title: string): Promise<void> {
        await client.sessions.updateMetadata(sessionId, { title });
        named.add(sessionId);
      },
      /** Put a session away; nothing in it is deleted. */
      close: (sessionId: string): Promise<void> => workforce.closeSession(sessionId),
    };
  }, [client, workforce]);
}
