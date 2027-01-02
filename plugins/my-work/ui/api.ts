/** What the office is drawn from, live, and what its buttons send. All of it is Workstation's own: the plugin keeps nothing. */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { lookOf } from "./bot";
import { type Ask, type Facts, inOrder, LEAD, SILENT_AFTER, type Task, type Teammate, type Waiting } from "./rules";
import { useSource, useSources, viewOf } from "./store";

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

export interface Office {
  /** Undefined until the team and its tasks were read. */
  readonly facts: Facts | undefined;
  readonly presence: Readonly<Record<string, Presence>>;
  /** Everyone's `presence` is known too, as far as it can be read. */
  readonly complete: boolean;
  /** Read anew since the page was opened. Until then it is what the page showed last, and nothing missing from it is known to be missing. */
  readonly current: boolean;
  readonly failed: string | undefined;
  readonly refresh: () => void;
}

type Board = { readonly tasks: Task[]; readonly items: Waiting[] };
/**
 * Any change to any task asks for every task again, finished ones too, which is work for Workstation once there are
 * hundreds. So a change after a quiet moment is read at once, and those that follow share a read.
 */
const BOARD_EVERY = 2_000;

export const teamOf = (client: Client) => viewOf<Listed[]>(client, TEAM, "roster");
/** Every task your conversations hold, ended ones too, and what waits on you. */
export const boardOf = (client: Client) => viewOf<Board>(client, TEAM, "inbox", { done: true }, { minIntervalMs: BOARD_EVERY });

/** `everyone`: what each teammate is doing matters, not only what Chief of Staff is. */
export function useOffice(everyone: boolean): Office {
  const client = useClient();
  const listed = teamOf(client);
  const tasks = boardOf(client);
  const roster = useSource(listed);
  const board = useSource(tasks);
  const workers = useMemo(() => (roster.value ?? []).flatMap(({ id }) => (everyone || id === LEAD ? [id] : [])), [roster.value, everyone]);
  const talks = useSources(useMemo(() => workers.map((worker) => viewOf<Conversation[]>(client, TEAM, "workerSessions", { worker })), [client, workers]));
  const presence = useMemo(
    () =>
      Object.fromEntries(
        workers.flatMap((worker, at): [string, Presence][] => {
          const { value, failed } = talks[at]!;
          return value === undefined && failed === undefined ? [] : [[worker, { replying: value?.some((one) => one.running) ?? false, conversation: value?.find((one) => one.isDefault)?.id }]];
        }),
      ),
    [workers, talks],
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
  const current = roster.current && board.current;
  // From last time, a task that was at work then may have got on since: it hasn't stopped responding for all we know.
  const tasksNow = useMemo(
    () => (current ? board.value?.tasks : board.value?.tasks.map((task) => (task.status === "running" && board.at - (task.updatedAt ?? 0) < SILENT_AFTER ? { ...task, updatedAt: Date.now() } : task))),
    [board.value, board.at, current],
  );
  const facts = useMemo(
    () => (team === undefined || board.value === undefined || tasksNow === undefined ? undefined : { team, tasks: tasksNow, waiting: board.value.items, replying: new Set(Object.keys(presence).filter((id) => presence[id]!.replying)) }),
    [team, board.value, tasksNow, presence],
  );
  const refresh = useCallback(() => {
    listed.refresh();
    tasks.refresh();
  }, [listed, tasks]);
  return { facts, presence, complete: facts !== undefined && workers.every((worker) => presence[worker] !== undefined), current, failed: roster.failed ?? board.failed, refresh };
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

/** A question that a line of words answers: one kept on a task, or one a teammate stopped to ask in a conversation. */
export const isTyped = (ask: Ask) => ask.ask.kind === "question" || (ask.ask.kind === "input" && ask.detail?.shape === "question" && ask.detail.resumeSchema === undefined);
/** The kinds of question a line of words, or a yes or no, can answer. The others want a form, which their conversation has. */
export const answerableHere = (ask: Ask) => ask.answerable && (isTyped(ask) || ask.ask.kind === "approval");
/** Whoever asked can go on without an answer. */
export const canSkip = (ask: Ask) => isTyped(ask) && ask.source.kind === "suspension" && ask.detail?.allow?.includes("skip") === true;

/** Nothing says whether the answer was taken: it may have been, with only the reply lost. */
class Unconfirmed extends Error {
  constructor() {
    super("Workstation didn’t confirm your answer. If the question stays here, send it again.");
  }
}
const PATIENCE = 30_000;
/** Only a no from Workstation itself is a refusal. Anything else that goes wrong on the way says nothing about the answer. */
const lost = (error: unknown): never => {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { error?: unknown; message?: unknown } };
  if (typeof status !== "number" || status < 400 || status >= 500) throw new Unconfirmed();
  // Workstation's own words, without the code in front.
  const why = [body?.error, body?.message].find((one): one is string => typeof one === "string" && one !== "");
  throw why === undefined ? error : new Error(why.replace(/^[a-z_]+: /, ""));
};

export type Answer = { text: string } | { yes: boolean } | { skip: true };
/** Answer `ask` as Workstation's own Inbox does. Throws the reason when it was refused, and says so when nothing confirms it. */
export function answer(client: Client, ask: Ask, said: Answer): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const tooLong = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Unconfirmed()), PATIENCE)));
  return Promise.race([send(client, ask, said), tooLong]).finally(() => clearTimeout(timer));
}
async function send(client: Client, { id, source }: Ask, said: Answer): Promise<void> {
  if (source.flowId === null) throw new Error("This one can only be answered in its conversation.");
  const flow = client.flow(source.flowId);
  if (source.kind === "suspension") {
    await flow
      .request(source.requestId!)
      .answer({ suspensionId: source.suspensionId!, ...("yes" in said ? { action: said.yes ? "approve" : "reject" } : "skip" in said ? { action: "skip" } : { action: "submit", data: said.text }) })
      .catch(lost);
    return;
  }
  const sent = await flow.send(source.action!, { id: source.taskId, answers: id, ...("yes" in said ? { done: said.yes } : "text" in said ? { message: said.text } : {}) }, { sessionId: source.sessionId! }).catch(lost);
  const done = await sent.result({ pollMs: 150, timeoutMs: PATIENCE }).catch(lost);
  // The request being through isn't the answer being taken: `ok` says that, and `error` why not.
  const output = done.output as { ok?: boolean; error?: string } | undefined;
  if (done.status !== "completed" || output?.ok === false) throw new Error(output?.error ?? done.error?.message ?? "That answer wasn't taken.");
  if (output?.ok !== true) throw new Unconfirmed();
}
