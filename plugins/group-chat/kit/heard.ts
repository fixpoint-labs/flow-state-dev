/**
 * Hearing teammates. Every request in the app ends in this hook; the ones that matter ran in a
 * teammate's own conversation on a chat's board: a turn the chat gave it, a message from another
 * member, or the end of a task it had started from there. Each is told to the chat.
 */
import { dispatcher, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Started } from "../ui/words";
import { placeOf } from "./board";
import { HOST, KIND } from "./names";
import { why } from "./why";

const started = z.object({ session: z.string(), id: z.string(), title: z.string(), to: z.string() });
/** What a chat is told. `by` is the teammate, and `tag` the copy whose board it was on. `text` is empty when nothing was said, and `problem` says why. `after` is the task whose end it is about. */
export const heardSchema = z.object({ chat: z.string(), tag: z.string().default(""), message: z.string(), by: z.string(), text: z.string(), problem: z.string(), tasks: z.array(started), after: z.string().default("") });
export type Heard = z.infer<typeof heardSchema>;

/** Tell the chat, in the chat's own conversation. */
export const tellChat = dispatcher({
  name: "tellGroupChat",
  flowKind: KIND,
  action: "answered",
  inputSchema: heardSchema,
  session: { id: (input) => input.chat },
});

type Item = { readonly requestId?: string; readonly role?: string; readonly itemVisibility?: { readonly client?: boolean }; readonly payload?: unknown };
/** A message's words: kept as the text itself, or as content in parts. */
function textOf(payload: unknown): string {
  const content = typeof payload === "string" ? payload : (payload as { content?: unknown } | undefined)?.content;
  return typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "";
}
/** What the request that just ended left in its conversation. */
function leftBy(ctx: BlockContext, requestId: string) {
  const items = (ctx.session.items.all({ itemTypes: ["message", "data"] } as never) as unknown as readonly Item[]).filter((item) => item.requestId === requestId);
  const data = (type: string) => items.flatMap(({ payload }) => {
    const { dataType, value } = (payload ?? {}) as { dataType?: string; value?: Record<string, unknown> };
    return dataType === type && value !== undefined ? [value] : [];
  });
  return {
    tasks: data("workforce:task").map((task): Started => ({ session: ctx.session.identity.id, id: String(task.taskId), title: String(task.title), to: String(task.assignee ?? "") })),
    ended: data("workforce:result").map(({ title }) => String(title)).at(-1) ?? "",
    // The last words a user could read there. What only the model reads, such as a task's result, is no answer.
    said: items.filter(({ role, itemVisibility }) => role === "assistant" && itemVisibility?.client !== false).map(({ payload }) => textOf(payload)).at(-1) ?? "",
  };
}

const ended = z.object({ requestId: z.string(), actionName: z.string(), status: z.string().optional(), output: z.unknown().optional(), error: z.unknown().optional() }).passthrough();
const which = handler({
  name: "whichGroupChat",
  inputSchema: ended,
  outputSchema: heardSchema,
  execute: (input, ctx) => {
    const none: Heard = { chat: "", tag: "", message: "", by: "", text: "", problem: "", tasks: [], after: "" };
    const { messageBoardId, workerId } = ctx.session.state as { messageBoardId?: unknown; workerId?: unknown };
    const place = typeof messageBoardId === "string" ? placeOf(messageBoardId) : undefined;
    // Cut off rather than over: the screens notice, and tell the chat through `resume`.
    if (place === undefined || typeof workerId !== "string" || input.status === "interrupted") return none;
    const problem = input.status === "completed" ? "" : input.status === "aborted" ? "It was stopped." : why(input.error);
    const { tasks, ended: after, said } = leftBy(ctx, input.requestId);
    const about = { ...none, ...place, by: workerId, problem, tasks };
    if (input.actionName === "onTaskSettled") return workerId === HOST || said.trim() === "" ? none : { ...about, message: input.requestId, text: said, after };
    const message = (ctx.request.state as { workforceReceivedMessageId?: unknown }).workforceReceivedMessageId;
    if (input.actionName !== "onMessageReceived" || typeof message !== "string") return none;
    return { ...about, message, text: String((input.output as { reply?: unknown } | undefined)?.reply ?? "") };
  },
});
const nothing = handler({ name: "notAGroupChat", inputSchema: z.unknown(), outputSchema: z.object({}), execute: () => ({}) });
/** Tells a chat what a teammate on its board just did. A board that belongs to something else has no chat to tell. */
export const hear = sequencer({ name: "hearGroupChat", inputSchema: ended })
  .step(which)
  .stepIf((one) => one.chat !== "", sequencer({ name: "tellIfThere", inputSchema: heardSchema }).step(tellChat).rescue([{ block: nothing }]));
