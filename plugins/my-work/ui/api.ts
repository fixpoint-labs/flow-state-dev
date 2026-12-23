/** What the office is drawn from, live, and what its buttons send. All of it is Teammates' own: the plugin keeps nothing. */
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type Client, type LiveRead, viewRef } from "@flow-state-dev/client";
import { errorText, useLive, usePageClient } from "./shared/page";
import { lookOf } from "./bot";
import { type Ask, type Facts, inOrder, type Task, type Teammate, type Waiting } from "./rules";

const TEAM = "workforce-roster";
interface Listed {
  readonly id: string;
  readonly flow: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly settings?: Record<string, unknown>;
}
interface Conversation {
  readonly id: string;
  readonly running: boolean;
  readonly isDefault: boolean;
}
/** What a teammate's conversations say: whether a reply runs in one, and which is the main one. */
export interface Presence {
  readonly replying: boolean;
  readonly conversation: string | undefined;
  /** The conversations a reply runs in. */
  readonly busy: readonly string[];
}

/** Keeps `worker`'s presence current. A hook of its own per teammate, since the team's size changes. */
export function PresenceOf({ worker, onChange }: { worker: string; onChange: (worker: string, presence: Presence | undefined) => void }) {
  const { value } = useLive<Conversation[]>(TEAM, "workerSessions", { worker });
  const replying = value?.some((one) => one.running) ?? false;
  const conversation = value?.find((one) => one.isDefault)?.id;
  const busy = value?.flatMap((one) => (one.running ? [one.id] : [])).join("\n") ?? "";
  useEffect(() => onChange(worker, { replying, conversation, busy: busy === "" ? [] : busy.split("\n") }), [worker, replying, conversation, busy, onChange]);
  useEffect(() => () => onChange(worker, undefined), [worker, onChange]);
  return null;
}

export interface Office {
  /** Undefined until the team and its tasks were read. */
  readonly facts: Facts | undefined;
  readonly presence: Readonly<Record<string, Presence>>;
  readonly setPresence: (worker: string, presence: Presence | undefined) => void;
  readonly failed: string | undefined;
  readonly refresh: () => void;
}

type Board = { readonly tasks: Task[]; readonly items: Waiting[] };
/**
 * Every task, finished ones too. Any change to any task asks for all of them again, which is work for
 * Teammates once there are hundreds. So a change after a quiet moment is read at once, and those that follow share a read.
 */
function useBoard() {
  const client = usePageClient();
  const [value, setValue] = useState<Board>();
  const [failed, setFailed] = useState<string>();
  const live = useRef<LiveRead>(undefined);
  useEffect(() => {
    let why = "Teammates isn’t answering.";
    const own = client.live<Board>([], {
      topicsFromResult: true,
      read: async () => {
        try {
          const read = await client.view(viewRef(TEAM, "inbox"), { done: true } as never);
          return { value: read.value as Board, topics: read.topics, hears: read.hears };
        } catch (error) {
          why = errorText(error);
          throw error;
        }
      },
      pace: { quietMs: 0, minIntervalMs: 2_000 },
      onValue: setValue,
      onStale: (stale) => setFailed(stale ? why : undefined),
    });
    live.current = own;
    return () => own.close();
  }, [client]);
  return { value, failed, refresh: useCallback(() => live.current?.refresh(), []) };
}

export function useOffice(): Office {
  const roster = useLive<Listed[]>(TEAM, "roster");
  const board = useBoard();
  const [presence, setAll] = useState<Readonly<Record<string, Presence>>>({});
  const setPresence = useCallback(
    (worker: string, next: Presence | undefined) =>
      setAll((all) => {
        const { [worker]: _, ...rest } = all;
        return next === undefined ? rest : { ...rest, [worker]: next };
      }),
    [],
  );
  const team = useMemo(
    () =>
      roster.value === undefined
        ? undefined
        : inOrder(
            roster.value.map((one): Teammate => ({ id: one.id, name: one.name ?? one.id.slice(one.id.lastIndexOf(".") + 1), about: one.description ?? "", talks: one.flow !== "coder", ...lookOf(one.id, one.settings?.icon, one.settings?.color) })),
          ),
    [roster.value],
  );
  const facts = useMemo(
    () => (team === undefined || board.value === undefined ? undefined : { team, tasks: board.value.tasks, waiting: board.value.items, replying: new Set(Object.keys(presence).filter((id) => presence[id]!.replying)) }),
    [team, board.value, presence],
  );
  const refresh = useCallback(() => {
    roster.refresh();
    board.refresh();
  }, [roster.refresh, board.refresh]);
  return { facts, presence, setPresence, failed: roster.failed ?? board.failed, refresh };
}

/** The time, read again every `every` ms. */
export function useNow(every = 5_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** A list kept in this browser under `key`, at most `most` long, newest last. Every window of the browser sees the same one. */
export function useKeptList<T>(key: string, most: number): [readonly T[], (add: readonly T[]) => void] {
  const text = useSyncExternalStore(onKept, () => localStorage.getItem(key) ?? "[]");
  const list = useMemo(() => listIn<T>(text), [text]);
  const add = useCallback(
    (more: readonly T[]) => {
      localStorage.setItem(key, JSON.stringify([...listIn<T>(localStorage.getItem(key) ?? "[]"), ...more].slice(-most)));
      // Other windows hear of it by themselves. This one doesn't.
      for (const heard of listeners) heard();
    },
    [key, most],
  );
  return [list, add];
}
const listeners = new Set<() => void>();
function onKept(changed: () => void) {
  listeners.add(changed);
  window.addEventListener("storage", changed);
  return () => {
    listeners.delete(changed);
    window.removeEventListener("storage", changed);
  };
}
function listIn<T>(text: string): readonly T[] {
  try {
    const list = JSON.parse(text) as unknown;
    return Array.isArray(list) ? (list as T[]) : [];
  } catch {
    return [];
  }
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, Dispatch<SetStateAction<string>>] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}

/** A question that a line of words answers: one kept on a task, or one a teammate stopped to ask in a conversation. */
export const isTyped = (ask: Ask) => ask.ask.kind === "question" || (ask.ask.kind === "input" && ask.detail?.shape === "question" && ask.detail.resumeSchema === undefined);
/** The kinds of question a line of words, or a yes or no, can answer. The others want a form, which their conversation has. */
export const answerableHere = (ask: Ask) => ask.answerable && (isTyped(ask) || ask.ask.kind === "approval");

/** Nothing says whether the answer was taken: it may have been, with only the reply lost. */
class Unconfirmed extends Error {
  constructor() {
    super("Teammates didn’t confirm your answer. If the question stays here, send it again.");
  }
}
const PATIENCE = 30_000;
/** Only a no from Teammates itself is a refusal. Anything else that goes wrong on the way says nothing about the answer. */
const lost = (error: unknown): never => {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { error?: unknown; message?: unknown } };
  if (typeof status !== "number" || status < 400 || status >= 500) throw new Unconfirmed();
  // Teammates' own words, without the code in front.
  const why = [body?.error, body?.message].find((one): one is string => typeof one === "string" && one !== "");
  throw why === undefined ? error : new Error(why.replace(/^[a-z_]+: /, ""));
};

/** Answer `ask` as Teammates' own Inbox does. Throws the reason when it was refused, and says so when nothing confirms it. */
export function answer(client: Client, ask: Ask, said: { text: string } | { yes: boolean }): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const tooLong = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Unconfirmed()), PATIENCE)));
  return Promise.race([send(client, ask, said), tooLong]).finally(() => clearTimeout(timer));
}
async function send(client: Client, { id, source }: Ask, said: { text: string } | { yes: boolean }): Promise<void> {
  if (source.flowId === null) throw new Error("This one can only be answered in its conversation.");
  const flow = client.flow(source.flowId);
  if (source.kind === "suspension") {
    await flow
      .request(source.requestId!)
      .answer({ suspensionId: source.suspensionId!, ...("yes" in said ? { action: said.yes ? "approve" : "reject" } : { action: "submit", data: said.text }) })
      .catch(lost);
    return;
  }
  const sent = await flow.send(source.action!, { id: source.taskId, answers: id, ...("yes" in said ? { done: said.yes } : { message: said.text }) }, { sessionId: source.sessionId! }).catch(lost);
  const done = await sent.result({ pollMs: 150, timeoutMs: PATIENCE }).catch(lost);
  // The request being through isn't the answer being taken: `ok` says that, and `error` why not.
  const output = done.output as { ok?: boolean; error?: string } | undefined;
  if (done.status !== "completed" || output?.ok === false) throw new Error(output?.error ?? done.error?.message ?? "That answer wasn't taken.");
  if (output?.ok !== true) throw new Unconfirmed();
}

/** An answer being written, kept while this tab is open, so a reload or another view doesn't lose it. */
export function useDraft(id: string): [string, (text: string) => void] {
  const key = `my-work.draft.${id}`;
  const [text, setText] = useState(() => sessionStorage.getItem(key) ?? "");
  const write = (next: string) => {
    setText(next);
    if (next === "") sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, next);
  };
  return [text, write];
}
