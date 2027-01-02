/** Giving a hole to a coder: who can change the project here, and a task filed for them. */
import { useMemo } from "react";
import type { Client } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { useLive, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import type { taskFor } from "./rules";

/** Coding tasks are started in this teammate's conversation. */
const LEAD = "teammates.chief-of-staff";

/** Who can change the project: a coder that can run here, or nobody. */
export type Coder = { readonly ready: true; readonly id: string; readonly name: string } | { readonly ready: false };

const idsOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The coders Chief of Staff can hand work to and whose coding agent is ready. The one it prefers goes first. */
export function useCoder(): Coder | undefined {
  const { value: context } = useLive<{ coding: { on: boolean } }>("lab-context", "context");
  const on = context?.coding.on === true;
  const { value: agents } = useLive<{ harness: string; ready: boolean }[]>("harnesses", "readiness", {}, { enabled: on });
  const team = useTeam();
  return useMemo(() => {
    if (context === undefined || (on && (agents === undefined || team === undefined))) return undefined;
    if (!on) return { ready: false };
    const { delegates, delegatesExcept, preferredCoder } = team!.find((one) => one.id === LEAD)?.settings ?? {};
    const able = team!.filter(
      ({ id, flow, settings }) =>
        flow === "coder" && (delegates === "all" || idsOf(delegates).includes(id)) && !idsOf(delegatesExcept).includes(id) && agents!.some((agent) => agent.harness === settings.harness && agent.ready),
    );
    const coder = able.find((one) => one.id === preferredCoder) ?? able[0];
    return coder === undefined ? { ready: false } : { ready: true, id: coder.id, name: coder.name ?? coder.id };
  }, [context, on, agents, team]);
}

type Row = { readonly id: string; readonly status: string; readonly ownerSessionId: string };
/** `waits`: it needs the user, for an answer or a look at the finished change. */
export type Task = Row & { readonly waits: boolean };
/** The tasks of the team, by id. Until they are `read`, they can be from the last time a finding was open. */
export function useTasks(on: boolean): { readonly tasks: ReadonlyMap<string, Task>; readonly read: boolean } {
  const { value, answered } = useLive<{ tasks: Row[]; items: { task: { taskId: string } | null }[] }>("workforce-roster", "inbox", { done: true }, { enabled: on });
  const tasks = useMemo(() => {
    const waiting = new Set((value?.items ?? []).map((item) => item.task?.taskId));
    return new Map((value?.tasks ?? []).map((task) => [task.id, { ...task, waits: waiting.has(task.id) }]));
  }, [value]);
  return { tasks, read: answered };
}

/** File `task` for `coder`. Resolves with its id. */
export async function giveToCoder(client: Client, coder: Coder & { ready: true }, task: ReturnType<typeof taskFor>): Promise<string> {
  const { id: sessionId, flowKind } = await createWorkforceClient(client).ensureWorkerSession({ worker: LEAD });
  const run = async (action: string, input: Record<string, unknown>) => {
    const done = await (await client.flow(flowKind).send(action, input, { sessionId })).result({ pollMs: 200 });
    if (done.status !== "completed") throw new Error(done.error?.message ?? "The task wasn’t taken.");
    return done.output as { ok?: boolean; taskId?: string; error?: string };
  };
  const filed = await run("createTask_tasks", { assignee: coder.id, ...task });
  if (filed.ok !== true || filed.taskId === undefined) throw new Error(filed.error ?? "The task wasn’t taken.");
  return filed.taskId;
}
