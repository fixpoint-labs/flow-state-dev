/**
 * Runs as its own process (`direct-providers.test.ts`): opens Workstation on the folder in `argv[2]`, says one line to the
 * researcher, and prints each model call that left, as `<host> <model>`. Every call is refused here (as out of budget for a host in `SPENT_HOSTS`), so none is billed.
 */
import { openAppFolder } from "@flow-state-dev/app/host";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { workstation } from "../../../kit.mts";
import { workstationApp } from "../../../server/app.ts";

globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const { host } = new URL(url instanceof Request ? url.url : url);
  const model = new Headers(init?.headers).get("ai-language-model-id") ?? (typeof init?.body === "string" ? (JSON.parse(init.body) as { model?: string }).model : undefined);
  if (model !== undefined) console.log(`CALL ${host} ${model}`);
  // A provider with no budget left, by host (`SPENT_HOSTS`).
  if (process.env.SPENT_HOSTS?.split(",").includes(host)) return Response.json({ error: { message: "out of budget" } }, { status: 402 });
  return Response.json({ error: { message: "stop here", type: "invalid_request_error" } }, { status: 400 });
}) as typeof fetch;

const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: process.argv[2]!, principals: "single", write: () => {} });
const state = await workstationApp(opened);
const client = createClient({ userId: "you", baseUrl: "", fetcher: createInProcessFetch(state as never) as unknown as typeof fetch });
const session = await createWorkforceClient(client).ensureWorkerSession({ worker: "teammates.researcher" });
await (await client.flow(session.flowId ?? session.flowKind).send("respond", { message: "Hello." }, { sessionId: session.id })).result();
process.exit(0);
