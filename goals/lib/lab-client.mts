/**
 * A Lab opened in this process, served and read as one user: for the goals
 * that call `openLab` themselves. `serveLab` in `lab-server.mts` is the
 * other shape, a Lab served from its config by a process of its own.
 */
import { createClient, type Client, type ClientFetch } from "@flow-state-dev/client";
import type { FlowState } from "@flow-state-dev/engine";
import { serve, type ServeHandle } from "@flow-state-dev/node";
import { taskActionName } from "@flow-state-dev/orchestration/inbox";
import { WORKER_TASK_BOARD_ID } from "@flow-state-dev/workforce/browser";

/** The collection every conversation's board keeps its rows in: Workforce's worker task board. */
export const CONVERSATION_BOARD_COLLECTION = WORKER_TASK_BOARD_ID;

/** The action that lists the tasks on a conversation's board. */
export const LIST_TASKS_ACTION = taskActionName("listTasks", CONVERSATION_BOARD_COLLECTION);

/** A client that reads the Lab at `baseUrl` as `userId`, with `bearerToken` on every call and stream. */
export function connect({ userId, bearerToken, baseUrl }: { userId: string; bearerToken?: string; baseUrl: string }): Client {
  const fetcher: ClientFetch = (input, init) => {
    const headers = new Headers(init?.headers);
    if (bearerToken !== undefined) headers.set("authorization", `Bearer ${bearerToken}`);
    return fetch(input, { ...init, headers });
  };
  return createClient({ userId, baseUrl, fetcher });
}

/** Serve `flowState` under `/api/flows` on 127.0.0.1 and a free port. */
export async function serveState(flowState: FlowState): Promise<{ baseUrl: string; handle: ServeHandle }> {
  const handle = await serve(flowState, { host: "127.0.0.1", port: 0, basePath: "/api/flows", handleSignals: false });
  await flowState.ready();
  return { baseUrl: `http://127.0.0.1:${handle.port}`, handle };
}
