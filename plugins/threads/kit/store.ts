/**
 * The thread list: one entry per reply, per user, on the server. The plugin's flow is the only
 * thing that changes it. The teammates' turns read it too, for the briefs (`brief.ts`).
 */
import { defineResource } from "@flow-state-dev/core";
import { updateStateWith, type UpdateStateRunner } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";

/** One thread: the reply it was started from, that reply's teammate and conversation, and the thread's own session. */
export const threadSchema = z.object({
  replyId: z.string().min(1),
  workerId: z.string().min(1),
  mainId: z.string().min(1),
  sessionId: z.string().min(1),
  title: z.string(),
  createdAt: z.number(),
  closedAt: z.number().nullable(),
});
export type Thread = z.infer<typeof threadSchema>;

/**
 * As it is kept: with the reply's words, which its first message quotes, and `said`, the last lines the
 * user typed in it, each with the message chain its turn started and the message it was passed to the main
 * conversation in, if one took it. They stay out of the list, which is read often.
 */
const keptSchema = threadSchema.extend({ reply: z.string(), said: z.array(z.object({ chain: z.string(), text: z.string(), passedIn: z.string().optional() })).default([]) });

/** What `open` takes: a thread, before the list dates it. */
export const openSchema = keptSchema.omit({ createdAt: true, closedAt: true, said: true });

const stateSchema = z.object({ threads: z.array(keptSchema) });
type State = z.infer<typeof stateSchema>;

/** Declared by every block and mixin that touches the list. */
export const threadResources = {
  threadsPlugin: defineResource({ ref: "threads/list", scope: "user", flowIsolation: false, stateSchema, default: { threads: [] } }),
};

const listOf = (ctx: BlockContext) => (ctx.resources as unknown as { threadsPlugin: UpdateStateRunner<State> & { readonly state: State } }).threadsPlugin;

const listed = ({ reply: _reply, said: _said, ...thread }: z.infer<typeof keptSchema>): Thread => thread;

/** The user's threads, oldest first. */
export const readThreads = (ctx: BlockContext): Thread[] => listOf(ctx).state.threads.map(listed);

/** The words of the reply a thread is about; `null` when it has no thread. */
export const readReply = (ctx: BlockContext, replyId: string): string | null => listOf(ctx).state.threads.find((thread) => thread.replyId === replyId)?.reply ?? null;

/** The reply's thread, opened: a new entry, or the one it has, whose session stays whatever `input` names. */
export async function openThread(ctx: BlockContext, input: z.infer<typeof openSchema>): Promise<Thread> {
  const now = Date.now();
  const opened = await updateStateWith(listOf(ctx), ({ threads }) => {
    const had = threads.find((thread) => thread.replyId === input.replyId);
    const thread = had === undefined ? { ...input, createdAt: now, closedAt: null, said: [] } : { ...had, closedAt: null };
    return { state: { threads: had === undefined ? [...threads, thread] : threads.map((each) => (each === had ? thread : each)) }, result: listed(thread) };
  });
  return opened!;
}

/** Close the reply's thread, keeping its entry; `null` when it has none. */
export async function closeThread(ctx: BlockContext, replyId: string): Promise<Thread | null> {
  const now = Date.now();
  const closed = await updateStateWith(listOf(ctx), ({ threads }) => {
    const had = threads.find((thread) => thread.replyId === replyId);
    if (had === undefined) return { state: { threads }, result: null };
    const thread = { ...had, closedAt: had.closedAt ?? now };
    return { state: { threads: threads.map((each) => (each === had ? thread : each)) }, result: listed(thread) };
  });
  return closed ?? null;
}

/** How much of what the user typed in a thread is kept: enough to tell what a "yes, do that" is about. A line is cut where Workforce refuses a message. */
const SAID = { lines: 5, chars: 8_000 };

/** Keep a line the user typed in the thread `sessionId`. Once per chain, since a turn that resumes comes here again. */
export async function keepSaid(ctx: BlockContext, sessionId: string, line: { chain: string; text: string }): Promise<void> {
  await updateStateWith(listOf(ctx), ({ threads }) => ({
    state: {
      threads: threads.map((each) =>
        each.sessionId !== sessionId || each.said.some(({ chain }) => chain === line.chain) ? each : { ...each, said: [...each.said, { ...line, text: line.text.slice(0, SAID.chars) }].slice(-SAID.lines) },
      ),
    },
    result: null,
  }));
}

/** The line the user typed that started `chain` in the thread `sessionId`, for the message `messageId` to carry. A line goes once: `undefined` when another message took it, or when no line of theirs started that chain. */
export async function passSaid(ctx: BlockContext, sessionId: string, chain: string | undefined, messageId: string): Promise<string | undefined> {
  return updateStateWith(listOf(ctx), ({ threads }) => {
    const line = threads.find((each) => each.sessionId === sessionId)?.said.find((each) => each.chain === chain);
    if (line === undefined || (line.passedIn ?? messageId) !== messageId) return { state: { threads }, result: undefined };
    const said = (thread: State["threads"][number]) => thread.said.map((each) => (each === line ? { ...line, passedIn: messageId } : each));
    return { state: { threads: threads.map((each) => (each.sessionId === sessionId ? { ...each, said: said(each) } : each)) }, result: line.text };
  });
}

/** What the line `messageId` carries was about: the thread's reply, and what the user had typed there before it. `undefined` when it carries none. */
export function readPassed(ctx: BlockContext, messageId: string): { reply: string; before: string[] } | undefined {
  for (const { reply, said } of listOf(ctx).state.threads) {
    const at = said.findIndex((line) => line.passedIn === messageId);
    if (at >= 0) return { reply, before: said.slice(0, at).map(({ text }) => text) };
  }
  return undefined;
}
