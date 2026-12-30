/** What a page asks of Runbook Clerk's flow, which runs the runs: take one on, call its task off, answer its teammate. */
import { type Client, viewRef } from "@flow-state-dev/client";
import { doerOf, type Run, sessionFor } from "./rules";
import { errorText, flowOf, openConversation, ROSTER } from "./shared/calls";

export const CLERK = "runbooks.clerk";

export type BoardTask = { id: string; status: string; run?: { requestId: string } | null };
type Hold = { id: string; source: { kind: "task" } | { kind: "suspension"; flowId: string | null; requestId: string; suspensionId: string }; ask: { kind: string; prompt: string; title?: string }; answerable: boolean };
export type Inbox = { items: { task: { taskId: string } | null; holds: Hold[] }[]; tasks: BoardTask[] };

const tasksNow = async (client: Client): Promise<readonly BoardTask[]> => ((await client.view(viewRef(ROSTER, "inbox"), { done: true } as never)).value as Inbox).tasks;

/** Run one action of the board in conversation `sessionId`, as the user. What it refuses is thrown in its own words, without the code before them. */
async function onBoard(client: Client, sessionId: string, action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const flow = await flowOf(client, CLERK);
  const sent = await client.flow(flow).send(action, input, { sessionId });
  const done = await client.flow(flow).request(sent.id).result({ pollMs: 100 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Workstation couldn't do that.");
  const output = (done.output ?? {}) as Record<string, unknown>;
  if (output.ok === false) throw new Error(String(output.error).replace(/^[a-z_]+: /, "").replace(/ ?Nothing was (filed|written)\./, ""));
  return output;
}

/** Runs whose conversation this page's client has opened. */
const opened = new WeakMap<Client, Set<string>>();
/** Take `run` as far as it goes without waiting. The server does the work and goes on by itself when a task ends, so no page waits for this. Answers the request, for who wants to. */
export async function moveOn(client: Client, run: string) {
  const sessionId = sessionFor(run);
  const known = opened.get(client) ?? new Set<string>();
  if (!known.has(run)) await openConversation(client, CLERK, sessionId);
  opened.set(client, known.add(run));
  return client.flow(await flowOf(client, CLERK)).send("advance", {}, { sessionId });
}

/** The same from a page, which goes on meanwhile. Lost on the way, the list beside the page asks again. */
export const nudge = (client: Client, run: string): void => void moveOn(client, run).catch((error: unknown) => console.warn("Runbooks couldn't take the run on yet.", error));

/** Call off the task of step `at` of `run` when it is going. Its run is stopped first, since cancelling the task alone would let it work on. */
export async function callOff(client: Client, run: Run, at: number): Promise<void> {
  const entry = run.entries[at];
  const last = entry?.attempts.at(-1);
  if (entry === undefined || last?.taskId == null || last.result !== null) return;
  const task = (await tasksNow(client)).find((one) => one.id === last.taskId);
  if (task === undefined || ["done", "failed", "cancelled"].includes(task.status)) return;
  const doer = doerOf(run.steps[at]!, entry).id;
  if (task.run != null && doer !== null) {
    await client.flow(await flowOf(client, doer)).request(task.run.requestId).abort().catch((error: unknown) => {
      if (!/terminal state/.test(errorText(error))) throw error; // It ended by itself.
    });
  }
  await onBoard(client, last.sessionId, "updateTask_tasks", { id: task.id, status: "cancelled" }).catch((error: unknown) => {
    if (!/\b(done|failed|cancelled)\b/.test(errorText(error))) throw error; // Ended in the meantime.
  });
}

/** Something the teammate needs from the user before it can go on. */
export interface Wait {
  readonly id: string;
  readonly prompt: string;
  /** `review`: changes to the project. That and `elsewhere` only Workstation's own Inbox can answer. */
  readonly takes: "words" | "yes-no" | "review" | "elsewhere";
  readonly run: { readonly flow: string; readonly requestId: string; readonly suspensionId: string } | null;
}
export function waitsOf(inbox: Inbox | undefined, taskId: string | null | undefined): readonly Wait[] {
  if (inbox === undefined || taskId == null) return [];
  return inbox.items
    .filter((item) => item.task?.taskId === taskId)
    .flatMap((item) => item.holds)
    .map((hold) => {
      const run = hold.source.kind === "suspension" && hold.source.flowId !== null ? { flow: hold.source.flowId, requestId: hold.source.requestId, suspensionId: hold.source.suspensionId } : null;
      const own = hold.source.kind === "task";
      const takes = hold.ask.kind === "review" ? "review" : !hold.answerable || (!own && run === null) ? "elsewhere" : hold.ask.kind === "approval" ? "yes-no" : own && hold.ask.kind === "question" ? "words" : "elsewhere";
      return { id: hold.id, prompt: hold.ask.prompt, takes, run };
    });
}
export async function answerWait(client: Client, sessionId: string, taskId: string, wait: Wait, answer: string | boolean): Promise<void> {
  if (wait.run !== null) await client.flow(wait.run.flow).request(wait.run.requestId).answer({ suspensionId: wait.run.suspensionId, action: answer === true ? "approve" : "reject" });
  else await onBoard(client, sessionId, "updateTask_tasks", { id: taskId, answers: wait.id, ...(typeof answer === "boolean" ? { done: answer } : { message: answer }) });
}
