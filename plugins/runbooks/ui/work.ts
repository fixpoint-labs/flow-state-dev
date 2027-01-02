/** What a page asks of Runbook Clerk's flow, which runs the runs: take one on, call its task off, answer its teammate. */
import { type Client, viewRef } from "@flow-state-dev/client";
import { doerOf, type Run, sessionFor } from "./rules";
import { errorText } from "@flow-state-dev/workstation/plugin-ui";

export const CLERK = "runbooks.clerk";
const ROSTER = "workforce-roster";

export type BoardTask = {
  id: string;
  status: string;
  run?: { requestId: string } | null;
  holds?: readonly { id: string; ask: { kind: string; prompt: string } }[];
  steers?: readonly { answers?: string }[];
};
type Hold = { id: string; source: { kind: "task" } | { kind: "suspension"; flowId: string | null; requestId: string; suspensionId: string }; ask: { kind: string; prompt: string; title?: string }; answerable: boolean };
export type Inbox = { items: { task: { taskId: string } | null; holds: Hold[] }[]; tasks: BoardTask[] };

const tasksNow = async (client: Client): Promise<readonly BoardTask[]> => ((await client.view(viewRef(ROSTER, "inbox"), { done: true } as never)).value as Inbox).tasks;

/** The flow teammate `worker` runs on. */
async function flowOf(client: Client, worker: string): Promise<string> {
  const roster = (await client.view(viewRef(ROSTER, "roster"))).value as { id: string; flow: string; standard: boolean }[];
  const found = roster.find((entry) => entry.id === worker && !entry.standard) ?? roster.find((entry) => entry.id === worker);
  if (found === undefined) throw new Error("That teammate isn't on your team any more.");
  return found.flow;
}

/** Open the run's own conversation with Clerk, under `sessionId`. Opening it again changes nothing. */
async function openConversation(client: Client, sessionId: string): Promise<void> {
  await client
    .flow(await flowOf(client, CLERK))
    .createSession({ sessionId, state: { workerId: CLERK } })
    .catch((error: { status?: number }) => {
      if (error.status !== 409) throw error; // 409: the conversation is already there.
    });
}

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
/** Open `run`'s conversation with Clerk, once from this page. */
export async function openRun(client: Client, run: string): Promise<void> {
  const known = opened.get(client) ?? new Set<string>();
  if (!known.has(run)) await openConversation(client, sessionFor(run));
  opened.set(client, known.add(run));
}
/** Take `run` as far as it goes without waiting. The server does the work and goes on by itself when a task ends, so no page waits for this. Answers the request, for who wants to. */
export async function moveOn(client: Client, run: string) {
  await openRun(client, run);
  return client.flow(await flowOf(client, CLERK)).send("advance", {}, { sessionId: sessionFor(run) });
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
  /** `review`: changes to the project. That and `elsewhere` only Workstation's own Inbox can answer. `pull-request`: nobody here answers it, GitHub does. */
  readonly takes: "words" | "yes-no" | "review" | "elsewhere" | "pull-request";
  readonly run: { readonly flow: string; readonly requestId: string; readonly suspensionId: string } | null;
}
export function waitsOf(inbox: Inbox | undefined, taskId: string | null | undefined): readonly Wait[] {
  if (inbox === undefined || taskId == null) return [];
  const asked: Wait[] = inbox.items
    .filter((item) => item.task?.taskId === taskId)
    .flatMap((item) => item.holds)
    .map((hold): Wait => {
      const run = hold.source.kind === "suspension" && hold.source.flowId !== null ? { flow: hold.source.flowId, requestId: hold.source.requestId, suspensionId: hold.source.suspensionId } : null;
      const own = hold.source.kind === "task";
      const takes = hold.ask.kind === "review" ? "review" : !hold.answerable || (!own && run === null) ? "elsewhere" : hold.ask.kind === "approval" ? "yes-no" : own && hold.ask.kind === "question" ? "words" : "elsewhere";
      return { id: hold.id, prompt: hold.ask.prompt, takes, run };
    });
  if (asked.length > 0) return asked;
  // The Inbox lists only what a person answers, so this wait is read off the task.
  const task = inbox.tasks.find((one) => one.id === taskId && one.status === "waiting");
  const outside = task?.holds?.find((hold) => hold.ask.kind === "external" && !task.steers?.some((steer) => steer.answers === hold.id));
  return outside === undefined ? [] : [{ id: outside.id, prompt: outside.ask.prompt, takes: "pull-request", run: null }];
}
export async function answerWait(client: Client, sessionId: string, taskId: string, wait: Wait, answer: string | boolean): Promise<void> {
  if (wait.run !== null) await client.flow(wait.run.flow).request(wait.run.requestId).answer({ suspensionId: wait.run.suspensionId, action: answer === true ? "approve" : "reject" });
  else await onBoard(client, sessionId, "updateTask_tasks", { id: taskId, answers: wait.id, ...(typeof answer === "boolean" ? { done: answer } : { message: answer }) });
}
