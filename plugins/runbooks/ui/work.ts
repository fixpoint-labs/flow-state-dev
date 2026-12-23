/** Handing a step to its teammate: a real task, filed in a conversation with Runbook Clerk that is this step's alone. */
import { type Client, viewRef } from "@flow-state-dev/client";
import { goalOf, labelOf, materialFor, type Run } from "./rules";
import { errorText, flowOf, openConversation, ROSTER } from "./shared/calls";

export const CLERK = "teammates.runbooks-clerk";

export type BoardTask = { id: string; labels?: string[]; status: string; run?: { requestId: string } | null };
type Hold = { id: string; source: { kind: "task" } | { kind: "suspension"; flowId: string | null; requestId: string; suspensionId: string }; ask: { kind: string; prompt: string; title?: string }; answerable: boolean };
export type Inbox = { items: { task: { taskId: string } | null; holds: Hold[] }[]; tasks: BoardTask[] };

const tasksNow = async (client: Client): Promise<readonly BoardTask[]> => ((await client.view(viewRef(ROSTER, "inbox"), { done: true } as never)).value as Inbox).tasks;

/** Run one action of the board in conversation `sessionId`, as the user. What it refuses is thrown in its own words, without the code before them. */
async function onBoard(client: Client, sessionId: string, action: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const flow = await flowOf(client, CLERK);
  const sent = await client.flow(flow).send(action, input, { sessionId });
  const done = await client.flow(flow).request(sent.id).result({ pollMs: 100 });
  if (done.status !== "completed") throw new Error(done.error?.message ?? "Teammates couldn't do that.");
  const output = (done.output ?? {}) as Record<string, unknown>;
  if (output.ok === false) throw new Error(String(output.error).replace(/^[a-z_]+: /, "").replace(/ ?Nothing was (filed|written)\./, ""));
  return output;
}

/** File the task for step `at`, which this window has reserved. Answers its id. `lesson`: the user's note on it from an earlier run. */
export async function fileStep(client: Client, run: Run, at: number, lesson = ""): Promise<string> {
  const step = run.steps[at]!;
  const { attempts } = run.entries[at]!;
  const { sessionId, after } = attempts.at(-1)!;
  const label = labelOf(run, at, attempts.length);
  // A window that closed in the middle may have filed it, with only the answer lost.
  const already = (await tasksNow(client)).find((task) => task.labels?.includes(label));
  if (already !== undefined) return already.id;
  const context = materialFor(run, at);
  const task = { title: step.title, goal: goalOf(run, at, lesson), ...(context === "" ? {} : { context }), labels: [label], metadata: { runbooks: { run: run.id, at, turn: attempts.length } } };
  if (after !== null) return String((await onBoard(client, sessionId, "createTask_tasks", { ...task, followUpOf: after })).taskId);
  await openConversation(client, CLERK, sessionId);
  // The conversation has no teammate to give work to but this step's.
  await onBoard(client, sessionId, "addDelegate", { worker: step.owner }).catch((error: unknown) => {
    if (!/already/i.test(errorText(error))) throw error;
  });
  // To the conversation: its result then wakes nobody, and is only kept.
  return String((await onBoard(client, sessionId, "createTask_tasks", { ...task, assignee: step.owner, resultTo: "conversation" })).taskId);
}

/** Call off the task of the first step of `run` that isn't done, or `only` that one of its tasks, when it is going. Its run is stopped first, since cancelling the task alone would let it work on. */
export async function callOff(client: Client, run: Run, only?: string): Promise<void> {
  const at = run.entries.findIndex((one) => one.done === null);
  const entry = run.entries[at];
  if (entry === undefined) return;
  const last = entry.attempts.at(-1);
  if (last === undefined || last.sessionId === "") return;
  const label = labelOf(run, at, entry.attempts.length);
  const task = (await tasksNow(client)).find((one) => (only === undefined ? one.labels?.includes(label) : one.id === only));
  if (task === undefined || ["done", "failed", "cancelled"].includes(task.status)) return;
  if (task.run != null) {
    const flow = await flowOf(client, run.steps[at]!.owner!);
    await client.flow(flow).request(task.run.requestId).abort().catch((error: unknown) => {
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
  /** `elsewhere`: only Teammates' own Inbox can answer it. */
  readonly takes: "words" | "yes-no" | "elsewhere";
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
      const takes = !hold.answerable || (!own && run === null) ? "elsewhere" : hold.ask.kind === "approval" ? "yes-no" : own && hold.ask.kind === "question" ? "words" : "elsewhere";
      return { id: hold.id, prompt: hold.ask.prompt, takes, run };
    });
}
export async function answerWait(client: Client, sessionId: string, taskId: string, wait: Wait, answer: string | boolean): Promise<void> {
  if (wait.run !== null) await client.flow(wait.run.flow).request(wait.run.requestId).answer({ suspensionId: wait.run.suspensionId, action: answer === true ? "approve" : "reject" });
  else await onBoard(client, sessionId, "updateTask_tasks", { id: taskId, answers: wait.id, ...(typeof answer === "boolean" ? { done: answer } : { message: answer }) });
}
