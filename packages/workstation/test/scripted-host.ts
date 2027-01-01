/**
 * The lab's own host (`openWorkstation`), in process with its model scripted, and a client on it as
 * the lab's page has: what a test reads a teammate's prompt and its tool results through.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openWorkstation } from "../host.mts";
import type { CodingState } from "../server/coding-state.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
};

/** A scratch folder, and in it `work`: a repository with one commit when `repository`, else a plain folder. */
export function scratch(repository: boolean) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "workstation-coding-off-")));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, "work");
  mkdirSync(work);
  writeFileSync(join(work, "README.md"), "committed words\n");
  if (repository) {
    const git = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    execFileSync("git", ["init", "-q", "-b", "main", work]);
    execFileSync("git", ["-C", work, "add", "-A"], { env: git });
    execFileSync("git", ["-C", work, "commit", "-q", "-m", "init"], { env: git });
  }
  return { root, work };
}

type Message = { role?: string; content?: unknown };

/**
 * The lab's host in `s.work` under `coding`, its model scripted: a worker named in `calls` calls that
 * tool on its first step and answers once it reads the result. Each turn's system text and tool results are kept.
 */
export async function openHost(s: { root: string; work: string }, coding: CodingState, calls: Record<string, { toolName: string; args: Record<string, unknown> }> = {}, extra: Partial<Parameters<typeof openWorkstation>[0]> = {}) {
  const systems: string[] = [];
  const results: string[] = [];
  let turn = "?";
  let ids = 0;
  const answer = (block: string | undefined, o: { messages?: Message[] }) => {
    if (block !== "agent-answer") return { text: "ok", finishReason: "stop" as const };
    const messages = o.messages ?? [];
    systems.push(messages.filter((m) => m.role === "system").map((m) => JSON.stringify(m.content)).join("\n"));
    // This turn's results only: an earlier turn's are in the history too.
    const tool = messages.slice(messages.map((m) => m.role).lastIndexOf("user") + 1).filter((m) => m.role === "tool");
    results.push(...tool.map((m) => JSON.stringify(m.content)));
    const call = calls[turn];
    if (call === undefined || tool.length > 0) return { text: "ok", finishReason: "stop" as const };
    return { toolCalls: [{ toolCallId: `call_${++ids}`, ...call }], finishReason: "tool-calls" as const };
  };
  const generate = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async (o: never) => answer(block, o),
    async *streamStep(o: never) {
      const result = answer(block, o);
      if ("text" in result) yield { type: "text_delta", textDelta: result.text };
      for (const call of ("toolCalls" in result ? result.toolCalls : undefined) ?? []) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
      }
      yield { type: "finish", finishReason: result.finishReason, fullResult: result };
    },
  });
  const flowState = await openWorkstation({
    store: join(s.root, "workstation.sqlite"),
    model: "test/scripted",
    userId: "alice",
    workdir: s.work,
    coding,
    runsRoot: join(s.root, "runs"),
    modelResolver: Object.assign(generate, { resolveId: (id: string) => id }) as never,
    ...extra,
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  const client = createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) });
  const workforce = createWorkforceClient(client);
  /** Say `message` to `worker` and wait until its turn has answered. */
  const say = async (worker: string, message: string) => {
    turn = worker;
    const before = systems.length;
    const session = await workforce.ensureWorkerSession({ worker });
    await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input: { message } }),
    });
    await until(() => systems.length > before && (calls[worker] === undefined || results.length > 0));
  };
  return { flowState, client, workforce, say, systems, results };
}
