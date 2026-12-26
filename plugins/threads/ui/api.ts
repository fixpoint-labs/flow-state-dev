/** What the plugin's three UI parts share: the user's threads, and the reply one starts from. */
import { viewRef } from "@flow-state-dev/client";
import { useAction, useView } from "@flow-state-dev/react";

/** The flow a teammate has to run on to be briefed, and the one its threads are opened on. Plugin Manager and Plugin Builder run on another. */
export const WORKER_FLOW = "agent";

/** One thread, as the plugin's `list` view answers it. */
export type Thread = {
  readonly replyId: string;
  readonly workerId: string;
  readonly mainId: string;
  readonly sessionId: string;
  readonly title: string;
  readonly createdAt: number;
  readonly closedAt: number | null;
};

/** The reply a thread is being started from: the sheet's item until the first message is sent. */
export type Reply = { readonly replyId: string; readonly workerId: string; readonly sessionId: string; readonly text: string };

/** The sheet's item for a reply with no thread yet. One with a thread is opened by its reply's id. */
export const unsentItem = (reply: Reply) => JSON.stringify(reply);
/** Read the sheet's item: a reply's id, or what {@link unsentItem} wrote, which alone gives `reply`. */
export const readItem = (item: string): { replyId: string; reply?: Reply } => {
  if (!item.startsWith("{")) return { replyId: item };
  const reply = JSON.parse(item) as Reply;
  return { replyId: reply.replyId, reply };
};

const ROSTER = viewRef("workforce-roster", "roster");

type Worker = { readonly id: string; readonly name: string | null; readonly flow: string };
const useRoster = () => useView(ROSTER, {} as never).value as readonly Worker[] | undefined;

/** Every teammate's name by id, as one string so a poll that changes no name redraws nothing. */
export function useNames(): string {
  return JSON.stringify(Object.fromEntries((useRoster() ?? []).map((worker) => [worker.id, worker.name ?? worker.id])));
}

/** Whether threads can be started with a teammate; `undefined` until the roster is read. */
export function useOffered(workerId: string): boolean | undefined {
  const roster = useRoster();
  return roster === undefined ? undefined : roster.find((worker) => worker.id === workerId)?.flow === WORKER_FLOW;
}

const LIST = viewRef("threads", "list");
const REPLY = viewRef("threads", "reply");

/** The user's threads, live: one read, however many ask. */
export function useThreads() {
  const { value, stale, refresh } = useView(LIST, {} as never, { pollIntervalMs: 2_000 });
  return { threads: value as readonly Thread[] | undefined, stale, refresh };
}

/** The words of the reply a thread is about. They never change. */
export const useReply = (replyId: string, enabled: boolean) => useView(REPLY, { replyId } as never, { enabled, pollIntervalMs: null }).value as string | null | undefined;

/** Run one of the list's actions. Rejects with why it was refused. */
export function useThreadAction(action: "open" | "close") {
  const { execute } = useAction({ flowKind: "threads", action, result: true });
  return async (input: Partial<Thread> & { reply?: string }): Promise<Thread> => {
    // Not `crypto.randomUUID`: browsers leave it out on a page served over plain HTTP.
    const result = await execute(input, `threads-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
    if (result.status !== "completed") throw new Error("The thread couldn't be updated. Try again.");
    return result.output as Thread;
  };
}
