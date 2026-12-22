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
  const workforce = createWorkforceClient(createClient({ userId: "alice", baseUrl: "", fetcher: (i, init) => loopback(i, init) }));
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
  return { workforce, act, seen, tasksIn };
}

it("a tell from a second session reaches the same teammate's main conversation, and the turn it wakes files the task there", async () => {
  const host = await open([
    { when: "SIDE-LINE", tool: "tell", args: { to: { session: `main:${LEAD}` }, text: `${WORK}: file it` } },
    { when: WORK, tool: "createTask", args: { title: "passed back", goal: "Find the launch date.", assignee: RESEARCHER } }
  ]);
  const main = await host.workforce.ensureWorkerSession({ worker: LEAD });
  const side = await host.workforce.startSession(LEAD);
  expect(side.id).not.toBe(main.id);
  await host.act(side as never, "respond", { message: "SIDE-LINE" });
  await settle(async () => (await host.tasksIn(main.id)).length > 0);
  const woken = host.seen.find((turn) => turn.prompt.includes(WORK) && !turn.prompt.includes("SIDE-LINE"));
  console.log("SIDE TOOLS", host.seen[0]!.tools.sort().join(" "));
  console.log("MAIN TOOLS ON THE WOKEN TURN", woken?.tools.sort().join(" "));
  console.log("TASKS main", await host.tasksIn(main.id), "side", await host.tasksIn(side.id));
  expect(woken?.tools).toContain("createTask");
  expect(await host.tasksIn(main.id)).toEqual(["passed back"]);
  expect(await host.tasksIn(side.id)).toEqual([]);
});

it("a browser files a task on the second session through the public action, with no model turn", async () => {
  const host = await open([]);
  const side = await host.workforce.startSession(LEAD);
  const answer = await host.act(side as never, "createTask_tasks", { title: "from the browser", goal: "Find it.", assignee: RESEARCHER });
  await settle(async () => (await host.tasksIn(side.id)).length > 0);
  console.log("ACTION", answer.status, "TASKS side", await host.tasksIn(side.id));
  expect(await host.tasksIn(side.id)).toEqual(["from the browser"]);
});
