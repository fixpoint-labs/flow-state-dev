/**
 * POC, not production. See README.md beside it.
 * The scripted model calls one tool the first time a chosen prompt appears, and says "ok" otherwise.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openTeammates } from "../host.mts";

const LEAD = "teammates.chief-of-staff";
const RESEARCHER = "teammates.researcher";
const WORK = "PASSED-WORK";
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});
const settle = async (done: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 300 && !(await done()); i += 1) await new Promise((r) => setTimeout(r, 25));
};

type Call = { when: string; tool: string; args: Record<string, unknown> };
type Seen = { prompt: string; tools: string[] };

async function open(calls: Call[]) {
  const seen: Seen[] = [];
  const data = mkdtempSync(join(tmpdir(), "talk-only-poc-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  let ids = 0;
  const left = [...calls];
  const answer = (block: string | undefined, o: any) => {
    if (block !== "agent-answer") return { text: "ok", finishReason: "stop" as const };
    const lines = (o.messages ?? []).filter((m: any) => m.role !== "system");
    const last = JSON.stringify(lines.at(-1) ?? "");
    seen.push({ prompt: JSON.stringify(lines), tools: (Array.isArray(o.tools) ? o.tools.map((t: any) => t.name) : Object.keys(o.tools ?? {})) as string[] });
    const at = left.findIndex((call) => last.includes(call.when));
    if (at < 0) return { text: "ok", finishReason: "stop" as const };
    const [call] = left.splice(at, 1);
    return { toolCalls: [{ toolCallId: `call_${++ids}`, toolName: call!.tool, args: call!.args }], finishReason: "tool-calls" as const };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: never) => answer(block, o),
    async *streamStep(o: never) {
      const result: any = answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of result.toolCalls ?? []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    }
  });
  const state = await openTeammates({
    store: join(data, "teammates.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    modelResolver: Object.assign(generate, { resolveId: (id: string) => id }) as never
  });
  cleanups.push(async () => (state as any).dispose?.());
  const loopback = createInProcessFetch(state as never) as unknown as typeof fetch;
  const runtime = await (state as any).getRuntime();
  const fsd = createClient({ userId: "alice", baseUrl: "", fetcher: (i, init) => loopback(i, init) });
  const workforce = createWorkforceClient(fsd);
  const act = async (session: { id: string; flowKind: string }, action: string, input: unknown) =>
    loopback(`/api/flows/${session.flowKind}/actions/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input })
    });
  /** Titles of the tasks on `session`'s own board, off the store. */
  const tasksIn = async (id: string): Promise<string[]> => {
    const found: string[] = [];
    for (const key of [id, `${id}:~org:teammates-lab`]) {
      const rows = await runtime.stores.resourceState.getByPrefix("session", key, "").catch(() => ({}));
      for (const row of Object.values(rows) as any[]) if (typeof row.state?.title === "string" && row.state?.goal) found.push(row.state.title);
    }
    return found;
  };
  return { fsd, workforce, act, seen, tasksIn };
}


const OFF = ["createTask", "updateTask", "askSession", "hire", "fire", "saveRoutine"];
const call = (when: string): Call => ({ when, tool: "createTask", args: { title: "from the model", goal: "Find it.", assignee: RESEARCHER } });

it("a session opened with tools turned off never offers them, refuses a call to one, and keeps the rest", async () => {
  const host = await open([call("SIDE-LINE"), call("MAIN-LINE")]);
  const main = await host.workforce.ensureWorkerSession({ worker: LEAD });
  // The public client, as a plugin's screen has it: no Workforce import, no Workforce change.
  const side = await host.fsd.flow(main.flowKind).createSession({ state: { workerId: LEAD }, tags: OFF.map((name) => `off:${name}`) });
  await host.act(side as never, "respond", { message: "SIDE-LINE" });
  await settle(() => host.seen.length >= 2);
  await new Promise((r) => setTimeout(r, 500));
  const sideTurns = [...host.seen];
  await host.act(main as never, "respond", { message: "MAIN-LINE" });
  await settle(async () => (await host.tasksIn(main.id)).length > 0);
  const mainTurn = host.seen.slice(sideTurns.length)[0]!;
  console.log("SIDE", sideTurns.map((t) => t.tools.length), sideTurns[0]!.tools.sort().join(" "));
  console.log("AFTER THE CALL", sideTurns[1]?.prompt.slice(-400));
  console.log("MAIN ONLY", mainTurn.tools.filter((t) => !sideTurns[0]!.tools.includes(t)).sort().join(" "));
  for (const turn of sideTurns) for (const name of OFF) expect(turn.tools).not.toContain(name);
  expect(mainTurn.tools).toContain("createTask");
  expect(await host.tasksIn(side.id)).toEqual([]);
  expect(await host.tasksIn(main.id)).toEqual(["from the model"]);
});

it("a session with createTask off asks its worker's main session, with tell, and the task is filed there", async () => {
  const host = await open([
    { when: "SIDE-LINE", tool: "tell", args: { to: { session: `main:${LEAD}` }, text: `${WORK}: the user asked for this task. Create it.` } },
    { when: WORK, tool: "createTask", args: { title: "from the thread", goal: "Find it.", assignee: RESEARCHER } }
  ]);
  const main = await host.workforce.ensureWorkerSession({ worker: LEAD });
  const side = await host.fsd.flow(main.flowKind).createSession({ state: { workerId: LEAD }, tags: ["off:createTask"] });
  await host.act(side as never, "respond", { message: "SIDE-LINE" });
  await settle(async () => (await host.tasksIn(main.id)).length > 0);
  const thread = host.seen.find((turn) => turn.prompt.includes("SIDE-LINE"))!;
  expect(thread.tools).toContain("tell");
  expect(thread.tools).not.toContain("createTask");
  expect(await host.tasksIn(main.id)).toEqual(["from the thread"]);
  expect(await host.tasksIn(side.id)).toEqual([]);
});
