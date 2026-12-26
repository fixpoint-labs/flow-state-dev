/** What the screens read from Teammates, and how an answer goes back. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Client, type LiveRead, viewRef } from "@flow-state-dev/client";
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

/** What the row and the sheet draw. */
export interface Plant {
  /** Undefined until the first read. After a failed one it is the last that was read. */
  readonly look: Look | undefined;
  readonly questions: readonly Question[];
  readonly inbox: Inbox;
  readonly now: number;
  readonly failed: boolean;
  readonly refresh: () => void;
}

const TAKEN = "office-plant:taken";
const READ = "office-plant:read";
/** One answer of the inbox view, and when it was asked for. */
type Reading = { readonly inbox: Inbox; readonly asked: number };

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

/** The least time between two reads of the inbox, in milliseconds. */
const PACE = 5_000;
const INBOX = viewRef("workforce-roster", "inbox");

/**
 * The inbox with its finished tasks, kept current at the plant's own pace. Any change to any task
 * asks for all of them again, and with hundreds finished that is work for Teammates. So the first
 * change after a quiet moment is read at once, and those that follow wait for `PACE` and share a read.
 * The row and the sheet each read, and tell each other what they got, so they never show two states.
 */
function useInbox() {
  const client = usePageClient();
  const [reading, setReading] = useState<Reading>();
  const [failed, setFailed] = useState(false);
  const live = useRef<LiveRead>(undefined);
  useEffect(() => {
    const take = (event: Event) => {
      const { detail } = event as CustomEvent<Reading>;
      setReading((now) => (now === undefined || detail.asked >= now.asked ? detail : now));
    };
    window.addEventListener(READ, take);
    const own = client.live<Reading>([], {
      topicsFromResult: true,
      read: async () => {
        const asked = Date.now();
        const { value, topics, hears } = await client.view(INBOX, { done: true } as never);
        return { value: { inbox: value as Inbox, asked }, topics, hears };
      },
      pace: { quietMs: 0, minIntervalMs: PACE },
      onValue: (detail) => window.dispatchEvent(new CustomEvent(READ, { detail })),
      onStale: setFailed,
    });
    live.current = own;
    return () => {
      own.close();
      window.removeEventListener(READ, take);
    };
  }, [client]);
  const refresh = useCallback(() => live.current?.refresh(), []);
  return { value: reading?.inbox, failed, refresh };
}

/** The plant as it is now. A question goes as soon as its answer is taken, not on the next read. */
export function usePlant(): Plant {
  const answered = useTaken();
  const { value, failed, refresh } = useInbox();
  const now = useNow();
  const questions = useMemo(() => questionsOf(value ?? NOTHING).filter((one) => !answered.has(one.id)), [value, answered]);
  const look = useMemo(() => {
    if (value === undefined) return undefined;
    const { finished, today } = finishedOf(value, now);
    return lookOf(questions, finished, today);
  }, [value, questions, now]);
  return { look, questions, inbox: value ?? NOTHING, now, failed, refresh };
}

/** Teammates' names by their ids. */
export function useNames(): (id: string | null) => string | null {
  const { value } = useLive<{ id: string; name: string | null }[]>("workforce-roster", "roster");
  return useCallback((id) => (id === null ? null : (value?.find((one) => one.id === id)?.name ?? null)), [value]);
}

/** An answer: words, or a yes or no to an approval. */
export type Given = { readonly text: string } | { readonly yes: boolean };

/** An error's words: the server's own when it gave some, without the code in front. */
function wordsOf(error: unknown): string {
  const body = (error as { body?: { error?: unknown; message?: unknown } } | null)?.body;
  const said = [body?.error, body?.message].find((one): one is string => typeof one === "string" && one !== "");
  return (said ?? errorText(error)).replace(/^[a-z_]+: /, "");
}

/** Whether the answer was taken isn't known: it may have been, with only the reply lost. */
export class Unconfirmed extends Error {}

/** How long an answer may take before it counts as unconfirmed. */
const PATIENCE = 30_000;
const tooLong = () => new Promise<never>((_, reject) => setTimeout(() => reject(new Unconfirmed()), PATIENCE));

/** Teammates looked at the request and said no. Anything else that goes wrong on the way says nothing about the answer. */
const refused = (error: unknown): boolean => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500;
};
/** What a request to answer failed with: the refusal, or `Unconfirmed`. */
const lost = (error: unknown): never => {
  throw refused(error) ? error : new Unconfirmed();
};

/** Send `given` as the answer to `question`. Resolves once it was taken, and rejects with the reason when it wasn't. */
async function send(client: Client, { id, route }: Question, given: Given): Promise<void> {
  if (route === null) throw new Error("This one is answered in its conversation.");
  if (route.kind === "suspension") {
    const action = "text" in given ? "submit" : given.yes ? "approve" : "reject";
    await client.flow(route.flowId).request(route.requestId).answer({ suspensionId: route.suspensionId, action, ...("text" in given ? { data: given.text } : {}) }).catch(lost);
    return;
  }
  const sent = await client.flow(route.flowId).send(route.action, { id: route.taskId, answers: id, ...("text" in given ? { message: given.text } : { done: given.yes }) }, { sessionId: route.sessionId }).catch(lost);
  const done = await sent.result({ pollMs: 100, timeoutMs: PATIENCE }).catch(() => {
    throw new Unconfirmed();
  });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Teammates didn't take it.");
  const output = done.output as { ok?: boolean; error?: string } | undefined;
  if (output?.ok === false) throw new Error(output.error ?? "Teammates didn't take it.");
  if (output?.ok !== true) throw new Unconfirmed();
}

/**
 * Sends an answer to a question. The promise resolves once Teammates took it, and the row and the
 * sheet drop the question. It rejects with `Unconfirmed` when no reply says either way within
 * `PATIENCE`, and with an error in Teammates' own words when it refused.
 */
export function useAnswer(): (question: Question, given: Given) => Promise<void> {
  const client = usePageClient();
  return useCallback(
    async (question, given) => {
      try {
        await Promise.race([send(client, question, given), tooLong()]);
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
