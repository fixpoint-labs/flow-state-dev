/** What the office is drawn from, live, and what its buttons send. All of it is Teammates' own: the plugin keeps nothing. */
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { useLive } from "./shared/page";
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
}

/** Keeps `worker`'s presence current. A hook of its own per teammate, since the team's size changes. */
export function PresenceOf({ worker, onChange }: { worker: string; onChange: (worker: string, presence: Presence | undefined) => void }) {
  const { value } = useLive<Conversation[]>(TEAM, "workerSessions", { worker });
  const replying = value?.some((one) => one.running) ?? false;
  const conversation = value?.find((one) => one.isDefault)?.id;
  useEffect(() => onChange(worker, { replying, conversation }), [worker, replying, conversation, onChange]);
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

export function useOffice(): Office {
  const roster = useLive<Listed[]>(TEAM, "roster");
  const board = useLive<{ tasks: Task[]; items: Waiting[] }>(TEAM, "inbox", { done: true });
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

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, Dispatch<SetStateAction<string>>] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}

/** The kinds of question a line of words, or a yes or no, can answer. The others want a form, which their conversation has. */
export const answerableHere = (ask: Ask) => ask.answerable && (ask.ask.kind === "question" || ask.ask.kind === "approval");

/** Answer `ask` as Teammates' own Inbox does. Throws the reason when it wasn't taken. */
export async function answer(client: Client, { id, source }: Ask, said: { text: string } | { yes: boolean }): Promise<void> {
  if (source.flowId === null) throw new Error("This one can only be answered in its conversation.");
  const flow = client.flow(source.flowId);
  if (source.kind === "suspension") {
    if (!("yes" in said)) throw new Error("This one can only be answered in its conversation.");
    await flow.request(source.requestId!).answer({ suspensionId: source.suspensionId!, action: said.yes ? "approve" : "reject" });
    return;
  }
  const sent = await flow.send(source.action!, { id: source.taskId, answers: id, ...("yes" in said ? { done: said.yes } : { message: said.text }) }, { sessionId: source.sessionId! });
  const done = await sent.result({ pollMs: 150, timeoutMs: 30_000 });
  // A refusal is an answer too: `ok: false`, and why.
  const output = done.output as { ok?: boolean; error?: string } | undefined;
  if (done.status !== "completed" || output?.ok === false) throw new Error(output?.error ?? done.error?.message ?? "That answer wasn't taken.");
}
