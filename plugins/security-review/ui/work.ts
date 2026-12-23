/** Giving a hole to Coder: who can change the project here, and a task filed for them. */
import { useMemo } from "react";
import type { Client } from "@flow-state-dev/client";
import type { taskFor } from "./rules";
import { conversationWith, useLive } from "./shared/page";

/** Coder's tasks are started in this teammate's conversation. */
const LEAD = "teammates.chief-of-staff";
const CODER = "teammates.coder";

/** Who can change the project: Coder with a coding tool that is ready, or nobody. */
export type Coder = { readonly ready: true; readonly harness: string; readonly label: string; readonly chosen: boolean } | { readonly ready: false };
export function useCoder(): Coder | undefined {
  const { value: context } = useLive<{ coding: { on: boolean } }>("lab-context", "context");
  const on = context?.coding.on === true;
  const { value: tools } = useLive<{ harness: string; label: string; ready: boolean; chosen?: boolean }[]>("harnesses", "readiness", {}, on);
  return useMemo(() => {
    if (context === undefined || (on && tools === undefined)) return undefined;
    const tool = on ? (tools!.find((one) => one.chosen === true && one.ready) ?? tools!.find((one) => one.ready)) : undefined;
    return tool === undefined ? { ready: false } : { ready: true, harness: tool.harness, label: tool.label, chosen: tool.chosen === true };
  }, [context, on, tools]);
}

export type Task = { readonly id: string; readonly status: string; readonly ownerSessionId: string };
/** The tasks of the team, by id. */
export function useTasks(on: boolean): ReadonlyMap<string, Task> {
  const { value } = useLive<{ tasks: Task[] }>("workforce-roster", "inbox", { done: true }, on);
  return useMemo(() => new Map((value?.tasks ?? []).map((task) => [task.id, task])), [value]);
}

/** File `task` for Coder. Resolves with its id. */
export async function giveToCoder(client: Client, coder: Coder & { ready: true }, task: ReturnType<typeof taskFor>): Promise<string> {
  const { flow, sessionId } = await conversationWith(client, LEAD);
  const run = async (action: string, input: Record<string, unknown>) => {
    const done = await (await client.flow(flow).send(action, input, { sessionId })).result({ pollMs: 200 });
    if (done.status !== "completed") throw new Error(done.error?.message ?? "The task wasn’t taken.");
    return done.output as { ok?: boolean; taskId?: string; error?: string };
  };
  if (!coder.chosen) await run("setSessionFields", { fields: { codeWith: { harness: coder.harness } } });
  const filed = await run("createTask_tasks", { assignee: CODER, ...task });
  if (filed.ok !== true || filed.taskId === undefined) throw new Error(filed.error ?? "The task wasn’t taken.");
  return filed.taskId;
}
