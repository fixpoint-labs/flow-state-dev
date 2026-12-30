/**
 * The tool-limits goal's `stop` leg, as a person's app does it: the `limits`
 * host in this process, driven through `@flow-state-dev/client`. It sends the
 * `stop` action (an MCP call to a server that holds it, `timeoutMs: 2000`),
 * waits until the MCP server has the call, stops the request through the
 * client 1s later, and watches it until 4s after the call. Then it prints what
 * a client sees on one `__GOAL__<json>` line: the request's status and items.
 *
 * A separate process, run from the tree under test, so the base control runs
 * that tree's engine and client. Its own copy of the report write, since a tree
 * the goal is copied into may not have `goals/lib`'s.
 */
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { buildHost } from "./fsdev.config.mts";

const USER = "goal-user";
const MCP_URL = process.env.GOAL_MCP_URL ?? "";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const state = buildHost({
  resolvePrincipal: (context: { request?: Request }) => {
    const user = context.request?.headers.get("x-user");
    return typeof user === "string" ? { userId: user, orgId: "goal-org" } : null;
  },
});
const inProcess = createInProcessFetch(state as never);
const client = createClient({
  userId: USER,
  fetcher: (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-user", USER);
    return inProcess(input, { ...init, headers });
  },
});

const flow = client.flow("limits");
const sessionId = (await flow.createSession({ state: {} })).id;
const handle = await flow.send("stop" as never, { message: "Leg stop: wait for the report." } as never, { sessionId } as never);

// The call's own clock: when the MCP server got it.
let calledAt: number | undefined;
for (let i = 0; i < 200 && calledAt === undefined; i += 1) {
  const held = (await (await fetch(`${MCP_URL}/log`)).json()) as Array<{ leg: string; method: string; receivedAt: number }>;
  calledAt = held.find((h) => h.leg === "stop" && h.method === "tools/call")?.receivedAt;
  if (calledAt === undefined) await sleep(50);
}
let stoppedAt: number | undefined;
if (calledAt !== undefined) {
  await sleep(Math.max(0, calledAt + 1_000 - Date.now()));
  stoppedAt = Date.now();
  await handle.abort();
  await sleep(Math.max(0, calledAt + 4_000 - Date.now()));
}
const status = (await handle.status()).status;
const listed = await client.sessions.requests(sessionId, { includeItems: true, limit: 10 });
const items = (listed.find((r) => r.id === handle.id) as { items?: unknown[] } | undefined)?.items ?? [];

await new Promise<void>((resolve) => process.stdout.write(`__GOAL__${JSON.stringify({ calledAt, stoppedAt, status, items })}\n`, () => resolve()));
process.exit(0);
