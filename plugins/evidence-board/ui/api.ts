/** The board as the screens hold it: the stored one with edits not yet answered on top, or the sample, which only the page has. And Analyst, who works on it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { errorText, messageTeammate, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { apply, type Board, conversationFor, type Edit, EMPTY, news, Refused } from "./rules";

/** What the last change did, and the edits that undo it: none once it was taken back. */
export interface Undo {
  /** The question it was made on. */
  readonly question: string;
  readonly said: string;
  readonly edits: readonly Edit[];
}
export interface Held {
  readonly board: Board;
  /** Draw `edits` now and store them. `undo` offers to take them back; its words come before the news of who leads. False when the rules refuse. */
  readonly edit: (edits: readonly Edit[], undo?: Undo) => boolean;
  /** Resolves once every edit made so far was answered. */
  readonly settled: () => Promise<void>;
  readonly undo: Undo | undefined;
  readonly takeBack: () => void;
  readonly problem: string | undefined;
}

/** What every board shares: applying an edit to what is on screen, and the way back. */
function useHeld(board: Board, commit: (edits: readonly Edit[], lost: (said: string) => void) => void, settled: () => Promise<void>): Held {
  // Every edit's way back, the newest last. An edit that wasn't stored takes its own out, and leaves the one before it.
  const [ways, setWays] = useState<readonly { readonly undo: Undo | undefined }[]>([]);
  const [problem, setProblem] = useState<string>();
  const shown = useRef(board);
  shown.current = board;
  const edit = useCallback(
    (edits: readonly Edit[], undo?: Undo) => {
      const before = shown.current;
      try {
        const after = apply(before, edits);
        shown.current = after;
        setProblem(undefined);
        const way = { undo: undo === undefined ? undefined : { ...undo, said: [undo.said, news(before, after)].filter(Boolean).join(" ") } };
        setWays((now) => [...now.slice(-9), way]);
        commit(edits, (said) => {
          setWays((now) => now.filter((one) => one !== way));
          setProblem(said);
        });
        return true;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        setProblem(error.message);
        return false;
      }
    },
    [commit],
  );
  const undo = ways.at(-1)?.undo;
  const takeBack = useCallback(() => void (undo !== undefined && edit(undo.edits, { question: undo.question, said: "Taken back.", edits: [] })), [edit, undo]);
  return useMemo(() => ({ board, edit, undo, takeBack, problem, settled }), [board, edit, undo, takeBack, problem, settled]);
}

const atOnce = () => Promise.resolve();
/** A board that lives in this page only. */
export function useSampleBoard(sample: Board): Held {
  const [board, setBoard] = useState(sample);
  const commit = useCallback((edits: readonly Edit[]) => setBoard((now) => apply(now, edits)), []);
  return useHeld(board, commit, atOnce);
}

/** `edits` over `board`, leaving out any the board has since moved past. */
const over = (board: Board, waiting: readonly { edits: readonly Edit[] }[]): Board =>
  waiting.reduce((now, { edits }) => {
    try {
      return apply(now, edits);
    } catch (error) {
      if (error instanceof Refused) return now;
      throw error;
    }
  }, board);

/** Whether `board` already holds what `edits` do, so that making them again would change nothing. */
function holds(board: Board, edits: readonly Edit[]): boolean {
  try {
    return JSON.stringify(apply(board, edits).questions) === JSON.stringify(board.questions);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return edits.some((one) => one.do === "remove" || one.do === "dropAnswer" || one.do === "dropEvidence"); // What it removes is gone already.
  }
}

type Entry = { readonly edits: readonly Edit[] };

/** The user's stored board. Edits are sent one after the other, in the order they were made, and stay on screen until the server is known to have them. */
export function useStoredBoard(): Held & { readonly loaded: boolean; readonly failed: string | undefined; readonly refresh: () => void } {
  const client = useClient();
  const { value, failed, refresh } = useLive<Board>("evidence-board", "show");
  const run = useRun("evidence-board");
  const [answered, setAnswered] = useState<Board>();
  const [waiting, setWaiting] = useState<readonly Entry[]>([]);
  const queue = useRef<readonly Entry[]>([]);
  const line = useRef<Promise<void>>(Promise.resolve());
  const [away, setAway] = useState(false);

  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const base = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  const board = useMemo(() => over(base ?? EMPTY, waiting), [base, waiting]);

  /** The board as it is stored, as soon as the server answers. */
  const read = useCallback(async (): Promise<Board> => {
    for (let pause = 500; ; pause = Math.min(pause * 2, 5_000)) {
      try {
        const now = (await client.view(viewRef("evidence-board", "show"), {} as never)).value as Board;
        setAway(false);
        return now;
      } catch {
        setAway(true);
        await new Promise((done) => setTimeout(done, pause));
      }
    }
  }, [client]);
  /** Store `edits`. When an answer gets lost, the board itself says whether they were stored, and they are sent again only when they weren't. */
  const store = useCallback(
    async (edits: readonly Edit[]): Promise<{ board: Board; refused?: string }> => {
      const send = () => run<{ board: Board; refused?: string }>("edit", { edits });
      try {
        return await send();
      } catch {
        const now = await read();
        if (holds(now, edits)) return { board: now };
        const again = await send();
        return holds(again.board, edits) ? { board: again.board } : again;
      }
    },
    [run, read],
  );
  const commit = useCallback(
    (edits: readonly Edit[], lost: (said: string) => void) => {
      const entry: Entry = { edits };
      const wait = (next: readonly Entry[]) => setWaiting((queue.current = next));
      wait([...queue.current, entry]);
      line.current = line.current.then(async () => {
        try {
          const done = await store(edits);
          setAnswered(done.board);
          if (done.refused !== undefined) lost(done.refused);
        } catch (error) {
          lost(`That change wasn't saved. ${errorText(error)}`);
          refresh();
        }
        wait(queue.current.filter((one) => one !== entry));
      });
    },
    [store, refresh],
  );
  const settled = useCallback(() => line.current, []);
  const held = useHeld(board, commit, settled);
  const problem = away && waiting.length > 0 ? "Not saved yet: Workstation isn't answering. Keep this page open and your changes are saved when it does." : held.problem;
  return { ...held, problem, loaded: base !== undefined, failed, refresh };
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}

/** Today as `2026-12-23`, by the user's own clock. */
export const today = (): string => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

const ANALYST = "evidence-board.analyst";
/** What Analyst last said about a question, or why it couldn't. Kept by conversation, so an answer isn't lost when another screen is open. */
type Heard = { readonly said?: string; readonly failed?: string; readonly again?: () => void };
const heard = new Map<string, Heard | "sent">();
const listeners = new Set<() => void>();
const hear = (session: string, what: Heard | "sent" | undefined) => {
  if (what === undefined) heard.delete(session);
  else heard.set(session, what);
  for (const tell of listeners) tell();
};

/** Put `message` to Analyst in `session`, made when it isn't there yet. Resolves with the answer once Analyst finished. */
async function askAnalyst(client: Client, session: string, message: string): Promise<string> {
  const analyst = (await createWorkforceClient(client).roster()).find((one) => one.id === ANALYST);
  if (analyst === undefined) throw new Error("That teammate isn't on your team any more.");
  await client
    .flow(analyst.flow)
    .createSession({ sessionId: session, state: { workerId: ANALYST } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
  const { flow, requestId } = await messageTeammate(client, ANALYST, message, { sessionId: session });
  const done = await client.flow(flow).request(requestId).result({ pollMs: 500 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "It couldn't finish. Its conversation says why.");
  return typeof done.output === "string" ? done.output.trim() : "";
}

/**
 * Analyst on one question. Finding and challenging each have a conversation of their own, one pair
 * per question: a challenge that remembers collecting the evidence goes easy on it.
 */
export function useAnalyst(question: string) {
  const client = useClient();
  const [, redraw] = useState(0);
  useEffect(() => {
    const tell = () => redraw((count) => count + 1);
    listeners.add(tell);
    return () => void listeners.delete(tell);
  }, []);
  const { value: conversations } = useLive<{ id: string; running?: boolean }[]>("workforce-roster", "workerSessions", { worker: ANALYST });
  const job = (name: "find" | "challenge") => {
    const session = conversationFor(question, name);
    const last = heard.get(session);
    const send = async (message: string, first: Promise<void> = Promise.resolve()): Promise<void> => {
      hear(session, "sent");
      try {
        await first;
        hear(session, { said: (await askAnalyst(client, session, message)).replaceAll("**", "") });
      } catch (error) {
        hear(session, { failed: `Analyst stopped. ${errorText(error)}`, again: () => void send(message) });
      }
    };
    return { busy: last === "sent" || conversations?.find((one) => one.id === session)?.running === true, heard: last === "sent" ? undefined : last, send, dismiss: () => void (last !== "sent" && hear(session, undefined)) };
  };
  const [find, challenge] = [job("find"), job("challenge")];
  // Only the question's id goes along: its words, and a reply to check, may be a model's own, and a
  // message counts as the user's. Analyst reads them from the board, through its tool.
  return {
    find: { ...find, start: () => (challenge.dismiss(), void find.send(`Find up to four facts that tell the answers to question ${question} on my evidence board apart, and add them there.`)) },
    challenge: { ...challenge, start: () => (find.dismiss(), void challenge.send(`Challenge the leading answer to question ${question} on my evidence board.`)) },
    checkReply: (stored: Promise<void>) => void find.send(`Check the reply that is with question ${question} on my evidence board.`, stored),
  };
}
