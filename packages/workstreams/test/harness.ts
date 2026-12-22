/**
 * An app with the workstreams kit, served in process over the real HTTP routes: a `recorder`
 * flow whose `record` action opens a workstream by key (the app's own event), a `reader` flow a
 * second user tries to write an entry through, and two users in one organization.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import { z } from "zod";
import {
  openWorkstream,
  progressKey,
  WORKSTREAM_FLOW,
  WORKSTREAM_PROGRESS_PATTERN,
  workstreamProgress,
  workstreams,
  type DefinedWorkstream,
  type WorkstreamFlowOptions,
  type WorkstreamProgress,
} from "../src/index";

const ORG = "acme";

/** Boot the app with `defined` installed. */
export async function bootApp(defined: readonly DefinedWorkstream[], options: Pick<WorkstreamFlowOptions, "onMessageReceived"> = {}) {
  const record = handler({
    name: "record",
    inputSchema: z.object({ workstream: z.string(), key: z.string(), title: z.string(), input: z.record(z.unknown()) }),
    outputSchema: z.object({ sessionId: z.string(), adopted: z.boolean() }),
    execute: async (input, ctx) => {
      const opened = await openWorkstream(ctx, input);
      return { sessionId: opened.sessionId, adopted: opened.adopted };
    },
  });
  const forge = handler({
    name: "forge",
    inputSchema: z.object({ owner: z.string(), session: z.string() }),
    outputSchema: z.object({ wrote: z.boolean(), error: z.string().optional() }),
    resources: { progress: workstreamProgress },
    execute: async (input, ctx) => {
      const progress = (ctx.resources as unknown as { progress: ResourceCollectionRef<WorkstreamProgress> }).progress;
      try {
        await progress.upsert(progressKey(input.owner, input.session), { status: "done" });
        return { wrote: true };
      } catch (error) {
        return { wrote: false, error: String((error as Error).message).slice(0, 200) };
      }
    },
  });
  const recorder = defineFlow({ kind: "recorder", actions: { record: { block: record } } } as never)() as unknown as FlowInstance;
  const reader = defineFlow({ kind: "reader", resources: { progress: workstreamProgress }, actions: { forge: { block: forge } } } as never)() as unknown as FlowInstance;

  const stores = inMemoryStores();
  const state = createFlowState({
    flows: [recorder, reader],
    kits: [workstreams({ workstreams: [...defined], ...options })],
    stores: { default: { primary: stores } },
    durable: true,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : null;
    },
  } as never);
  const inProcess = createInProcessFetch(state);
  const runtime = await state.getRuntime();

  const call = async (method: "GET" | "POST", user: string, path: string, body?: unknown) => {
    const response = await inProcess(`/api/flows/${path}`, {
      method,
      headers: { "content-type": "application/json", "x-user": user },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, json: text ? JSON.parse(text) : undefined };
  };

  const settled = async (user: string, flow: string, requestId: string) => {
    for (let i = 0; i < 2000; i++) {
      const polled = await call("GET", user, `${flow}/requests/${requestId}/status`);
      if (["completed", "errored", "failed", "cancelled", "aborted", "suspended"].includes(polled.json?.status)) return polled.json;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`request ${requestId} never settled`);
  };

  /** Run `action` on `flow` in `sessionId` as `user`, wait for it, and answer its output. */
  const act = async (user: string, flow: string, sessionId: string, action: string, input: unknown) => {
    const answer = await call("POST", user, `${flow}/${sessionId}/actions/${action}`, { userId: user, input });
    const requestId = answer.json?.request?.id;
    if (requestId === undefined) throw new Error(`${action}: ${answer.status} ${JSON.stringify(answer.json)}`);
    const status = await settled(user, flow, requestId);
    const { json } = await call("GET", user, `sessions/${sessionId}/requests?include_result_output=true`);
    const found = (json?.requests ?? []).find((r: any) => r.id === requestId) ?? {};
    if (found.status !== "completed") throw new Error(`${action}: ${found.status ?? status?.status} ${JSON.stringify(found.result?.error ?? status)}`);
    return found.result?.output;
  };

  /** A new session of `flow` for `user`. */
  const session = async (user: string, flow: string) => {
    const created = await call("POST", user, `${flow}/sessions`, { userId: user });
    if (created.status >= 400) throw new Error(JSON.stringify(created.json));
    return created.json.session.id as string;
  };

  /** Every workstream session `user` has, from the session store's list. */
  const workstreamSessions = (user: string) => runtime.stores.session.list({ flowKind: WORKSTREAM_FLOW, userId: user, parentage: "all" });

  /** The entries `user` reads through the browser's resource route. */
  const entries = async (user: string) => {
    const { status, json } = await call("GET", user, `resources/org/${encodeURIComponent(WORKSTREAM_PROGRESS_PATTERN)}/entries`);
    if (status !== 200) throw new Error(`entries: ${status} ${JSON.stringify(json)}`);
    return (json.items as Array<{ storageKey: string; value: WorkstreamProgress }>).map((item) => ({ storageKey: item.storageKey, ...item.value }));
  };

  /** Wait until no request of `sessionId` is still running or queued. */
  const quiet = async (user: string, sessionId: string) => {
    for (let i = 0; i < 2000; i++) {
      const { json } = await call("GET", user, `sessions/${sessionId}/requests`);
      const live = (json?.requests ?? []).filter((r: any) => ["in_progress", "queued", "pending", "running"].includes(r.status));
      if (live.length === 0) return json?.requests ?? [];
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`session ${sessionId} never went quiet`);
  };

  /** The stop `sessionId` waits on the person in, if any. */
  const stopOf = async (user: string, sessionId: string) => {
    const requests = await quiet(user, sessionId);
    const parked = requests.find((r: any) => r.status === "suspended");
    if (parked === undefined) return undefined;
    const [gate] = (await runtime.runtimeConfig.durabilityProvider!.listSuspended({ status: "pending" })).filter((s: any) => s.requestId === parked.id);
    return gate === undefined ? undefined : { requestId: parked.id as string, suspensionId: gate.suspensionId as string, message: gate.message as string };
  };

  /** Answer the person's stop with `verdict`, through the answer route. */
  const answer = (user: string, stop: { requestId: string; suspensionId: string }, verdict: string) => answerWith(user, stop, { verdict });

  /** Answer the person's stop with `data` (a verdict, and a note beside it), through the answer route. */
  const answerWith = async (user: string, stop: { requestId: string; suspensionId: string }, data: { verdict: string; note?: string }) => {
    const answered = await call("POST", user, `${WORKSTREAM_FLOW}/requests/${stop.requestId}/answer`, {
      suspensionId: stop.suspensionId,
      action: "submit",
      data,
    });
    if (answered.status >= 400) throw new Error(`answer: ${answered.status} ${JSON.stringify(answered.json)}`);
    // The answer continues the stopped request: wait until it has moved on from the stop.
    for (let i = 0; i < 2000; i++) {
      const record = await runtime.stores.request.get(stop.requestId);
      const gates = await runtime.runtimeConfig.durabilityProvider!.listSuspended({ status: "pending" });
      const stillOnIt = gates.some((g: any) => g.requestId === stop.requestId && g.suspensionId === stop.suspensionId);
      const newGate = gates.some((g: any) => g.requestId === stop.requestId && g.suspensionId !== stop.suspensionId);
      if (!stillOnIt && (newGate || ["completed", "failed", "aborted", "interrupted"].includes(record?.status ?? ""))) return answered.json;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`the answered request ${stop.requestId} never moved on`);
  };

  return { state, runtime, stores, call, act, session, workstreamSessions, entries, quiet, stopOf, answer, answerWith, dispose: () => state.dispose() };
}
