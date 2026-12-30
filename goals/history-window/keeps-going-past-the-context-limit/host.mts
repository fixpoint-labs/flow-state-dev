/**
 * The goal's host: a workforce agent worker, served as it ships (the
 * workforce kit over a `WORKER.md` folder, the built-in `agent` flow), on
 * real models through the AI Gateway, over a SQLite file. It plays one leg's
 * conversation and records what the grade reads; it grades nothing.
 *
 * Run by `run.mts` as its own process. Against another commit (the control,
 * `GOAL_COMMIT`), `run.mts` copies this file into that checkout's `goals/`,
 * so every import resolves to that commit's packages. It imports only what
 * that commit's `goals/lib` has, and writes its `__GOAL__` line itself.
 *
 * Env, set by `run.mts`:
 * - `GOAL_PLAN`: a JSON file, `{ worker, steps }`, each step `{ kind: "turn", message, untilOverflow? }`
 *   or `{ kind: "compact", instructions }`. Turns marked `untilOverflow` stop
 *   once a turn failed or one of its model calls errored.
 * - `GOAL_TREE`: the workforce folder; `GOAL_MODELS`: JSON map of `goal/<name>` to a gateway model id.
 * - `GOAL_SCRATCH`: where the SQLite file and the record (`record.json`) go.
 *
 * What it records, by step: each turn's request (status, error, answer, the
 * items it stored), every model call (the block, its step, when it started
 * and ended, the messages it was sent, the provider's error as raised), the
 * summary resource's counts, items whose stored form changed or went away
 * since the step before, and the session resources whose key names a summary.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createModelResolver } from "@flow-state-dev/core";
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { defineAgentWorkerFlow, workerFlow } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { actingAs, silentLogger, workforceFolders } from "../../lib/index.mts";

type Step = { kind: "turn"; message: string; untilOverflow?: boolean } | { kind: "compact"; instructions: string };
type Plan = { worker: string; steps: Step[] };
type Message = { role: string; text: string };
type Call = { block: string; model: string; step: number; method: string; start: number; end?: number; error?: { name?: string; message: string; statusCode?: number }; messages: Message[] };

const USER_ID = "u_past_the_limit";
const ORG_ID = "org_past_the_limit";
const TURN_TIMEOUT_MS = 600_000;
const plan = JSON.parse(readFileSync(process.env.GOAL_PLAN!, "utf8")) as Plan;
const models = JSON.parse(process.env.GOAL_MODELS!) as Record<string, string>;
const scratch = process.env.GOAL_SCRATCH!;

/** Print the `__GOAL__` line. Resolves once it is flushed: `process.exit` drops a write still queued on a pipe. */
const report = (value: unknown) => new Promise<void>((resolve) => process.stdout.write(`__GOAL__${JSON.stringify(value)}\n`, () => resolve()));

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: { text?: string; type?: string; output?: unknown }) => part.text ?? (part.output !== undefined ? JSON.stringify(part.output) : "")).join("")
      : JSON.stringify(content ?? "");

const calls: Call[] = [];
let step = 0;

/** The real resolver, each model call recorded by the block that made it. Nothing here throws or answers in a model's place. */
function recordingResolver() {
  const real = createModelResolver() as unknown as (id: string, block?: string, options?: unknown) => any;
  const mapped = (id: string) => models[id] ?? id;
  const wrap = (id: string, block: string | undefined, model: any) =>
    new Proxy(model, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        const name = String(prop);
        const open = (options: { messages?: Array<{ role: string; content: unknown }> }): Call => {
          const call: Call = { block: block ?? id, model: mapped(id), step, method: name, start: Date.now(), messages: (options?.messages ?? []).map((m) => ({ role: m.role, text: textOf(m.content) })) };
          calls.push(call);
          return call;
        };
        const failed = (call: Call, error: any) => {
          call.end = Date.now();
          call.error = { name: error?.name, message: String(error?.message ?? error), statusCode: error?.statusCode ?? error?.cause?.statusCode };
        };
        if (name === "generate" || name === "generateStep") {
          return async (options: any) => {
            const call = open(options);
            try {
              const result = await value.call(target, options);
              call.end = Date.now();
              return result;
            } catch (error) {
              failed(call, error);
              throw error;
            }
          };
        }
        if (name === "stream" || name === "streamStep") {
          return (options: any) => {
            const call = open(options);
            const inner = value.call(target, options) as AsyncIterable<any>;
            return (async function* () {
              try {
                for await (const chunk of inner) {
                  if (chunk?.type === "error" && call.error === undefined) failed(call, chunk.error);
                  yield chunk;
                }
                call.end ??= Date.now();
              } catch (error) {
                failed(call, error);
                throw error;
              }
            })();
          };
        }
        return value.bind(target);
      }
    });
  return Object.assign((id: string, block?: string, options?: unknown) => wrap(id, block, real(mapped(id), block, options)), { resolveId: mapped });
}

async function main(): Promise<void> {
  const host = createFlowState({
    kits: [workforce()],
    folders: workforceFolders(process.env.GOAL_TREE!),
    fill: { [workforce.slots.workerFlows]: { agent: workerFlow((installation) => defineAgentWorkerFlow({ installation })) } },
    stores: { default: { primary: sqliteStores({ filename: join(scratch, "conversation.sqlite") }) } },
    logger: silentLogger,
    modelResolver: recordingResolver(),
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG_ID } : null;
    }
  } as never);
  const steps: any[] = [];
  try {
    const http = actingAs((await host.getRouter()) as any, USER_ID);
    const stores = (await host.getRuntime()).stores as any;
    const sessionId = await http.open("agent", { workerId: plan.worker });
    const flow = http.client.flow("agent");

    /** Every item the session's requests stored, by request and item id, as stored. */
    const storedItems = async (): Promise<Map<string, string>> => {
      const out = new Map<string, string>();
      for (const request of (await stores.request.list({ sessionId })) as Array<{ id: string }>) {
        const record = await stores.request.get(request.id);
        for (const item of (record?.items ?? []) as Array<{ id: string }>) out.set(`${request.id}/${item.id}`, JSON.stringify(item));
      }
      return out;
    };
    const summaryState = async () => {
      const stored = await stores.resourceState.get("session", sessionId, "historySummary");
      const state = stored?.state;
      return state === undefined ? null : { folds: state.folds, foldsBy: state.foldsBy ?? null, throughRequestId: state.throughRequestId, summaryChars: typeof state.summary === "string" ? state.summary.length : null };
    };
    const requestOf = async (id: string) =>
      ((await http.client.sessions.requests(sessionId, { includeResultOutput: true, limit: 200 })) as any[]).find((r) => r.id === id);

    let before = await storedItems();
    let overflowed = false;
    for (const [index, entry] of plan.steps.entries()) {
      step = index + 1;
      if (entry.kind === "turn" && entry.untilOverflow === true && overflowed) continue;
      const callsBefore = calls.length;
      const record: any = { step, kind: entry.kind };
      try {
        const sent = await flow.send(entry.kind === "turn" ? "respond" : "compact", entry.kind === "turn" ? { message: entry.message } : { instructions: entry.instructions }, { sessionId });
        record.requestId = sent.id;
        record.status = (await sent.wait({ pollMs: 100, timeoutMs: TURN_TIMEOUT_MS })).status;
        const request = await requestOf(sent.id);
        record.error = request?.result?.error ?? null;
        record.answer = request?.result?.output === undefined ? null : textOf(request.result.output);
        record.startedAt = request?.startedAtMs ?? null;
        const stored = await stores.request.get(sent.id);
        record.toolItems = ((stored?.items ?? []) as Array<{ type: string }>).filter((item) => /tool/i.test(item.type)).length;
      } catch (error: any) {
        record.refused = { status: error?.status ?? null, body: error?.body ?? String(error?.message ?? error) };
      }
      record.summary = await summaryState();
      const after = await storedItems();
      // Items stored before this step that now read differently, or are gone.
      record.itemsChanged = [...before].filter(([key, value]) => after.get(key) !== value).map(([key]) => ({ key, gone: !after.has(key) }));
      record.itemsStored = after.size;
      before = after;
      steps.push(record);
      if (entry.kind === "turn" && (record.status !== "completed" || calls.slice(callsBefore).some((c) => c.error !== undefined))) overflowed = true;
    }
    const resources = Object.keys((await stores.resourceState.getAll("session", sessionId)) ?? {});
    const out = join(scratch, "record.json");
    writeFileSync(out, JSON.stringify({ sessionId, steps, calls, resources }));
    await report({ record: out });
  } finally {
    await host.dispose();
  }
}

main()
  .catch(async (error) => {
    await report({ setup: String(error?.stack ?? error) });
  })
  .finally(() => process.exit(0));
