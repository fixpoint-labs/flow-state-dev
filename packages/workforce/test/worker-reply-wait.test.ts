// FIX-2239, FIX-2318; FIX-3300.
/**
 * `askSession`: a worker puts a quick question to another worker and waits
 * for the answer in the same turn. The question goes on the pair's message
 * board; the recipient answers in its own session there, in a turn offered no
 * tool that files, delegates or puts a question to anyone, and its final text
 * is the answer. The asking turn parks on the wait gate, never on a stop for
 * the user, so the Inbox never lists it, and it always has a time limit.
 *
 * Why it matters: a teammate's quick fact used to come back by a message that
 * landed in both long sessions, or by a task. Neither long session may gain
 * the exchange; a wait must never outlast its limit; an answering turn that
 * could wait in turn would build chains and cycles of parked requests.
 *
 * The caller is the agent worker (Otto), driven step by step so its tool call
 * can park and resume; the recipient is the coordinator `lead`. Everything is
 * read from the store and each session's items, not from the tool's return alone.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { GeneratorModel, GeneratorModelCallOptions } from "@flow-state-dev/core/types";
import { mockGenerator, testBlock } from "@flow-state-dev/testing";
import { defineSessionQuestionTool } from "../src/messages/session-question";
import { boardWorkers, bootBoardHost, ORG, type BoardHost, type BoardHostOptions } from "./conversation-board-harness";
import { SENT_MESSAGE_DATA_TYPE } from "../src/messages/keys";
import { FILING_FLOW_STATE_KEY, FILING_SESSION_STATE_KEY, FILING_WORKER_STATE_KEY } from "../src/workers/keys";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { pairBoardId } from "../src/messages/message-board";
import { deriveWorkerSessionId } from "../src/workers/derive-session-id";
import { createWorkerInstallation } from "../src/workers/installation";
import { sendAndWaitForReply } from "../src/messages/wait-for-reply";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { workerConfigSchema } from "../src";
import { MESSAGE_RECEIVED_ENTRY } from "../src/messages/keys";
import { workerMessagesResources } from "../src/messages/message-log";
import { messageReceivedEntry, messageReceivedSchema } from "../src/messages/message-received-entry";
import type { WorkerInstallation } from "../src/workers/installation";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What each tool call returned since the last user line, in the messages a model call is handed. */
function resultsSinceUser(messages: unknown): string[] {
  const list = (messages ?? []) as Array<Record<string, unknown>>;
  let start = 0;
  list.forEach((m, i) => {
    if (m.role === "user") start = i;
  });
  const out: string[] = [];
  for (const m of list.slice(start)) {
    if (m.role !== "tool" || !Array.isArray(m.content)) continue;
    for (const part of m.content as Array<Record<string, unknown>>) {
      if (part.type === "tool-result") out.push(JSON.stringify(part.output));
    }
  }
  return out;
}

/** The last user line a model call is handed, as text. */
function lastUserLine(messages: unknown): string {
  const list = (messages ?? []) as Array<Record<string, unknown>>;
  const user = [...list].reverse().find((m) => m.role === "user");
  return JSON.stringify(user?.content ?? "");
}

type Step = Awaited<ReturnType<GeneratorModel["generateStep"]>>;

/**
 * Otto's model, step by step: on a user line holding a key of `plans`, its
 * first step makes that plan's `askSession` calls; once they answered, it says
 * what they returned. Every call's tool names are kept in `tools`.
 */
function ottoModel(plans: Record<string, () => Array<Record<string, unknown>>>) {
  const tools: string[][] = [];
  const model: GeneratorModel = {
    modelId: "otto-steps",
    async generate() {
      throw new Error("Otto is driven step by step");
    },
    async generateStep(options: GeneratorModelCallOptions): Promise<Step> {
      const offered = (options as { tools?: unknown }).tools;
      tools.push(Array.isArray(offered) ? offered.map((tool: { name?: string }) => String(tool.name)) : Object.keys((offered ?? {}) as object));
      const results = resultsSinceUser(options.messages);
      const plan = Object.entries(plans).find(([key]) => lastUserLine(options.messages).includes(key))?.[1];
      if (results.length === 0 && plan !== undefined) {
        return {
          toolCalls: plan().map((args, i) => ({ toolCallId: `c${tools.length}-${i}`, toolName: "askSession", args })),
          finishReason: "tool-calls"
        } as Step;
      }
      return { text: `Otto says: ${results.join(" | ")}`, finishReason: "stop" } as Step;
    }
  };
  return { model, tools };
}

/** The lead's turn on the board: a question its sender waits on is answered with the codename; anything else is quiet. */
function leadAnswers(reply = "The codename is Bluebird.") {
  return mockGenerator({
    script: [
      { when: (input) => JSON.stringify(input).includes("is waiting for your answer"), then: { text: reply } },
      { when: () => true, then: { text: "" } }
    ]
  });
}

/** A worker flow whose turn answers the codename, and whose picker keeps every tell in its conversation, noting each pick in `asked`. */
function pickyFlow(installation: WorkerInstallation, asked: unknown[]) {
  const answer = handler({ name: "picky-answer", inputSchema: messageReceivedSchema, outputSchema: z.string(), execute: async () => "The codename is Bluebird." });
  const respond = handler({ name: "picky-respond", inputSchema: z.object({ message: z.string() }), outputSchema: z.unknown(), execute: async () => "ok" });
  const messageSession = (_ctx: unknown, message: unknown) => {
    asked.push(message);
    return {};
  };
  return defineFlow({
    kind: "picky",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...workerMessagesResources },
    internal: { actions: { [MESSAGE_RECEIVED_ENTRY]: messageReceivedEntry({ turn: answer, installation, flowKind: "picky", messageSession }) } },
    actions: { respond: { block: respond, userMessage: (i: { message: string }) => i.message } }
  } as never);
}

let open: BoardHost | undefined;
afterEach(async () => {
  await open?.dispose();
  open = undefined;
});

async function boot(otto: GeneratorModel, options: BoardHostOptions = {}) {
  const h = bootBoardHost({ durable: true, agentModel: otto, judgment: leadAnswers(), standard: boardWorkers(), ...options });
  open = h;
  await h.state.getRouter();
  const created = await h.create("alice", "agent", { state: { workerId: "otto" } });
  return { h, otto: created.body.session!.id as string };
}

async function logEntries(h: BoardHost) {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", ""));
  return Object.values(entries)
    .map((value) => value.state as Record<string, any>)
    .sort((a, b) => a.at - b.at);
}

async function itemsIn(h: BoardHost, sessionId: string): Promise<any[]> {
  return (await h.requestsOf(sessionId)).flatMap((request) => (request as unknown as { items?: any[] }).items ?? []);
}

async function toolOutputs(h: BoardHost, sessionId: string): Promise<Array<Record<string, any>>> {
  return (await itemsIn(h, sessionId))
    // A parked call writes a tool output with nothing in it; its replay writes the answer.
    .filter((item) => item.type === "tool_output" && typeof item.output === "object" && item.output !== null)
    .map((item) => item.output as Record<string, any>);
}

/** Poll `check` until it holds, for at most `ms`. Whether it held. */
async function until(check: () => Promise<boolean> | boolean, ms = 15_000): Promise<boolean> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; ) {
    if (await check()) return true;
    await sleep(50);
  }
  return check();
}

/** Otto's `respond` requests, oldest first. */
async function ottoTurns(h: BoardHost, otto: string) {
  return (await h.requestsOf(otto)).filter((request) => (request as { actionName?: string }).actionName === "respond") as Array<Record<string, any>>;
}

/** The stops the user would see in the Inbox: every pending user suspension on the host. */
async function personStops(h: BoardHost): Promise<unknown[]> {
  const runtime = await h.state.getRuntime();
  return (await (runtime.runtimeConfig.requestHost as any).parkedStop.provider.listSuspended({ status: "pending" })) as unknown[];
}

const leadLong = () => deriveWorkerSessionId({ userId: "alice", orgId: ORG, flow: "coordinator", criteria: { worker: "lead" } });

describe("askSession", { timeout: 40_000 }, () => {
  it("gets the recipient's answer from the pair's message board as its result, in the same request, and neither long session gains the exchange", async () => {
    const { model } = ottoModel({ "Ask the lead": () => [{ to: "lead", prompt: "What is the codename?" }] });
    const { h, otto } = await boot(model);
    await h.post("alice", otto, "respond", { message: "Ask the lead for the codename" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    await h.settled();

    const [output] = await toolOutputs(h, otto);
    expect(output).toEqual({ status: "answered", sent: expect.stringMatching(/^msg_/), answer: "The codename is Bluebird." });
    // One request: the answer to Alice holds it.
    const turns = await ottoTurns(h, otto);
    expect(turns).toHaveLength(1);
    expect(JSON.stringify(turns[0]!.result?.output)).toContain("Bluebird");

    // The board holds the question and the answer, each under its sender; the answer claims the question.
    const board = pairBoardId("otto", "lead");
    const entries = await logEntries(h);
    expect(entries.map((entry) => [entry.from, entry.to, entry.text, entry.messageBoardId])).toEqual([
      ["otto", "lead", "What is the codename?", board],
      ["lead", "otto", "The codename is Bluebird.", board]
    ]);
    expect(entries[0]).toMatchObject({ id: output!.sent, status: "delivered", answeredBy: entries[1]!.id, deadlineAt: expect.any(Number) });
    expect(entries[0]!.waitEndedAt).toBeUndefined();
    expect(entries[1]).toMatchObject({ inReplyTo: output!.sent, status: "delivered" });

    // The question landed in lead's own session on the board; its turn there was told the sender waits.
    const leadOn = await h.client("alice").findWorkerSession({ worker: "lead", messageBoardId: board });
    expect(entries[0]!.toSession).toBe(leadOn!.id);
    // Neither long session gained a delivered message or a turn a message started.
    expect((await itemsIn(h, otto)).filter((item) => item.dataType === "workforce:received")).toEqual([]);
    expect((await h.requestsOf(otto)).map((request) => request.actionName)).toEqual(["respond"]);
    expect(await h.requestsOf(await leadLong())).toEqual([]);
    // The Inbox gained nothing: the wait is the gate's, never a stop for the user.
    expect(await personStops(h)).toEqual([]);

    // The call's sent line, written waiting under its call's key, now says the answer.
    const lines = (await itemsIn(h, otto)).filter((item) => item.type === "data" && item.dataType === SENT_MESSAGE_DATA_TYPE);
    expect(new Set(lines.map((line) => line.key)).size).toBe(1);
    expect(lines.at(-1)?.value).toEqual({ to: "lead", text: "What is the codename?", messageId: output!.sent, wait: { status: "answered", reply: "The codename is Bluebird." } });
  });

  // `tell` to the worker that filed this session's work lands in the filing conversation; a question
  // must still go on the pair's board, where the answering turn claims it, or the sender never gets it.
  it("puts a question to the worker that filed this session's work on the pair's board, not in the filing conversation", async () => {
    const { model } = ottoModel({ "Ask the lead": () => [{ to: "lead", prompt: "What is the codename?", deadline: 5_000 }] });
    const h = bootBoardHost({ durable: true, agentModel: model, judgment: leadAnswers(), standard: boardWorkers() });
    open = h;
    await h.state.getRouter();
    const filing = await leadLong();
    const created = await h.create("alice", "agent", { state: { workerId: "otto" } });
    const otto = created.body.session!.id as string;
    // Written straight to the store, as a hand-over from lead's conversation leaves it.
    const runtime = await h.state.getRuntime();
    const record = (await runtime.stores.session.get(otto))!;
    const filedBy = { [FILING_WORKER_STATE_KEY]: "lead", [FILING_SESSION_STATE_KEY]: filing, [FILING_FLOW_STATE_KEY]: "coordinator" };
    await runtime.stores.session.set(otto, { ...record, state: { ...(record.state as object), ...filedBy } } as never, "any" as never);
    await h.post("alice", otto, "respond", { message: "Ask the lead for the codename" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    await h.settled();
    const [output] = await toolOutputs(h, otto);
    expect(output).toEqual({ status: "answered", sent: expect.stringMatching(/^msg_/), answer: "The codename is Bluebird." });
    const question = (await logEntries(h)).find((entry) => entry.id === output!.sent)!;
    expect(question.messageBoardId).toBe(pairBoardId("otto", "lead"));
    expect(question.toSession).not.toBe(filing);
  });

  // FIX-3318 D4: a recipient's flow may pick where a tell lands, but a question its sender waits on
  // is answered by the turn on the board, so it never goes where the flow would pick.
  it("goes on the pair's board even to a worker whose flow picks its conversation for a tell", async () => {
    const asked: unknown[] = [];
    const { model } = ottoModel({ "Ask picky": () => [{ to: "picky", prompt: "What is the codename?", deadline: 5_000 }] });
    const { h, otto } = await boot(model, {
      standard: [...boardWorkers(), { id: "picky", declared: { flow: "picky" }, body: "", skills: [] }],
      flows: (installation) => ({ picky: { flow: pickyFlow(installation, asked), roles: [] } })
    });
    await h.post("alice", otto, "respond", { message: "Ask picky for the codename" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    await h.settled();
    const [output] = await toolOutputs(h, otto);
    expect(output).toEqual({ status: "answered", sent: expect.stringMatching(/^msg_/), answer: "The codename is Bluebird." });
    const board = pairBoardId("otto", "picky");
    const pickyOn = await h.client("alice").findWorkerSession({ worker: "picky", messageBoardId: board });
    expect((await logEntries(h)).find((entry) => entry.id === output!.sent)).toMatchObject({ messageBoardId: board, toSession: pickyOn!.id });
    expect(asked).toEqual([]);
  });

  // A call that throws gives the turn's wait back, so the next call in the turn isn't refused for a
  // wait that no longer stands.
  it("gives the turn's wait back when the question throws, so the turn can ask again", async () => {
    let calls = 0;
    const model: GeneratorModel = {
      modelId: "otto-retries",
      async generate() {
        throw new Error("Otto is driven step by step");
      },
      async generateStep(options: GeneratorModelCallOptions): Promise<Step> {
        const results = resultsSinceUser(options.messages);
        if (results.length < 2 && !results.some((r) => r.includes("answered"))) {
          calls += 1;
          return {
            toolCalls: [{ toolCallId: `c${calls}`, toolName: "askSession", args: { to: "lead", prompt: "What is the codename?" } }],
            finishReason: "tool-calls"
          } as Step;
        }
        return { text: `Otto says: ${results.join(" | ")}`, finishReason: "stop" } as Step;
      }
    };
    const { h, otto } = await boot(model);
    // The first write of a message entry fails once.
    const store = (await h.state.getRuntime()).stores.resourceState;
    const set = store.set.bind(store);
    let failed = false;
    store.set = (async (...args: Parameters<typeof set>) => {
      if (!failed && args[2].startsWith(WORKER_MESSAGES_PATTERN.replace("*", ""))) {
        failed = true;
        throw new Error("store unavailable");
      }
      return set(...args);
    }) as typeof store.set;
    await h.post("alice", otto, "respond", { message: "Ask the lead for the codename" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    await h.settled();
    expect(failed).toBe(true);
    const outputs = await toolOutputs(h, otto);
    expect(outputs.filter((o) => /one_wait_per_turn/.test(String(o.error)))).toEqual([]);
    expect(outputs.at(-1)).toEqual({ status: "answered", sent: expect.stringMatching(/^msg_/), answer: "The codename is Bluebird." });
  });

  it("is offered on a long session's turn and not on the answering turn, which also files and tells nothing", async () => {
    const seen: Array<{ block: string | undefined; names: string[] }> = [];
    const { model, tools } = ottoModel({ "Ask the lead": () => [{ to: "lead", prompt: "What is the codename?" }] });
    const { h, otto } = await boot(model, { observeTools: (block, names) => seen.push({ block, names }) });
    await h.post("alice", otto, "respond", { message: "Ask the lead for the codename" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    await h.settled();
    expect(tools[0]).toContain("askSession");
    // lead's one model turn ran on the board, answering: no askSession, no task tool, no askUser, and no
    // tell, since its final text is the answer and a tell besides it would start another exchange.
    const answering = seen.filter((call) => call.block === "coordinator-judgment");
    expect(answering.length).toBeGreaterThan(0);
    for (const call of answering) {
      expect(call.names).not.toContain("askSession");
      expect(call.names).not.toContain("askUser");
      expect(call.names.filter((name) => /Task\b|^createTask|Delegate/.test(name))).toEqual([]);
      expect(call.names).not.toContain("tell");
    }
  });

  it("answers no_answer at its deadline, stops nothing, and a later answer stays on the board instead of landing in the asking session", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding = true;
    const { model } = ottoModel({ "Ask the lead": () => [{ to: "lead", prompt: "What is the codename?", deadline: 1_000 }] });
    const { h, otto } = await boot(model, {
      // lead's answering turn holds until the test lets it go.
      afterModelCall: async (block) => {
        if (block === "coordinator-judgment" && holding) {
          holding = false;
          await held;
        }
      }
    });
    const asked = Date.now();
    await h.post("alice", otto, "respond", { message: "Ask the lead for the codename" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    expect(Date.now() - asked).toBeGreaterThanOrEqual(1_000);
    const [output] = await toolOutputs(h, otto);
    expect(output).toEqual({ status: "no_answer", sent: expect.stringMatching(/^msg_/) });

    release();
    expect(await until(async () => (await logEntries(h)).some((entry) => entry.inReplyTo === output!.sent))).toBe(true);
    await h.settled();
    const entries = await logEntries(h);
    const question = entries.find((entry) => entry.id === output!.sent)!;
    const answer = entries.find((entry) => entry.inReplyTo === output!.sent)!;
    expect(question.waitEndedAt).toEqual(expect.any(Number));
    expect(answer).toMatchObject({ from: "lead", text: "The codename is Bluebird.", messageBoardId: pairBoardId("otto", "lead") });
    expect(answer.at).toBeGreaterThan(question.waitEndedAt);
    // On the board for otto's next turn there; nothing landed in the long session, nothing ran there again.
    expect((await itemsIn(h, otto)).filter((item) => item.dataType === "workforce:received")).toEqual([]);
    expect((await ottoTurns(h, otto))).toHaveLength(1);
  });

  it("takes one wait per turn: a second askSession in the same step is refused before its entry", async () => {
    const { model } = ottoModel({
      "Ask twice": () => [
        { to: "lead", prompt: "What is the codename?" },
        { to: "pm", prompt: "What is the plan?" }
      ]
    });
    const { h, otto } = await boot(model);
    await h.post("alice", otto, "respond", { message: "Ask twice" }, "agent");
    expect(await until(async () => (await ottoTurns(h, otto))[0]?.status === "completed")).toBe(true);
    await h.settled();
    const outputs = await toolOutputs(h, otto);
    expect(outputs.filter((o) => o.status === "answered")).toHaveLength(1);
    expect(outputs.filter((o) => /^(one_wait_per_turn|wait_already_pending)/.test(String(o.error)))).toHaveLength(1);
    expect((await logEntries(h)).filter((entry) => entry.from === "otto")).toHaveLength(1);
  });

  // The model is offered only what it can use: where the host can't hold a wait, every askSession would
  // be refused `wait_unavailable`, so the turn gets `tell` and no askSession.
  it("is not offered where the host can't hold a wait, and tell still is", async () => {
    const { model, tools } = ottoModel({});
    const { h, otto } = await boot(model, { durable: false });
    await h.post("alice", otto, "respond", { message: "Ask the lead for the codename" }, "agent");
    await h.settled();
    expect(tools[0]).toContain("tell");
    expect(tools[0]).not.toContain("askSession");
    expect(await logEntries(h)).toEqual([]);
  });

  it("goes into a named session only when it is on a board and is the named worker's", async () => {
    let to = "lead";
    let into = "";
    const { model } = ottoModel({
      "Ask into": () => [{ to, prompt: "What is the codename?", into }],
      "Ask the lead": () => [{ to: "lead", prompt: "What is the codename?" }]
    });
    const { h, otto } = await boot(model);
    const ask = async (line: string) => {
      const before = (await toolOutputs(h, otto)).length;
      await h.post("alice", otto, "respond", { message: line }, "agent");
      expect(await until(async () => (await toolOutputs(h, otto)).length > before && (await ottoTurns(h, otto)).every((t) => t.status === "completed"))).toBe(true);
      await h.settled();
      return (await toolOutputs(h, otto))[before];
    };
    // lead's long session is on no board: refused, nothing written.
    into = await leadLong();
    await h.create("alice", "coordinator", { sessionId: into, state: { workerId: "lead" } });
    expect(await ask("Ask into lead's conversation")).toMatchObject({ ok: false, error: expect.stringMatching(/^not_on_a_board: /) });
    expect(await logEntries(h)).toEqual([]);

    // A first question by name opens lead's session on the pair's board.
    expect(await ask("Ask the lead for the codename")).toMatchObject({ status: "answered" });
    const board = pairBoardId("otto", "lead");
    const leadOn = (await h.client("alice").findWorkerSession({ worker: "lead", messageBoardId: board }))!;

    // A session that isn't the named worker's: refused, nothing written.
    into = leadOn.id;
    to = "pm";
    expect(await ask("Ask into the board, for pm")).toMatchObject({ ok: false, error: expect.stringMatching(/^not_that_worker: /) });
    expect((await logEntries(h)).filter((entry) => entry.from === "otto")).toHaveLength(1);

    // The named worker's session on a board: the question goes on that board and is answered.
    to = "lead";
    const answered = await ask("Ask into the board, for lead");
    expect(answered).toMatchObject({ status: "answered", answer: "The codename is Bluebird." });
    expect((await logEntries(h)).find((entry) => entry.id === answered!.sent)).toMatchObject({ toSession: leadOn.id, messageBoardId: board });
  });
});

describe("askSession from a turn on a message board", () => {
  // An answering turn that could wait in turn would chain parked requests, and two could wait on each other.
  it("is refused by name before anything is written, so no chain or cycle of waits forms", async () => {
    const installation = createWorkerInstallation({ standardWorkers: boardWorkers(), workerFlows: () => ({}) as never });
    const result = await testBlock(defineSessionQuestionTool(installation, "agent"), {
      input: { to: "lead", prompt: "What is the codename?" },
      session: { state: { workerId: "otto", messageBoardId: pairBoardId("otto", "lead") } }
    });
    expect(result.output).toEqual({ ok: false, error: expect.stringMatching(/^answering_turn: /) });
    expect(JSON.stringify(result.session ?? {})).not.toContain("msg_");
  });
});

describe("a wait's depth", () => {
  it("is refused wait_too_deep at the sixth wait, before anything is sent", async () => {
    const memo = new Map<string, unknown>();
    const written: unknown[] = [];
    const ctx = {
      _blockIdentity: { blockName: "wait", blockInstanceId: "req_1:root/agent-answer/tool[wait][0%3Ac1]:0" },
      requestHost: {
        resumeWait: async () => ({ ok: true }),
        hasWaitSweeper: true,
        waits: { deadlines: { defaultMs: 300_000, minMs: 1_000, maxMs: 86_400_000 }, depth: async () => 6 }
      },
      runOnce: async <T>(key: string, fn: () => Promise<T>) => {
        if (!memo.has(key)) memo.set(key, await fn());
        return memo.get(key) as T;
      },
      suspend: async () => {
        throw new Error("parked");
      },
      session: { identity: { id: "s_otto" }, state: { workerId: "otto" }, atomicState: async (m: unknown) => written.push(m) },
      request: { identity: { id: "req_1" }, state: {}, atomicState: async (m: unknown) => written.push(m) }
    };
    const installation = createWorkerInstallation({ standardWorkers: boardWorkers(), workerFlows: () => ({}) as never });
    const outcome = await sendAndWaitForReply(ctx as never, installation, "agent", { to: "lead", text: "Hi?" }, "wait");
    expect(outcome).toMatchObject({ ok: false, error: expect.stringMatching(/^wait_too_deep: waits nest at most 5 deep, and this one would make 6/) });
    expect(written).toEqual([]);
    // A wait refused for its depth doesn't hold the step: another wait in it may still go.
    expect([...memo.keys()].filter((key) => key.startsWith("fsd.wait.step:"))).toEqual([]);
    // Five deep is allowed: the refusal is the sixth's.
    ctx.requestHost.waits.depth = async () => 5;
    memo.clear();
    const allowed = await sendAndWaitForReply(ctx as never, installation, "agent", { to: "lead", text: "Hi?" }, "wait").catch((error: unknown) => ({
      threw: String(error)
    }));
    expect(JSON.stringify(allowed)).not.toContain("wait_too_deep");
  });
});
