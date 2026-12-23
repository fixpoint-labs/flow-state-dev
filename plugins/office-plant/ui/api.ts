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

const TAKEN = "office-plant:taken";

/** The questions this page has had an answer taken for. The row and the sheet are loaded apart, so the page's window tells both. */
function useTaken(): ReadonlySet<string> {
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const add = (event: Event) => setTaken((now) => new Set(now).add((event as CustomEvent<string>).detail));
    window.addEventListener(TAKEN, add);
    return () => window.removeEventListener(TAKEN, add);
  }, []);
  return taken;
}

/** The plant as it is now. A question goes as soon as its answer is taken, not on the next read. */
export function usePlant(): Plant {
  const answered = useTaken();
  const { value, failed, refresh } = useLive<Inbox>("workforce-roster", "inbox", { done: true });
  const now = useNow();
  const questions = useMemo(() => questionsOf(value ?? NOTHING).filter((one) => !answered.has(one.id)), [value, answered]);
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

/** The answer went out, and whether it was taken isn't known. */
export class Unconfirmed extends Error {}

/** Send `given` as the answer to `question`. Resolves once it was taken, and rejects with the reason when it wasn't. */
async function send(client: Client, { id, route }: Question, given: Given): Promise<void> {
  if (route === null) throw new Error("This one is answered in its conversation.");
  if (route.kind === "suspension") {
    const action = "text" in given ? "submit" : given.yes ? "approve" : "reject";
    await client.flow(route.flowId).request(route.requestId).answer({ suspensionId: route.suspensionId, action, ...("text" in given ? { data: given.text } : {}) });
    return;
  }
  const sent = await client.flow(route.flowId).send(route.action, { id: route.taskId, answers: id, ...("text" in given ? { message: given.text } : { done: given.yes }) }, { sessionId: route.sessionId });
  const done = await sent.result({ pollMs: 100, timeoutMs: 30_000 }).catch(() => {
    throw new Unconfirmed();
  });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Teammates didn't take it.");
  const output = done.output as { ok?: boolean; error?: string } | undefined;
  if (output?.ok === false) throw new Error(output.error ?? "Teammates didn't take it.");
  if (output?.ok !== true) throw new Unconfirmed();
}

export function useAnswer(): (question: Question, given: Given) => Promise<void> {
  const client = usePageClient();
  return useCallback(
    async (question, given) => {
      try {
        await send(client, question, given);
        window.dispatchEvent(new CustomEvent(TAKEN, { detail: question.id }));
      } catch (error) {
        if (error instanceof Unconfirmed) throw error;
        throw new Error(wordsOf(error));
      }
    },
    [client],
  );
}

const draftKey = (id: string) => `office-plant.draft.${id}`;

/** An answer being written, kept while this tab is open: a reload closes the sheet. Without storage it lives as long as the sheet. */
export function useDraft(id: string): [string, (text: string) => void] {
  const [text, setText] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey(id)) ?? "";
    } catch {
      return "";
    }
  });
  const write = useCallback(
    (next: string) => {
      setText(next);
      try {
        if (next === "") sessionStorage.removeItem(draftKey(id));
        else sessionStorage.setItem(draftKey(id), next);
      } catch {
        // Blocked or full: the field still has it.
      }
    },
    [id],
  );
  return [text, write];
}
