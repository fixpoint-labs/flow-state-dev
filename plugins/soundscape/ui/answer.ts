/** Answering what holds a piece of work, where Workstation's own Inbox sends it. */
import { ClientHttpError, type Client } from "@flow-state-dev/client";
import type { Question } from "./work";

export type Reply = { readonly words: string } | { readonly yes: boolean };

/** How a question is answered here: in words, with yes or no, or not here. */
export function answerWith({ source, kind }: Question): "words" | "yes or no" | undefined {
  if (source === undefined || source.flowId === null) return undefined;
  if (kind === "approval") return "yes or no";
  return kind === "question" && source.kind === "task" ? "words" : undefined;
}

/** Send `reply`. Throws the refusal in Workstation's own words. */
export async function answer(client: Client, question: Question, reply: Reply): Promise<void> {
  const source = question.source!;
  const flow = client.flow(source.flowId!);
  try {
    if (source.kind === "suspension") {
      await flow.request(source.requestId).answer({ suspensionId: source.suspensionId, action: "yes" in reply && reply.yes ? "approve" : "reject" });
      return;
    }
    const input = { id: source.taskId, answers: question.id, ...("words" in reply ? { message: reply.words } : { done: reply.yes }) };
    const sent = await flow.send(source.action!, input, { sessionId: source.sessionId! });
    const done = await sent.result({ pollMs: 150, timeoutMs: 30_000 });
    const output = done.output as { ok?: boolean; error?: string } | undefined;
    if (done.status !== "completed" || output?.ok === false) throw new Error(output?.error ?? done.error?.message ?? "That answer wasn't taken. Try again.");
  } catch (error) {
    if (error instanceof ClientHttpError && error.status === 0) throw new Error("Workstation didn't confirm that answer. Look again before you send it twice.");
    const body = error instanceof ClientHttpError ? (error.body as { error?: unknown; message?: unknown } | null) : null;
    const said = [body?.error, body?.message].find((words): words is string => typeof words === "string" && words !== "");
    throw said === undefined ? error : new Error(said);
  }
}
