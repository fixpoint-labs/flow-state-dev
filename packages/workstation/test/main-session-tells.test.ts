/**
 * Telling a teammate something the user should be part of: every
 * teammate's prompt says to tell `{ session: "main:<id>" }`, and Workstation's session
 * resolver reads that as the teammate's main session, its one conversation
 * with the user (the one the page opens), where the user reads it. A tell to a
 * bare id still goes on the pair's message board, out of the user's list.
 *
 * Why it matters: the user asked Lead to have a teammate plan something with
 * them, Lead told it by id, the exchange ran on their board, and the
 * teammate's conversation with the user stayed empty.
 *
 * The lab's host in process, its model scripted.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { openWorkstation } from "../host.mts";

const LEAD = "teammates.chief-of-staff";
const RESEARCHER = "teammates.researcher";
const ORG = "teammates-lab";
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

const until = async (done: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 300 && !(await done()); i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
};

type Message = { role?: string; content?: unknown };

/** Lead's turn, told by its instructions. */
const isLead = (messages: Message[]) => messages.some((m) => m.role === "system" && JSON.stringify(m.content).includes("You run the team's work with the user"));

/**
 * The lab's host in process. Lead's first step calls `tell` with what `tellArgs` makes of its prompt
 * (every message it was handed, as text); every other step answers "ok". Lead's prompts are kept.
 */
async function openHost(tellArgs: (prompt: string) => Record<string, unknown>) {
  const leadPrompts: string[] = [];
  const prompts: string[] = [];
  const data = mkdtempSync(join(tmpdir(), "workstation-main-"));
  cleanups.push(() => rmSync(data, { recursive: true, force: true }));
  const repo = join(data, "repo");
  execFileSync("git", ["init", "-q", repo]);
  vi.stubEnv("OPENAI_API_KEY", "test-only");
  let ids = 0;
  let told = false;
  const answer = (block: string | undefined, o: { messages?: Message[] }) => {
    const messages = o.messages ?? [];
    const prompt = JSON.stringify(messages).replaceAll("\\n", "\n").replaceAll('\\"', '"');
    if (block === "agent-answer") prompts.push(prompt);
    if (block !== "agent-answer" || !isLead(messages)) return { text: "ok", finishReason: "stop" as const };
    leadPrompts.push(prompt);
    if (told || messages.some((m) => m.role === "tool")) return { text: "ok", finishReason: "stop" as const };
    told = true;
    return { toolCalls: [{ toolCallId: `call_${++ids}`, toolName: "tell", args: tellArgs(prompt) }], finishReason: "tool-calls" as const };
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
    }
  });
  const flowState = await openWorkstation({
    store: join(data, "workstation.sqlite"),
    model: "openai/gpt-6-luna",
    userId: "alice",
    workdir: repo,
    runsRoot: join(data, "runs"),
    scriptedHarnessStepMs: 50,
    modelResolver: Object.assign(generate, { resolveId: (id: string) => id }) as never
  });
  cleanups.push(async () => (flowState as unknown as { dispose?: () => Promise<void> }).dispose?.());
  const loopback = createInProcessFetch(flowState as never) as unknown as typeof fetch;
  type Runtime = {
    stores: {
      resourceState: { getByPrefix(scope: string, key: string, prefix: string): Promise<Record<string, { state: unknown }>> };
      request: { list(query: { sessionId: string; withItems: true }): Promise<Array<{ items?: Array<Record<string, any>> }>> };
    };
  };
  const runtime = await (flowState as unknown as { getRuntime(): Promise<Runtime> }).getRuntime();
  const workforce = createWorkforceClient(createClient({ userId: "alice", baseUrl: "", fetcher: (input, init) => loopback(input, init) }));
  /** The message rows in alice's log. */
  const messages = async () =>
    Object.values(await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/messages/")).map(
      (entry) => entry.state as { from: string; to: string; text: string; toSession: string; messageBoardId?: string; status: string }
    );
  /** The message boards in alice's scope. */
  const boards = async () => Object.keys(await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/message-boards/"));
  /** The texts of the received messages session `id` holds, as stored for the page to read. */
  const receivedIn = async (id: string) => {
    const items = (await runtime.stores.request.list({ sessionId: id, withItems: true })).flatMap((request) => request.items ?? []);
    return items.filter((item) => item.type === "data" && item.dataType === "workforce:received").map((item) => item.data?.text ?? item.value?.text);
  };
  /** Say `message` to `worker` in its conversation with the user, as the page does. */
  const say = async (worker: string, message: string) => {
    const session = await workforce.ensureWorkerSession({ worker });
    await loopback(`/api/flows/${session.flowKind}/actions/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", sessionId: session.id, input: { message } })
    });
  };
  /** Say `message` to Lead and wait until the tell it makes has a row. */
  const sayToLead = async (message: string) => {
    await say(LEAD, message);
    await until(async () => (await messages()).some((m) => m.status === "delivered") || leadPrompts.length > 1);
  };
  /** Hire `id` through the roster flow's `hire` action, as the page's form does, and wait for it to land. */
  const hire = async (id: string) => {
    await loopback(`/api/flows/workforce-roster/actions/hire`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: oneOffSessionId(), userId: "alice", input: { id, description: "Hired from the page." } })
    });
    await until(async () => (await workforce.roster()).some((entry) => entry.id === id));
  };
  return { workforce, say, sayToLead, hire, messages, boards, receivedIn, leadPrompts, prompts };
}

describe("a tell the user should be part of, in Workstation", () => {
  it("says in Lead's prompt to send it to the teammate's main session by name", async () => {
    const host = await openHost(() => ({ to: RESEARCHER, text: "FYI." }));
    await host.sayToLead("Hi.");
    expect(host.leadPrompts[0]).toContain('{ session: "main:<id>" }');
  });

  it("says it to a teammate the user hired too, whose prompt the team's instructions don't reach", async () => {
    const host = await openHost(() => ({ to: RESEARCHER, text: "FYI." }));
    await host.hire("analyst");
    const before = host.prompts.length;
    await host.say("analyst", "Hi.");
    await until(() => host.prompts.length > before);
    expect(host.prompts.at(-1)).toContain("analyst");
    expect(host.prompts.at(-1)).toContain('{ session: "main:<id>" }');
  });

  it("lands a tell to `main:<id>` in the conversation the page shows for that teammate, on no board", async () => {
    const host = await openHost(() => ({ to: { session: `main:${RESEARCHER}` }, text: "Plan the new plugin with the user." }));
    // The conversation the page opens for researcher.
    const researcher = await host.workforce.ensureWorkerSession({ worker: RESEARCHER });
    await host.sayToLead("Have researcher plan the new plugin with me.");
    const [message] = await host.messages();
    expect(message, JSON.stringify(host.leadPrompts.at(-1)?.slice(-400))).toMatchObject({ from: LEAD, to: RESEARCHER, toSession: researcher.id, status: "delivered" });
    expect(message!.messageBoardId).toBeUndefined();
    expect(await host.boards()).toEqual([]);
    expect(await host.receivedIn(researcher.id)).toEqual(["Plan the new plugin with the user."]);
  });

  it("refuses `main:<id>` for a worker that isn't on the roster, and sends nothing", async () => {
    const host = await openHost(() => ({ to: { session: "main:nobody" }, text: "Plan it with the user." }));
    await host.sayToLead("Have nobody plan it with me.");
    await until(() => host.leadPrompts.length > 1);
    expect(await host.messages()).toEqual([]);
    expect(host.leadPrompts.at(-1)).toContain("no_session");
  });

  it("still puts a tell to a bare id on the pair's board, not in the teammate's conversation", async () => {
    const host = await openHost(() => ({ to: RESEARCHER, text: "FYI: the build is green." }));
    const researcher = await host.workforce.ensureWorkerSession({ worker: RESEARCHER });
    await host.sayToLead("Let researcher know the build is green.");
    const [message] = await host.messages();
    expect(message).toMatchObject({ from: LEAD, to: RESEARCHER, messageBoardId: expect.stringMatching(/^pair:/) });
    expect(message!.toSession).not.toBe(researcher.id);
    expect(await host.receivedIn(researcher.id)).toEqual([]);
  });
});
