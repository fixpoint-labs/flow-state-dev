/** The drafts as the screens hold them, the way to send one, and whether Checker is at work on it. */
import { useCallback, useRef, useState } from "react";
import { viewRef, type Client } from "@flow-state-dev/client";
import { errorText, newId, useLive, usePageClient, useRun } from "./shared/page";
import { type Desk, type Draft, type Edit, sentBefore } from "./rules";

export const CHECKER = "teammates.fact-stamp-checker";
const ROSTER = "workforce-roster";
type Listed = { id: string; flow: string; name: string | null; settings?: { model?: string | null } };
type App = { model: string };
type Sent = Omit<Extract<Edit, { do: "add" }>["draft"], "at" | "stamper"> & { do: "add"; team: string };

const read = async <T,>(client: Client, flow: string, name: string): Promise<T> => (await client.view(viewRef(flow, name), {} as never)).value as T;

/** Your drafts, kept current. `edit` answers with what was refused, in words. */
export function useDesk() {
  const { value, failed, refresh } = useLive<Desk>("fact-stamp", "show");
  const run = useRun("fact-stamp");
  const [answered, setAnswered] = useState<Desk>();
  const put = useCallback(
    async (input: Exclude<Edit, { do: "add" }> | Sent) => {
      const done = await run<{ desk: Desk; refused?: string }>("edit", input);
      setAnswered(done.desk);
      refresh();
      return done;
    },
    [run, refresh],
  );
  const edit = useCallback(async (input: Exclude<Edit, { do: "add" }>): Promise<string | undefined> => (await put(input)).refused, [put]);
  /** Answers with the draft as kept, which may be one sent before. */
  const add = useCallback(
    async (input: Sent): Promise<Draft> => {
      const { desk, refused } = await put(input);
      if (refused !== undefined) throw new Error(refused);
      return sentBefore(desk, input)!;
    },
    [put],
  );
  // The newer of the last read and the last answer: a read that started before an edit can land after it.
  const desk = answered !== undefined && (value === undefined || answered.version > value.version) ? answered : value;
  return { desk, failed, refresh, edit, add };
}

/** Put `message` to Checker in the draft's own conversation. */
async function tellChecker(client: Client, conversation: string, started: boolean, message: string): Promise<void> {
  const found = (await read<Listed[]>(client, ROSTER, "roster")).find((one) => one.id === CHECKER);
  if (found === undefined) throw new Error("Checker isn't on your team any more.");
  const flow = client.flow(found.flow);
  if (!started)
    await flow.createSession({ sessionId: conversation, state: { workerId: CHECKER } }).catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
  await flow.send("respond", { message }, { sessionId: conversation });
}

/** Have Checker check what has no stamp yet. */
export function useCheck() {
  const client = usePageClient();
  return useCallback((draft: Pick<Draft, "id" | "conversation" | "read">) => tellChecker(client, draft.conversation, draft.read, `Check draft ${draft.id}. Read it first, then go on until every claim has a stamp.`), [client]);
}

type Item = { id: string; requestId: string; model?: { requested?: string; actual?: string } };
/** The model a reply was written on, as recorded with it or with another step of the same answer. Empty when that isn't known: its teammate may run on another one by now. */
async function modelOf(client: Client, reply: { sessionId: string; replyId: string }): Promise<string> {
  const page = async (offset: number, limit: number) => (await client.sessions.state(reply.sessionId, { includeItems: true, offset, limit })) as unknown as { items?: Item[]; pagination?: { total: number } };
  try {
    // Oldest first, and the reply is most likely among the newest.
    const total = (await page(0, 1)).pagination?.total ?? 0;
    for (let end = total, later: Item[] = []; end > 0; end -= 100) {
      const start = Math.max(0, end - 100);
      const items = [...((await page(start, end - start)).items ?? []), ...later];
      const found = items.find((item) => item.id === reply.replyId);
      // The name with its maker, which is what tells two models apart.
      if (found !== undefined) return [found, ...items.filter((item) => item.requestId === found.requestId)].flatMap(({ model }) => [model?.actual, model?.requested]).find((name) => name?.includes("/")) ?? "";
      later = items.slice(0, 100);
    }
  } catch (error) {
    console.warn(`fact-stamp: ${errorText(error)}`);
  }
  return "";
}

/** Send a draft: keep it, then set Checker to work. Answers with its id. @throws In words, when it can't be sent. */
export function useSend(add: ReturnType<typeof useDesk>["add"]) {
  const client = usePageClient();
  const check = useCheck();
  /** The last one tried. Trying the same again uses the same ids, in case it was kept and only the answer got lost. */
  const tried = useRef<{ sent: string; id: string; conversation: string }>(undefined);
  return useCallback(
    async (text: string, against: Draft["against"], from?: { workerId: string; sessionId: string; replyId: string }): Promise<string> => {
      const [team, app] = await Promise.all([read<Listed[]>(client, ROSTER, "roster"), read<App>(client, "lab-context", "context")]);
      const who = from === undefined ? undefined : team.find((one) => one.id === from.workerId);
      const writer = from === undefined || who === undefined ? null : { name: who.name ?? who.id, model: await modelOf(client, from) };
      const sent = JSON.stringify([text, against]);
      if (tried.current?.sent !== sent) tried.current = { sent, id: newId("draft"), conversation: newId("fact-stamp") };
      const { id, conversation } = tried.current;
      const kept = await add({ do: "add", id, text, against, writer, reply: from?.replyId ?? null, conversation, team: who?.settings?.model ?? app.model });
      tried.current = undefined;
      // Another window sent this reply first, and has set Checker to work.
      if (kept.id !== id) return kept.id;
      // Kept by now. If Checker can't be reached, the draft's own screen says so and offers to try again.
      await check({ id, conversation, read: false }).catch((error) => console.warn(`fact-stamp: ${errorText(error)}`));
      return id;
    },
    [client, check, add],
  );
}

/** The conversations Checker is at work in now, whichever window asked. */
export function useBusy(): ReadonlySet<string> {
  const { value } = useLive<{ id: string; running: boolean }[]>(ROSTER, "workerSessions", { worker: CHECKER });
  return new Set(value?.filter((one) => one.running).map((one) => one.id));
}

/** How Checker's last turn in this conversation ended when it didn't get to its own end, and the way to stop the one that runs. */
export function useTurn(conversation: string): { stumble: string | undefined; stopped: boolean; stop: () => Promise<void> } {
  const client = usePageClient();
  const { value } = useLive<{ id: string; startedAt: number; status: string; error: { message: string } | null }[]>(ROSTER, "sessionTurns", { sessionId: conversation });
  const last = value?.reduce<(typeof value)[number] | undefined>((latest, one) => (latest === undefined || one.startedAt >= latest.startedAt ? one : latest), undefined);
  const stop = async () => {
    const found = (await read<Listed[]>(client, ROSTER, "roster")).find((one) => one.id === CHECKER);
    if (found === undefined) return;
    const flow = client.flow(found.flow);
    await Promise.all((value ?? []).filter((one) => one.status === "in_progress").map((one) => flow.request(one.id).abort()));
  };
  return { stumble: last?.status === "failed" ? (last.error?.message ?? "It stopped.") : undefined, stopped: last?.status === "aborted", stop };
}

/** `value`, kept in this browser under `key`. */
export function useKept(key: string, first: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  // Written at once, not in an effect: the screen that clears it may be gone before one runs.
  const keep = useCallback(
    (next: string) => {
      localStorage.setItem(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, keep];
}
