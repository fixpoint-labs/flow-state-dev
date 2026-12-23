/** What the screens read from Teammates, and how an answer goes back. */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { errorText, useLive, usePageClient } from "./shared/page";
import { finishedOf, type Inbox, type Look, lookOf, type Question, questionsOf } from "./rules";

const NOTHING: Inbox = { items: [], tasks: [] };

/** The time, to the minute: flowers go at midnight and "waited 5 minutes" goes on, with no news from Teammates. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export interface Plant {
  /** Undefined until the first read. After a failed one it is the last that was read. */
  readonly look: Look | undefined;
  readonly questions: readonly Question[];
  readonly now: number;
  readonly failed: string | undefined;
  readonly refresh: () => void;
}

/** The plant as it is now. `answered` leaves out questions this page has had an answer taken for. */
export function usePlant(answered?: ReadonlySet<string>): Plant {
  const { value, failed, refresh } = useLive<Inbox>("workforce-roster", "inbox", { done: true });
  const now = useNow();
  const questions = useMemo(() => questionsOf(value ?? NOTHING).filter((one) => answered?.has(one.id) !== true), [value, answered]);
  const look = useMemo(() => {
    if (value === undefined) return undefined;
    const { finished, today } = finishedOf(value, now);
    return lookOf(questions, finished, today);
  }, [value, questions, now]);
  return { look, questions, now, failed, refresh };
}

/** Teammates' names by their ids. */
export function useNames(): (id: string | null) => string | null {
  const { value } = useLive<{ id: string; name: string | null }[]>("workforce-roster", "roster");
  return useCallback((id) => (id === null ? null : (value?.find((one) => one.id === id)?.name ?? null)), [value]);
}

export type Given = { readonly text: string } | { readonly yes: boolean };

/** An error's words: the server's own when it gave some, without the code in front. */
function wordsOf(error: unknown): string {
  const body = (error as { body?: { error?: unknown; message?: unknown } } | null)?.body;
  const said = [body?.error, body?.message].find((one): one is string => typeof one === "string" && one !== "");
  return (said ?? errorText(error)).replace(/^[a-z_]+: /, "");
}

/** Send `given` as the answer to `question`. Resolves once it was taken, and rejects with the reason when it wasn't. */
async function send(client: Client, { id, route }: Question, given: Given): Promise<void> {
  if (route === null) throw new Error("This one is answered in its conversation.");
  if (route.kind === "suspension") {
    const action = "text" in given ? "submit" : given.yes ? "approve" : "reject";
    await client.flow(route.flowId).request(route.requestId).answer({ suspensionId: route.suspensionId, action, ...("text" in given ? { data: given.text } : {}) });
    return;
  }
  const sent = await client.flow(route.flowId).send(route.action, { id: route.taskId, answers: id, ...("text" in given ? { message: given.text } : { done: given.yes }) }, { sessionId: route.sessionId });
  const done = await sent.result({ pollMs: 100, timeoutMs: 30_000 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Teammates didn't take it.");
  const output = done.output as { ok?: boolean; error?: string } | undefined;
  if (output?.ok !== true) throw new Error(output?.error ?? "Teammates didn't say whether it took it.");
}

export function useAnswer(): (question: Question, given: Given) => Promise<void> {
  const client = usePageClient();
  return useCallback(
    async (question, given) => {
      try {
        await send(client, question, given);
      } catch (error) {
        throw new Error(wordsOf(error));
      }
    },
    [client],
  );
}
