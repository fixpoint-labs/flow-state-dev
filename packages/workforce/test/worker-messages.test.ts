/**
 * Any worker with a conversation can message any other on its user's roster
 * (FIX-1989): `tell` lands a line in the recipient's own
 * conversation, opening it at the worker's derived address when needed, and
 * wakes its turn; an answer names the message it answers and goes back to the
 * session that asked. No task, no delegate, no task-chain count.
 *
 * Everything is read from what reached each session and the store, never
 * from the tool's return value alone.
 */
import { describe, expect, it, vi } from "vitest";
import { runAction } from "@flow-state-dev/engine";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { boardWorkers, bootBoardHost, hearsMessages, messageOf, type BoardHost } from "./conversation-board-harness";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { tellInputSchema } from "../src/messages/message-tool";
import { pairBoardId } from "../src/messages/message-board";
import { recheckRecipient, recipientRefusal } from "../src/messages/send-message";
import { createWorkerInstallation, type RosterWorker } from "../src/workers/installation";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { workerConfigSchema } from "../src/worker-config";
import { deriveWorkerSessionId } from "../src/workers/derive-session-id";
import { FILED_HOP } from "../src/conversation-board/board-entries";

const ORG = "acme";

/** A scripted model input as text, with its escapes dropped. */
const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

/** The first call whose input mentions `marker` calls `toolName` with `args` once; later calls in that turn say `after`. */
function callOnce(marker: string, toolName: string, args: unknown, after = "Sent."): MockGeneratorScriptEntry[] {
  let called = false;
  return [
    { when: (input: unknown) => called && textOf(input).includes(marker), then: { text: after } },
    {
      when: (input: unknown) => {
        if (called || !textOf(input).includes(marker)) return false;
        called = true;
        return true;
      },
      then: { toolCalls: [{ toolCallId: `call-${marker}`, toolName, args }] }
    }
  ];
}

/**
 * The first turn woken by a message from `from` whose text holds `marker`
 * answers it once with `text`, naming the message it read; then says `after`.
 */
function answerOnce(from: string, marker: string, text: string, after = "Answered."): MockGeneratorScriptEntry[] {
  let answered = false;
  const step = { toolCalls: [{ toolCallId: `answer-${marker}`, toolName: "tell", args: {} as Record<string, unknown> }] };
  return [
    { when: (input: unknown) => answered && textOf(input).includes(marker), then: { text: after } },
    {
      when: (input: unknown) => {
        const text_ = textOf(input);
        const message = new RegExp(`Message (msg_\\w+) from ${from.replace(".", "\\.")}`).exec(text_);
        if (answered || message === null || !text_.includes(marker)) return false;
        answered = true;
        step.toolCalls[0]!.args = { to: from, text, inReplyTo: message[1] };
        return true;
      },
      then: step
    }
  ];
}

/** Any other turn ends with no text, so a woken one sends no relayed answer. */
const fallback: MockGeneratorScriptEntry = { when: () => true, then: { text: "" } };

/**
 * The board host, with a coordinator turn that ends with no text unless a test
 * scripts one: a woken turn's text is relayed as its answer, and most tests
 * here are about something else.
 */
const boot = (options: Parameters<typeof bootBoardHost>[0] = {}) =>
  bootBoardHost({ judgment: mockGenerator({ script: [fallback] }), ...options });

async function agentSession(h: BoardHost, userId: string, workerId: string): Promise<string> {
  const created = await h.create(userId, "agent", { state: { workerId } });
  if (created.status !== 201) throw new Error(`creating ${workerId}'s session failed: ${JSON.stringify(created.body)}`);
  return created.body.session!.id;
}

/** `worker`'s own session on the message board it shares with `other`, if a message opened it. */
const boardSession = (h: BoardHost, userId: string, worker: string, other: string) =>
  h.client(userId).findWorkerSession({ worker, messageBoardId: pairBoardId(worker, other) });

/** Every message row in `userId`'s log, from the store. */
async function logRows(h: BoardHost, userId: string) {
  const runtime = await h.state.getRuntime();
  const prefix = WORKER_MESSAGES_PATTERN.replace("*", "");
  const entries = await runtime.stores.resourceState.getByPrefix("user", `${userId}:~org:${ORG}`, prefix);
  return Object.values(entries).map((value) => value.state as Record<string, any>);
}

/** Every item a session holds, oldest first, as stored. */
async function itemsOf(h: BoardHost, sessionId: string): Promise<any[]> {
  return (await h.requestsOf(sessionId)).flatMap((request) => (request as unknown as { items?: any[] }).items ?? []);
}

/** The received-message items a session holds: the client-only component a received message is drawn by. */
async function receivedIn(h: BoardHost, sessionId: string): Promise<Record<string, unknown>[]> {
  return (await itemsOf(h, sessionId)).filter((item) => item.type === "data" && item.dataType === "workforce:received").map((item) => item.value);
}

/** Every tool output item a session holds, oldest first. */
async function toolOutputs(h: BoardHost, sessionId: string): Promise<unknown[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "tool_output")
    .map((item) => item.output ?? item.error);
}

describe("a worker messages another worker", () => {
  it("lands as its own item in the recipient's own session on the pair's message board, opened at its derived address, and wakes its turn; neither long session gains it", async () => {
    const judgment = mockGenerator({ script: [{ when: (input) => textOf(input).includes("What is the codename?"), then: { text: "Thinking." } }, fallback] });
    const h = boot({
      judgment,
      agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }), fallback] })
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();

      const lead = await boardSession(h, "alice", "lead", "otto");
      expect(lead, "the lead's session on the pair's board was opened").toBeDefined();
      expect(await h.client("alice").findWorkerSession({ worker: "lead" }), "the lead's long session stays unopened").toBeUndefined();
      const rows = (await logRows(h, "alice")).filter((row) => row.from === "otto");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ from: "otto", to: "lead", text: "What is the codename?", status: "delivered", hop: 1, fromSession: otto, toSession: lead!.id, messageBoardId: "pair:lead:otto" });

      // Its own item: the sender, the id and the text, drawn by the client only.
      expect(await receivedIn(h, lead!.id)).toEqual([{ id: rows[0]!.id, from: "otto", text: "What is the codename?", budget: 59 }]);
      const items = await itemsOf(h, lead!.id);
      expect(items.find((item) => item.type === "data" && item.dataType === "workforce:received")?.itemVisibility).toEqual({ client: true, history: false });
      // The line the model reads, in history only.
      const line = items.find((item) => item.type === "message" && item.agentName === "otto");
      expect(line?.itemVisibility).toEqual({ client: false, history: true });
      expect((await h.messages(lead!.id)).some((m) => m.text === "Thinking."), "the lead's turn ran").toBe(true);
      // A message is not a task.
      expect(await h.rows("alice")).toEqual([]);
    } finally {
      await h.dispose();
    }
  });
});

describe("what a worker knows of who it can message", () => {
  it("is the tool's description: every roster worker the send would take, by id and description", async () => {
    const descriptions: string[] = [];
    const h = boot({
      standard: teamWorkers(),
      agentAnswer: mockGenerator({ script: [fallback] }),
      observeTools: (block, _names, options) => {
        if (block !== "agent-answer") return;
        const tool = ((options as { tools?: Array<{ name: string; description?: string }> }).tools ?? []).find((t) => t.name === "tell");
        if (tool !== undefined) descriptions.push(tool.description ?? "");
      }
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Hello" }, "agent");
      await h.settled();
      expect(descriptions).toHaveLength(1);
      const listed = descriptions[0]!.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2).split(":")[0]);
      expect(listed).toContain("helper-a");
      expect(listed).toContain("lead");
      expect(descriptions[0]).toContain("- helper-a: Knows colours.");
      expect(listed).not.toContain("otto");
      expect(listed).not.toContain("eng.tasker");
      // A coordinator hears a message whatever its routing: a round-robin one is offered too.
      expect(listed).toContain("rota");
    } finally {
      await h.dispose();
    }
  });
});

describe("the log, read by an app", () => {
  it("is read through the user's roster session, and holds only that user's messages", async () => {
    const h = boot({
      agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }), fallback] })
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();
      const list = async (userId: string) => {
        const roster = await h.create(userId, "workforce-roster", {});
        const sessionId = roster.body.session!.id;
        const path = ["sessions", sessionId, "resources", "workforceMessages"];
        const res = await (await h.state.getRouter() as any).GET(
          new Request(`http://localhost/api/flows/${path.join("/")}`, { headers: { "x-user": userId } }),
          { params: { path } }
        );
        expect(res.status).toBe(200);
        return ((await res.json()) as { items: Array<{ clientData: Record<string, unknown> }> }).items.map((item) => item.clientData);
      };
      expect(await list("alice")).toMatchObject([{ from: "otto", to: "lead", text: "What is the codename?" }]);
      expect(await list("bob")).toEqual([]);
    } finally {
      await h.dispose();
    }
  });
});

describe("an answer", () => {
  it("is the woken turn's final text on the board: a row from it, landed where it was written, which wakes no one", async () => {
    const h = boot({
      // The lead answers in plain text, with no tell call.
      judgment: mockGenerator({ script: [{ when: (input) => textOf(input).includes("What is the codename?"), then: { text: "It is Bluebird." } }, fallback] }),
      agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }), fallback] })
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();
      const lead = await boardSession(h, "alice", "lead", "otto");
      expect((await h.messages(lead!.id)).some((m) => m.text === "It is Bluebird."), "the lead's turn ran").toBe(true);
      const rows = await logRows(h, "alice");
      const question = rows.find((row) => row.from === "otto")!;
      expect(rows.map((row) => row.from)).toEqual(["otto", "lead"]);
      expect(rows.find((row) => row.from === "lead")).toMatchObject({
        text: "It is Bluebird.",
        inReplyTo: question.id,
        messageBoardId: "pair:lead:otto",
        status: "delivered"
      });
      // Read the next time otto runs on the board; nothing woke it.
      expect(await receivedIn(h, otto)).toEqual([]);
      expect(await boardSession(h, "alice", "otto", "lead"), "otto's session on the board stays unopened").toBeUndefined();
    } finally {
      await h.dispose();
    }
  });

  it("is the tell the woken turn sends, never its final text beside it, and nothing for a turn that ends with no text", async () => {
    const h = boot({
      judgment: mockGenerator({
        script: [
          ...answerOnce("otto", "first question", "Answered by tool.", "And some text."),
          { when: (input) => textOf(input).includes("second question"), then: { text: "" } },
          fallback
        ]
      }),
      agentAnswer: mockGenerator({
        script: [
          ...callOnce("ask the first", "tell", { to: "lead", text: "first question" }),
          ...callOnce("ask the second", "tell", { to: "lead", text: "second question" }),
          fallback
        ]
      })
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the first" }, "agent");
      await h.settled();
      await h.post("alice", otto, "respond", { message: "Please ask the second" }, "agent");
      await h.settled();
      const fromLead = (await logRows(h, "alice")).filter((row) => row.from === "lead").map((row) => row.text);
      // One turn, one message on the board: the turn told otto, so its final text stays off it.
      expect(fromLead).toEqual(["Answered by tool."]);
    } finally {
      await h.dispose();
    }
  });

  it("names the message it answers and lands on the board, in the first sender's own session there, under the answerer's name, waking it", async () => {
    const agentAnswer = mockGenerator({
      script: [
        { when: (input) => textOf(input).includes("It is Bluebird."), then: { text: "The codename is Bluebird." } },
        ...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }),
        fallback
      ]
    });
    const h = boot({
      judgment: mockGenerator({ script: [...answerOnce("otto", "What is the codename?", "It is Bluebird."), fallback] }),
      agentAnswer
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();

      const ottoOnBoard = (await boardSession(h, "alice", "otto", "lead"))!.id;
      const lines = await h.messages(ottoOnBoard);
      expect(lines.at(-1)?.text, "otto's turn on the board ran after the answer").toBe("The codename is Bluebird.");

      const rows = await logRows(h, "alice");
      const question = rows.find((row) => row.from === "otto" && row.inReplyTo === undefined)!;
      const answer = rows.find((row) => row.from === "lead")!;
      expect(await receivedIn(h, ottoOnBoard)).toEqual([{ id: answer.id, from: "lead", text: "It is Bluebird.", inReplyTo: question.id, budget: 58 }]);
      expect(answer).toMatchObject({ to: "otto", inReplyTo: question.id, exchange: question.id, toSession: ottoOnBoard, status: "delivered", hop: 2 });
      // The asking long session gains nothing.
      expect(await receivedIn(h, otto)).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  it("hands the recipient's model a heard message as another's words, never as its own", async () => {
    // Stored as an assistant line, the model reads the sender's request as
    // something it already said, and can end its turn with nothing to add.
    const agentAnswer = mockGenerator({
      script: [
        { when: (input) => textOf(input).includes("It is Bluebird."), then: { text: "The codename is Bluebird." } },
        ...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }),
        fallback
      ]
    });
    const h = boot({
      judgment: mockGenerator({ script: [...answerOnce("otto", "What is the codename?", "It is Bluebird."), fallback] }),
      agentAnswer
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();

      const woken = agentAnswer.calls.find((call) => textOf(call.input).includes("It is Bluebird."))!;
      const heard = (woken.input as Array<{ role: string; content: unknown }>).filter((m) => JSON.stringify(m.content).includes("It is Bluebird."));
      expect(heard.map((m) => m.role)).toEqual(["user"]);
    } finally {
      await h.dispose();
    }
  });
});

/** The board's workers, a coordinator that files for `otto`, and two more agent workers. */
/**
 * @param options.unassignedWaits Give helper-a a second delegate, so a task it
 *   files with no assignee waits on its board until it is assigned: a hand-over
 *   held back without filing the task held.
 */
function teamWorkers(options: { unassignedWaits?: boolean } = {}): WorkerManifest[] {
  const worker = (id: string, declared: Record<string, unknown>, body = ""): WorkerManifest => ({ id, declared, body, skills: [] });
  return [
    ...boardWorkers(),
    worker("chief", { flow: "coordinator", delegates: ["otto"] }, "Hand the work to otto."),
    worker("helper-a", { description: "Knows colours.", delegates: options.unassignedWaits === true ? ["helper-b", "helper-c"] : ["helper-b"] }, "You help."),
    worker("helper-b", { description: "Knows numbers." }, "You help."),
    ...(options.unassignedWaits === true ? [worker("helper-c", { description: "Knows letters." }, "You help.")] : [])
  ];
}

describe("a message sent from a task's turn", () => {
  it("makes no row, and the answer lands on the pair's board, in otto's own session there, and wakes it; neither the task's session nor otto's long one gains it", async () => {
    const agentAnswer = mockGenerator({
      script: [
        { when: (input) => textOf(input).includes("From helper-a") || textOf(input).includes("from helper-a"), then: { text: "Helper A says teal." } },
        ...answerOnce("otto", "favourite colour", "Teal."),
        ...callOnce("Ask helper-a for its favourite colour", "tell", { to: "helper-a", text: "What is your favourite colour?" }, "Asked."),
        fallback
      ]
    });
    const h = boot({ standard: teamWorkers(), agentAnswer });
    try {
      const chief = await h.conversation("alice", "chief");
      const filed = await h.act("alice", chief, "createTask_tasks", { goal: "Ask helper-a for its favourite colour", assignee: "otto" });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      await h.settled();

      // Only the task itself is a row: the message made none.
      const rows = await h.rows("alice");
      expect(rows.map((row) => row.assignee)).toEqual(["otto"]);
      expect(rows[0]!.status).toBe("completed");

      // A message to a worker by name goes on the pair's board, and so does its answer (FIX-3318).
      const log = await logRows(h, "alice");
      const question = log.find((row) => row.from === "otto" && row.inReplyTo === undefined)!;
      const answer = log.find((row) => row.from === "helper-a")!;
      const ottoOnBoard = (await boardSession(h, "alice", "otto", "helper-a"))!.id;
      expect(question).toMatchObject({ messageBoardId: "pair:helper-a:otto" });
      expect(answer).toMatchObject({ inReplyTo: question.id, toSession: ottoOnBoard, messageBoardId: "pair:helper-a:otto" });
      expect(await h.client("alice").findWorkerSession({ worker: "otto" }), "otto's own conversation stays unopened").toBeUndefined();
      expect(await receivedIn(h, question.fromSession), "the task's session gains nothing").toEqual([]);
      expect(await receivedIn(h, ottoOnBoard)).toEqual([expect.objectContaining({ from: "helper-a", text: "Teal.", inReplyTo: question.id })]);
      const lines = await h.messages(ottoOnBoard);
      expect(lines.at(-1)?.text, "the answer woke otto's turn on the board").toBe("Helper A says teal.");
    } finally {
      await h.dispose();
    }
  });

  // An answer reopens the exchange in a finished task's session, so a user's
  // line there is one a user typed: it starts a fresh budget, as anywhere else.
  it("starts a fresh budget at a user's line in a finished task's session", async () => {
    const agentAnswer = mockGenerator({
      script: [
        ...callOnce("Ask helper-a for its favourite colour", "tell", { to: "helper-a", text: "What is your favourite colour?" }, "Asked."),
        fallback
      ]
    });
    const h = boot({ standard: teamWorkers(), agentAnswer });
    try {
      const chief = await h.conversation("alice", "chief");
      await h.act("alice", chief, "createTask_tasks", { goal: "Ask helper-a for its favourite colour", assignee: "otto" });
      await h.settled();
      expect((await h.rows("alice"))[0]!.status).toBe("completed");
      const taskSession = (await logRows(h, "alice")).find((row) => row.from === "otto")!.fromSession;
      const before = (await h.session(taskSession)).state;

      await h.post("alice", taskSession, "respond", { message: "Thanks, anything else?" }, "agent");
      await h.settled();
      const after = (await h.session(taskSession)).state;
      expect(after.workforceUserLines, "the user's line counted").toBe(((before.workforceUserLines as number | undefined) ?? 0) + 1);
      expect(after.workforceMessageChain, "a chain of its own").not.toBe(before.workforceMessageChain);
    } finally {
      await h.dispose();
    }
  });
});

/**
 * A ring: otto → helper-a → helper-b → otto. Each turn a message wakes passes
 * it on to the next worker once; the user's line in otto's conversation
 * starts it.
 */
function ringScript(options: { answer?: boolean } = {}): MockGeneratorScriptEntry[] {
  const next: Record<string, string> = { otto: "helper-a", "helper-a": "helper-b", "helper-b": "otto" };
  const handled = new Set<string>();
  const step = { toolCalls: [] as Array<{ toolCallId: string; toolName: string; args: Record<string, unknown> }> };
  return [
    {
      when: (input: unknown) => {
        const text = textOf(input);
        const all = [...text.matchAll(/Message (msg_\w+) from ([\w.-]+)(, answering)?/g)];
        const started = text.lastIndexOf("start the ring");
        const last = all.at(-1);
        // Whichever came last: the user's line, or a message.
        const key = last !== undefined && last.index! > started ? last[1]! : `user-${started}`;
        if (handled.has(key) || (last === undefined && started < 0)) return false;
        handled.add(key);
        const woken = last !== undefined && last.index! > started;
        const me = woken ? next[last[2]!]! : "otto";
        step.toolCalls = [{ toolCallId: `pass-${key}`, toolName: "tell", args: { to: next[me]!, text: "Pass this on to the next one, always." } }];
        // With `answer`, a worker woken by a first message also answers its sender, so the exchange branches.
        if (options.answer === true && woken && last[3] === undefined) {
          step.toolCalls.push({ toolCallId: `answer-${key}`, toolName: "tell", args: { to: last[2]!, text: "Passed it on.", inReplyTo: last[1]! } });
        }
        return true;
      },
      then: step
    },
    { when: () => true, then: { text: "" } }
  ];
}

describe("the hop limit", () => {
  it("stops a ring through three workers at a budget of 6 messages with no user in between, and a user's line lets it go on", async () => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: ringScript() }), hire: { messages: { budget: 6 } } });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Please start the ring" }, "agent");
      await h.settled();

      let rows = (await logRows(h, "alice")).sort((a, b) => a.hop - b.hop);
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`)).toEqual([
        "otto>helper-a@1",
        "helper-a>helper-b@2",
        "helper-b>otto@3",
        "otto>helper-a@4",
        "helper-a>helper-b@5",
        "helper-b>otto@6"
      ]);
      // The seventh send was refused, in otto's session on its board with helper-b, where helper-b's message woke it.
      const ottoOnBoard = (await h.client("alice").findWorkerSession({ worker: "otto", messageBoardId: pairBoardId("otto", "helper-b") }))!;
      const refusals = (await toolOutputs(h, ottoOnBoard.id)).filter((output) => /budget/.test(JSON.stringify(output)));
      expect(refusals).toHaveLength(1);

      // One more line from the user: one more round.
      await h.post("alice", otto.id, "respond", { message: "Please start the ring again" }, "agent");
      await h.settled();
      rows = await logRows(h, "alice");
      expect(rows).toHaveLength(12);
      expect(rows.filter((row) => row.hop === 1)).toHaveLength(2);
    } finally {
      await h.dispose();
    }
  });
});

/** One turn, on "message every worker", messages five workers at once. */
function fanOutScript(): MockGeneratorScriptEntry[] {
  const toAll = ["helper-a", "helper-b", "lead", "pm", "chief"].map((to, i) => ({
    toolCallId: `all-${i}`,
    toolName: "tell",
    args: { to, text: "Heads up: the release moved." }
  }));
  let called = false;
  return [
    {
      when: (input) => {
        if (called || !textOf(input).includes("message every worker")) return false;
        called = true;
        return true;
      },
      then: { toolCalls: toAll }
    },
    fallback
  ];
}

describe("the hop limit across a branching exchange", () => {
  // A worker that both passes a message on and answers it sends two messages
  // from one; each answer wakes its sender, who passes that on as well. The
  // limit is the whole exchange's, so the exchange stops at 6 messages in all,
  // not at 6 down each branch.
  it("stops everything descending from one user's line at a budget of 6 messages in all", async () => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: ringScript({ answer: true }) }), hire: { messages: { budget: 6 } } });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Please start the ring" }, "agent");
      await h.settled();

      const rows = await logRows(h, "alice");
      expect(rows.some((row) => row.inReplyTo !== undefined), "the exchange branched: some message is an answer").toBe(true);
      expect(rows.filter((row) => row.status !== "refused")).toHaveLength(6);
      expect(rows.map((row) => row.hop).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    } finally {
      await h.dispose();
    }
  });
});

describe("a Lab's own limits", () => {
  it("takes hireWorkforce's messages.budget and messages.perTurn", async () => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: ringScript() }), hire: { messages: { budget: 2 } } });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Please start the ring" }, "agent");
      await h.settled();
      expect((await logRows(h, "alice")).map((message) => message.hop).sort()).toEqual([1, 2]);
    } finally {
      await h.dispose();
    }
    const fan = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: fanOutScript() }), hire: { messages: { perTurn: 2 } } });
    try {
      const otto = await fan.client("alice").ensureWorkerSession({ worker: "otto" });
      await fan.post("alice", otto.id, "respond", { message: "Please message every worker on the roster" }, "agent");
      await fan.settled();
      expect((await logRows(fan, "alice")).filter((row) => row.from === "otto")).toHaveLength(2);
    } finally {
      await fan.dispose();
    }
    expect(() => bootBoardHost({ hire: { messages: { budget: 0 } } })).toThrow(/messages.budget must be a whole number/);
  });
});

describe("the per-turn limit", () => {
  it("lets one turn send 3 messages and refuses the rest", async () => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: fanOutScript() }) });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Please message every worker on the roster" }, "agent");
      await h.settled();
      const rows = await logRows(h, "alice");
      expect(rows.filter((row) => row.from === "otto")).toHaveLength(3);
      // One turn's sends share its exchange's budget: each takes its own place.
      expect(rows.map((row) => row.hop).sort((a, b) => a - b)).toEqual([1, 2, 3]);
      const refused = (await toolOutputs(h, otto.id)).filter((output) => /per_request_limit/.test(JSON.stringify(output)));
      expect(refused).toHaveLength(2);
    } finally {
      await h.dispose();
    }
  });
});

/**
 * otto's user line asks helper-a (message 1); helper-a, woken by it, files a
 * task for helper-b with `setting`; the task's turn messages otto.
 */
/**
 * A relay through a task helper-a files for helper-b. `unassigned`: helper-a's
 * turn files nothing, and {@link fileUnassigned} files the task with no owner.
 */
function relayThroughTask(setting: Record<string, unknown>, options: { unassigned?: boolean } = {}): MockGeneratorScriptEntry[] {
  return [
    ...callOnce("Tell otto the number", "tell", { to: "otto", text: "The number is 7." }, ""),
    ...(options.unassigned === true
      ? []
      : callOnce("have helper-b tell otto", "createTask", { goal: "Tell otto the number", assignee: "helper-b", ...setting }, "")),
    ...callOnce("Please ask helper-a", "tell", { to: helperALong, text: "Please have helper-b tell otto the number." }, ""),
    fallback
  ];
}

/**
 * helper-a's and chief's long sessions, which these tests message by session: a message to a
 * worker by name lands on the pair's message board, where a woken turn files nothing (FIX-3318),
 * while one to a conversation the user has lands there, as before.
 */
const helperALong = { session: await deriveWorkerSessionId({ userId: "alice", orgId: ORG, flow: "agent", criteria: { worker: "helper-a" } }) };
const chiefLong = { session: await deriveWorkerSessionId({ userId: "alice", orgId: ORG, flow: "coordinator", criteria: { worker: "chief" } }) };

/** Open {@link helperALong} and {@link chiefLong}, so a message can name them. */
async function openLongSessions(h: BoardHost): Promise<void> {
  await h.client("alice").ensureWorkerSession({ worker: "helper-a" });
  await h.client("alice").ensureWorkerSession({ worker: "chief" });
}

/**
 * helper-a's task for otto's number, filed with no owner through its board's
 * action, in its session as its relay turn left it: the task waits on the
 * board until it is assigned, a hand-over held back without filing it held.
 * Only an action files one so: a model's `createTask` with several delegates
 * must name one (FIX-2735).
 */
async function fileUnassigned(h: BoardHost, setting: Record<string, unknown>): Promise<void> {
  const helperA = await h.client("alice").ensureWorkerSession({ worker: "helper-a" });
  const filed = await h.act("alice", helperA.id, "createTask_tasks", { goal: "Tell otto the number", ...setting }, "agent");
  expect(filed.error, messageOf(filed.error)).toBeUndefined();
  await h.settled();
}

/** Every tool output item any session holds. */
async function allToolOutputs(h: BoardHost): Promise<unknown[]> {
  return (await (await h.state.getRuntime()).stores.request.list({ withItems: true }))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "tool_output")
    .map((item) => item.output ?? item.error);
}
describe("the hop count through a delegation", () => {
  it("carries into a task the woken worker files, so a message from that task counts on from it", async () => {
    const h = boot({
      standard: teamWorkers(),
      agentAnswer: mockGenerator({
        script: [
          ...callOnce("Tell otto the number", "tell", { to: "otto", text: "The number is 7." }, ""),
          ...callOnce("have helper-b tell otto", "createTask", { goal: "Tell otto the number", assignee: "helper-b" }, ""),
          ...callOnce("Please ask helper-a", "tell", { to: helperALong, text: "Please have helper-b tell otto the number." }, ""),
          fallback
        ]
      })
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@2", "otto>helper-a@1"]);
      // The task is a task: one row, on helper-a's board, for helper-b.
      expect((await h.rows("alice")).map((row) => row.assignee)).toEqual(["helper-b"]);
    } finally {
      await h.dispose();
    }
  });

  // A task filed `session: "ongoing"` runs in the delegate's existing
  // session, which keeps its own count: the task starts at its filing's count,
  // which the row records, or a chain could restart through one (FIX-2106).
  it('carries into a task the woken worker files in the delegate\'s ongoing session (session: "ongoing"), so a message from it counts on from the filing turn', async () => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: relayThroughTask({ session: "ongoing" }) }) });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      const tasks = await h.rows("alice");
      expect(tasks.map((row) => [row.assignee, row.session, row.status])).toEqual([["helper-b", "ongoing", "completed"]]);
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@2", "otto>helper-a@1"]);
      // One exchange: the task's message is in the chain its filing turn was in.
      expect(new Set(rows.map((row) => row.chain)).size).toBe(1);
    } finally {
      await h.dispose();
    }
  });

  it.each([
    ["in a session of its own", {}],
    ['in the delegate\'s ongoing session (session: "ongoing")', { session: "ongoing" }]
  ])("stops a chain through a task filed %s at the same depth: with a limit of 1, the task's message is refused", async (_where, setting) => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: relayThroughTask(setting) }), hire: { messages: { budget: 1 } } });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      expect((await h.rows("alice")).map((row) => [row.assignee, row.status])).toEqual([["helper-b", "completed"]]);
      expect((await logRows(h, "alice")).map((row) => `${row.from}>${row.to}@${row.hop}`)).toEqual(["otto>helper-a@1"]);
      const refusals = (await allToolOutputs(h)).filter((output) => /budget: this would be message 2\b/.test(JSON.stringify(output)));
      expect(refusals).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  });

  it("starts a task's turn at the count its filing recorded, never one a caller writes on the row (BP-031)", async () => {
    const forged = { [FILED_HOP]: { hop: 0, chain: null } };
    const h = boot({
      standard: teamWorkers({ unassignedWaits: true }),
      agentAnswer: mockGenerator({ script: relayThroughTask({}, { unassigned: true }) })
    });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      await fileUnassigned(h, { session: "ongoing", metadata: forged });
      const [held] = await h.rows("alice");
      expect(held!.status).toBe("pending");
      expect(held!.metadata?.[FILED_HOP]).toMatchObject({ hop: 1 });
      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      const patched = await h.act("alice", helperA.id, "updateTask_tasks", { id: held!.id, metadata: forged }, "agent");
      expect(patched.error, messageOf(patched.error)).toBeUndefined();
      expect((await h.rows("alice"))[0]!.metadata?.[FILED_HOP]).toEqual(held!.metadata?.[FILED_HOP]);

      const released = await h.act("alice", helperA.id, "updateTask_tasks", { id: held!.id, assignee: "helper-b" }, "agent");
      expect(released.error, messageOf(released.error)).toBeUndefined();
      await h.settled();
      expect((await logRows(h, "alice")).map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@2", "otto>helper-a@1"]);
    } finally {
      await h.dispose();
    }
  });

  it("counts a message from a routed task in the chain of the user's line it hands on, at 1", async () => {
    const h = boot({
      standard: teamWorkers(),
      agentAnswer: mockGenerator({ script: [...callOnce("Ask helper-a about the colour", "tell", { to: "helper-a", text: "What colour?" }, ""), fallback] })
    });
    try {
      // front routes every line to otto, its one delegate, in otto's ongoing session for the conversation.
      const front = await h.conversation("alice", "front");
      await h.post("alice", front, "respond", { message: "Ask helper-a about the colour" });
      await h.settled();
      expect((await h.rows("alice")).map((row) => [row.assignee, row.id.startsWith("routed:"), row.status])).toEqual([["otto", true, "completed"]]);
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`)).toEqual(["otto>helper-a@1"]);
      expect(rows[0]!.chain, "the chain the user's line started in front's conversation").toBe((await h.session(front)).state.workforceMessageChain);
    } finally {
      await h.dispose();
    }
  });

  // A user's line in the filer's conversation between the filing and the hand-over
  // starts a new chain there, and the task is handed over in it: the filing's
  // record is from a chain the user has since ended, so the task runs as it
  // would with none, at its born-with count or its session's.
  it.each([
    ["in a session of its own", {}],
    ['in the delegate\'s ongoing session (session: "ongoing")', { session: "ongoing" }]
  ])("starts a task filed %s afresh when the user writes in its filer's conversation before it is handed over", async (_where, setting) => {
    // helper-a's conversation holds the task's text, so its turns after the
    // user's line say nothing: only the task's own turn messages otto.
    const quietAfterUser: MockGeneratorScriptEntry = { when: (input) => textOf(input).includes("Go ahead whenever you like"), then: { text: "" } };
    const h = boot({
      standard: teamWorkers({ unassignedWaits: true }),
      agentAnswer: mockGenerator({ script: [quietAfterUser, ...relayThroughTask(setting, { unassigned: true })] })
    });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      await fileUnassigned(h, setting);
      const [held] = await h.rows("alice");
      expect([held!.status, held!.assignee]).toEqual(["pending", undefined]);
      expect(held!.metadata?.[FILED_HOP]).toMatchObject({ hop: 1 });

      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      await h.post("alice", helperA.id, "respond", { message: "Go ahead whenever you like." }, "agent");
      await h.settled();
      const released = await h.act("alice", helperA.id, "updateTask_tasks", { id: held!.id, assignee: "helper-b" }, "agent");
      expect(released.error, messageOf(released.error)).toBeUndefined();
      await h.settled();

      expect((await h.rows("alice")).map((row) => row.status)).toEqual(["completed"]);
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@1", "otto>helper-a@1"]);
      const first = rows.find((row) => row.from === "otto")!;
      const fromTask = rows.find((row) => row.from === "helper-b")!;
      expect(fromTask.chain, "a new chain, not the one the user's line ended").not.toBe(first.chain);
    } finally {
      await h.dispose();
    }
  });

  // A message from another chain moves the filer's session to that chain, but
  // no user's line came in: the task keeps the count of the chain it was filed in.
  it.each([
    ["in a session of its own", {}],
    ['in the delegate\'s ongoing session (session: "ongoing")', { session: "ongoing" }]
  ])("keeps a task filed %s in its filing's chain when a message from another chain wakes its filer before it is handed over", async (_where, setting) => {
    const quietAfterPing: MockGeneratorScriptEntry = { when: (input) => textOf(input).includes("Just a ping"), then: { text: "" } };
    const h = boot({
      standard: teamWorkers({ unassignedWaits: true }),
      agentAnswer: mockGenerator({
        script: [
          quietAfterPing,
          ...callOnce("Please ping helper-a", "tell", { to: helperALong, text: "Just a ping." }, ""),
          ...relayThroughTask(setting, { unassigned: true })
        ]
      })
    });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      await fileUnassigned(h, setting);
      const [held] = await h.rows("alice");
      expect([held!.status, held!.assignee]).toEqual(["pending", undefined]);
      const filedIn = (held!.metadata?.[FILED_HOP] as { chain: string }).chain;

      // A new line to otto starts chain W there; otto's message moves helper-a's session to W.
      await h.post("alice", otto.id, "respond", { message: "Please ping helper-a" }, "agent");
      await h.settled();
      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      expect((await h.session(helperA.id)).state.workforceMessageChain, "helper-a's session is in chain W now").not.toBe(filedIn);

      const released = await h.act("alice", helperA.id, "updateTask_tasks", { id: held!.id, assignee: "helper-b" }, "agent");
      expect(released.error, messageOf(released.error)).toBeUndefined();
      await h.settled();
      expect((await h.rows("alice")).map((row) => row.status)).toEqual(["completed"]);
      const fromTask = (await logRows(h, "alice")).find((row) => row.from === "helper-b")!;
      expect([fromTask.hop, fromTask.chain === filedIn]).toEqual([2, true]);
    } finally {
      await h.dispose();
    }
  });

  // No exchange waits on a task filed held: released, it uses no attempt of
  // the filer's budget and starts a fresh one. A hold put on midway carries on.
  it.each([
    ["in a session of its own", {}],
    ['in the delegate\'s ongoing session (session: "ongoing")', { session: "ongoing" }]
  ])("starts a task filed %s held afresh when it is released", async (_where, setting) => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: relayThroughTask({ ...setting, held: true }) }) });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      const [held] = await h.rows("alice");
      expect(held!.status).toBe("held");

      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      const released = await h.act("alice", helperA.id, "updateTask_tasks", { id: held!.id, status: "pending" }, "agent");
      expect(released.error, messageOf(released.error)).toBeUndefined();
      await h.settled();
      expect((await h.rows("alice")).map((row) => row.status)).toEqual(["completed"]);
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@1", "otto>helper-a@1"]);
      const first = rows.find((row) => row.from === "otto")!;
      const fromTask = rows.find((row) => row.from === "helper-b")!;
      expect(fromTask.chain, "a fresh chain, not the filing's").not.toBe(first.chain);
      // Minted once, at the filing: every request the task runs reloads this
      // mark, so a retry or a continuation counts in the same budget.
      const mark = held!.metadata?.[FILED_HOP] as { hop: number; chain: string | null };
      expect(mark.hop).toBe(0);
      expect(fromTask.chain, "the chain the filing recorded").toBe(mark.chain);
    } finally {
      await h.dispose();
    }
  });

  // A task held by `updateTask` before it starts is held from its filing too
  // (FIX-2238): released, it starts afresh, as one filed held does.
  it("starts a task held before its first start afresh when it is released", async () => {
    const h = boot({
      standard: teamWorkers({ unassignedWaits: true }),
      agentAnswer: mockGenerator({ script: relayThroughTask({}, { unassigned: true }) })
    });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      await fileUnassigned(h, {});
      const [filed] = await h.rows("alice");
      expect(filed!.metadata?.[FILED_HOP]).toMatchObject({ hop: 1 });

      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      const held = await h.act("alice", helperA.id, "updateTask_tasks", { id: filed!.id, status: "held" }, "agent");
      expect(held.error, messageOf(held.error)).toBeUndefined();
      expect((await h.rows("alice"))[0]!.status).toBe("held");
      const assigned = await h.act("alice", helperA.id, "updateTask_tasks", { id: filed!.id, assignee: "helper-b" }, "agent");
      expect(assigned.error, messageOf(assigned.error)).toBeUndefined();
      const released = await h.act("alice", helperA.id, "updateTask_tasks", { id: filed!.id, status: "pending" }, "agent");
      expect(released.error, messageOf(released.error)).toBeUndefined();
      await h.settled();

      expect((await h.rows("alice")).map((row) => row.status)).toEqual(["completed"]);
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@1", "otto>helper-a@1"]);
      const first = rows.find((row) => row.from === "otto")!;
      expect(rows.find((row) => row.from === "helper-b")!.chain, "a fresh chain, not the filing's").not.toBe(first.chain);
    } finally {
      await h.dispose();
    }
  });

  it("runs an ongoing-session task filed before rows recorded a count at its session's count, which counts on from its filer's", async () => {
    const h = boot({ standard: teamWorkers(), agentAnswer: mockGenerator({ script: relayThroughTask({ session: "ongoing", held: true }) }) });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      // The held row, as one stored before rows recorded their filing's count.
      const [held] = await h.rows("alice");
      expect(held!.status).toBe("held");
      expect(held!.metadata, "the filing recorded its count").toHaveProperty(FILED_HOP);
      const { partition, ...stored } = held!;
      const { [FILED_HOP]: _dropped, ...legacy } = stored.metadata ?? {};
      await h.writeRow("alice", decodeURIComponent(partition), { ...stored, metadata: legacy } as never);
      expect((await h.rows("alice"))[0]!.metadata).not.toHaveProperty(FILED_HOP);

      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      const released = await h.act("alice", helperA.id, "updateTask_tasks", { id: held!.id, status: "pending" }, "agent");
      expect(released.error, messageOf(released.error)).toBeUndefined();
      await h.settled();
      expect((await h.rows("alice")).map((row) => row.status)).toEqual(["completed"]);
      // No record on the row: the task runs at its session's count, and the
      // delegate's ongoing session was born with its filer's (FIX-2238).
      expect((await logRows(h, "alice")).map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@2", "otto>helper-a@1"]);
    } finally {
      await h.dispose();
    }
  });

  it("never routes a message a worker sent: a coordinator woken by one files an ordinary task, with no brief of a message", async () => {
    const h = boot({
      standard: teamWorkers(),
      // The coordinator, woken by otto's message, tries to route it on to otto
      // the way a user's message is routed: createTask with the routing settings.
      judgment: mockGenerator({
        script: [
          ...callOnce("Who takes this?", "createTask", { goal: "Who takes this?", assignee: "otto", session: "ongoing", resultTo: "conversation" }, ""),
          fallback
        ]
      }),
      agentAnswer: mockGenerator({ script: [...callOnce("Please ask chief", "tell", { to: chiefLong, text: "Who takes this?" }, ""), fallback] })
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      await h.post("alice", otto.id, "respond", { message: "Please ask chief" }, "agent");
      await h.settled();
      // No routed task: a turn a message woke routes no user's message (no
      // post form is left either, FIX-2083), so what it files with the
      // routing settings is an ordinary task, with no brief of a message.
      const tasks = await h.rows("alice");
      expect(tasks.map((row) => [row.assignee, row.id.startsWith("routed:"), row.sealed === undefined])).toEqual([["otto", false, true]]);
      expect((await logRows(h, "alice")).map((row) => `${row.from}>${row.to}@${row.hop}`)).toEqual(["otto>chief@1"]);
    } finally {
      await h.dispose();
    }
  });

  it("carries the count through a conversation that predates the hop field, so the chain does not restart at 0", async () => {
    const h = boot({
      standard: teamWorkers(),
      agentAnswer: mockGenerator({
        script: [
          ...callOnce("Tell otto the number", "tell", { to: "otto", text: "The number is 7." }, ""),
          ...callOnce("have helper-b tell otto", "createTask", { goal: "Tell otto the number", assignee: "helper-b" }, ""),
          ...callOnce("Please ask helper-a", "tell", { to: helperALong, text: "Please have helper-b tell otto the number." }, ""),
          fallback
        ]
      })
    });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await openLongSessions(h);
      // helper-a's conversation was opened before sessions kept a hop count.
      const helperA = await alice.ensureWorkerSession({ worker: "helper-a" });
      const sessions = (await h.state.getRuntime()).stores.session;
      const stored = (await sessions.get(helperA.id))!;
      const { workforceMessageHop: _dropped, ...legacy } = stored.state as Record<string, unknown>;
      await sessions.set(helperA.id, { ...stored, state: legacy, version: stored.version + 1 }, stored.version);
      expect((await sessions.get(helperA.id))!.state).not.toHaveProperty("workforceMessageHop");

      await h.post("alice", otto.id, "respond", { message: "Please ask helper-a" }, "agent");
      await h.settled();
      const rows = await logRows(h, "alice");
      expect(rows.map((row) => `${row.from}>${row.to}@${row.hop}`).sort()).toEqual(["helper-b>otto@2", "otto>helper-a@1"]);
    } finally {
      await h.dispose();
    }
  });
});

;

describe("who can be messaged", () => {
  // A worker that hears only in its tasks' sessions still hears an answer:
  // the answer lands in the task session its question came from.
  it("refuses a worker that hears only in its tasks' sessions by name, and lets an answer to it through", () => {
    let flows: Record<string, unknown> = {};
    const installation = createWorkerInstallation({ standardWorkers: [], workerFlows: () => flows as never });
    const door = z.object({ message: z.string() });
    flows = {
      coder: defineFlow({
        kind: "coder",
        configSchema: workerConfigSchema(),
        session: installation.session(),
        actions: { respond: { userMessage: (i: { message: string }) => i.message, block: handler({ name: "coder-run", inputSchema: door, execute: (i) => i }) } },
        internal: { actions: hearsMessages(installation, "coder", "task-sessions") }
      })
    };
    const coder: RosterWorker = { id: "eng.coder", standard: true, flow: "coder", description: null, delegates: [] } as RosterWorker;
    expect(recipientRefusal(installation, "otto", "eng.coder", coder)).toMatch(/^task_sessions_only/);
    expect(recipientRefusal(installation, "otto", "eng.coder", coder, true)).toBeUndefined();
  });

  // A resend re-runs the send's check: an answer that was let through once
  // must not be refused for good when its first dispatch didn't land.
  it("lets a resent answer to a worker that hears only in its tasks' sessions through, and still refuses one by name", async () => {
    let flows: Record<string, unknown> = {};
    const installation = createWorkerInstallation({ standardWorkers: [], workerFlows: () => flows as never });
    const door = z.object({ message: z.string() });
    flows = {
      coder: defineFlow({
        kind: "coder",
        configSchema: workerConfigSchema(),
        session: installation.session(),
        actions: { respond: { userMessage: (i: { message: string }) => i.message, block: handler({ name: "coder-run", inputSchema: door, execute: (i) => i }) } },
        internal: { actions: hearsMessages(installation, "coder", "task-sessions") }
      })
    };
    const coder: RosterWorker = { id: "eng.coder", standard: true, flow: "coder", description: null, delegates: [] } as RosterWorker;
    vi.spyOn(installation, "rosterWorker").mockResolvedValue(coder);
    const row = { from: "otto", to: "eng.coder" };
    expect(await recheckRecipient({} as never, installation, { ...row, inReplyTo: "msg-1" })).toBeUndefined();
    expect(await recheckRecipient({} as never, installation, { ...row, inReplyTo: undefined })).toMatch(/^task_sessions_only/);
  });

  it("refuses another user's worker as missing, a worker that hears only in its tasks' sessions with 'file a task', and itself, writing nothing; a round-robin coordinator hears one", async () => {
    const calls = [
      { to: "bob.friend", text: "Hi Bob's worker." },
      { to: "nobody", text: "Hi." },
      { to: "eng.tasker", text: "Hi coder." },
      { to: "rota", text: "Hi rota." },
      { to: "otto", text: "Hi me." }
    ].map((args, i) => ({ toolCallId: `who-${i}`, toolName: "tell", args }));
    let called = false;
    const h = boot({
      standard: teamWorkers(),
      agentAnswer: mockGenerator({
        script: [
          {
            when: (input) => {
              if (called || !textOf(input).includes("try everyone")) return false;
              called = true;
              return true;
            },
            then: { toolCalls: calls }
          },
          fallback
        ]
      })
    });
    try {
      expect((await h.hire("bob", { id: "bob.friend", flow: "agent", instructions: "Bob's." })).error).toBeUndefined();
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Please try everyone" }, "agent");
      await h.settled();
      const outputs = (await toolOutputs(h, otto.id)).map((output) => JSON.stringify(output));
      expect(outputs).toHaveLength(5);
      expect(outputs[0]).toMatch(/no_worker: no worker \\"bob.friend\\" on your roster/);
      expect(outputs[1]).toMatch(/no_worker: no worker \\"nobody\\" on your roster/);
      expect(outputs[2]).toMatch(/task_sessions_only.*File it a task/);
      expect(outputs[3]).toMatch(/"sent":"msg_/);
      expect(outputs[4]).toMatch(/not_yourself/);
      // Only rota's message is a row, and it landed in rota's conversation as its own item.
      const logged = await logRows(h, "alice");
      expect(logged.map((message) => `${message.from}>${message.to}`)).toEqual(["otto>rota"]);
      expect(await receivedIn(h, logged[0]!.toSession)).toEqual([expect.objectContaining({ from: "otto", text: "Hi rota." })]);
      expect(await logRows(h, "bob")).toEqual([]);
      const bobs = await (await h.state.getRuntime()).stores.session.list({ userId: "bob" } as never);
      expect((bobs as Array<{ flowKind: string }>).filter((session) => session.flowKind === "agent")).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  it("refuses a dispatch create at another user's derived conversation address in the create check", async () => {
    const h = boot({ standard: teamWorkers() });
    try {
      const bobsAddress = await deriveWorkerSessionId({ userId: "bob", orgId: ORG, flow: "agent", criteria: { worker: "otto" } });
      const verdict = await h.installation.createCheck({
        principal: { userId: "alice", orgId: ORG },
        sessionId: bobsAddress,
        flow: { kind: "agent", id: "agent" },
        state: { workerId: "otto" },
        via: "dispatch",
        readCollectionResource: async () => undefined
      });
      expect(verdict).toMatchObject({ ok: false, status: 403 });
    } finally {
      await h.dispose();
    }
  });

  it("takes no call flag and no other key: the tool's input is strict", () => {
    expect(tellInputSchema.safeParse({ to: "lead", text: "Hi." }).success).toBe(true);
    // The options a message once took reach the tool, which refuses them by name (below).
    expect(tellInputSchema.safeParse({ to: "lead", text: "Hi.", wait: true, deadline: 60_000 }).success).toBe(true);
    // So do the keys that would name a sender (FIX-3318): the tool refuses them by name too.
    expect(tellInputSchema.safeParse({ to: "lead", text: "Hi.", from: "lead" }).success).toBe(true);
    // A model can't set a row's flags: only the server marks a send its sender waits on (`deadlineAt`).
    expect(tellInputSchema.safeParse({ to: "lead", text: "Hi.", call: true }).success).toBe(false);
    // One way to get an answer (FIX-2318): there is no second "wait again" path, so a send names who and what.
    expect(tellInputSchema.safeParse({ callId: "msg_1" }).success).toBe(false);
    expect(tellInputSchema.safeParse({ text: "Hi." }).success).toBe(false);
  });
});

// FIX-3299.
/**
 * A tell wants no reply and carries no work: the reply request and the wait a
 * message once took are refused by name, before anything is written, and the
 * refusal points at a task. A model that reaches for them is asking a teammate
 * for work, which is a task.
 */
describe("a tell naming an option a message once took", () => {
  it.each([
    ["replyRequested", { replyRequested: true }], // retired-name-refusal
    ["wait", { wait: true }],
    ["wait", { wait: true, deadline: 60_000 }],
    ["deadline", { deadline: 60_000 }]
  ])("is refused naming %s and createTask, and writes no row and lands nothing", async (named, extra) => {
    const h = boot({ agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?", ...extra }), fallback] }) });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();
      const [output] = (await toolOutputs(h, otto)).map((o) => JSON.stringify(o));
      expect(output).toMatch(/tell_wants_no_reply/);
      expect(output).toContain(`takes no ${named}`);
      expect(output).toContain("createTask");
      expect(output).toContain("Nothing was sent.");
      expect(await logRows(h, "alice")).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  it("is a plain tell without them: one row, which asks nothing of its recipient", async () => {
    const h = boot({ agentAnswer: mockGenerator({ script: [...callOnce("tell the lead", "tell", { to: "lead", text: "The launch moved to May." }), fallback] }) });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please tell the lead" }, "agent");
      await h.settled();
      const logged = await logRows(h, "alice");
      expect(logged).toHaveLength(1);
      // Nothing on the row asks for or waits on an answer.
      expect(logged[0]).not.toHaveProperty("replyRequested"); // retired-name-refusal
      expect(logged[0]).not.toHaveProperty("deadlineAt");
    } finally {
      await h.dispose();
    }
  });
});

describe("a busy recipient", () => {
  // Busy in its long session, which a message to it by session reaches; one by name goes on a board (FIX-3318).
  const leadLong = { session: "" };
  it("hears a message after the turn it is running, never inside it, and nothing is dropped", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding = true;
    const judgment = mockGenerator({
      script: [
        { when: (input) => textOf(input).includes("What is the codename?"), then: { text: "Heard otto." } },
        { when: (input) => textOf(input).includes("long question"), then: { text: "Long answer." } },
        fallback
      ]
    });
    const h = boot({
      judgment,
      agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: leadLong, text: "What is the codename?" }), fallback] }),
      afterModelCall: async (block) => {
        if (block === "coordinator-judgment" && holding) {
          holding = false;
          await held;
        }
      }
    });
    try {
      const lead = await h.client("alice").ensureWorkerSession({ worker: "lead" });
      leadLong.session = lead.id;
      await h.post("alice", lead.id, "respond", { message: "A long question" }, "coordinator");
      for (let i = 0; i < 200 && judgment.calls.length === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      // The message is sent while the lead's turn is still running.
      for (let i = 0; i < 300 && (await logRows(h, "alice")).length === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
      expect((await h.messages(lead.id)).some((line) => line.text.startsWith("From otto"))).toBe(false);
      release();
      await h.settled();
      const texts = (await h.messages(lead.id)).map((line) => line.text);
      expect(texts.indexOf("Long answer.")).toBeGreaterThanOrEqual(0);
      expect(texts.indexOf("From otto: What is the codename?")).toBeGreaterThan(texts.indexOf("Long answer."));
      expect(texts.at(-1)).toBe("Heard otto.");
    } finally {
      release();
      await h.dispose();
    }
  });

  // A queued message's budget is what its chain has left when it is heard,
  // not when it was sent: the sender's next send has spent one more.
  it("tells a message heard after a busy turn what its chain has left by then", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let holding = true;
    let asked = false;
    const h = boot({
      judgment: mockGenerator({ script: [{ when: (input) => textOf(input).includes("long question"), then: { text: "Long answer." } }, fallback] }),
      agentAnswer: mockGenerator({
        script: [
          { when: (input) => asked && textOf(input).includes("Please ask the lead twice"), then: { text: "Sent." } },
          {
            when: (input) => {
              if (asked || !textOf(input).includes("Please ask the lead twice")) return false;
              asked = true;
              return true;
            },
            then: {
              toolCalls: [
                { toolCallId: "call-first", toolName: "tell", args: { to: leadLong, text: "First." } },
                { toolCallId: "call-second", toolName: "tell", args: { to: leadLong, text: "Second." } }
              ]
            }
          },
          fallback
        ]
      }),
      afterModelCall: async (block) => {
        if (block === "coordinator-judgment" && holding) {
          holding = false;
          await held;
        }
      }
    });
    try {
      const lead = await h.client("alice").ensureWorkerSession({ worker: "lead" });
      leadLong.session = lead.id;
      await h.post("alice", lead.id, "respond", { message: "A long question" }, "coordinator");
      for (let i = 0; i < 200 && holding; i += 1) await new Promise((r) => setTimeout(r, 10));
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead twice" }, "agent");
      for (let i = 0; i < 300 && (await logRows(h, "alice")).length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
      expect((await logRows(h, "alice")).map((message) => message.hop).sort()).toEqual([1, 2]);
      release();
      await h.settled();
      const heard = await receivedIn(h, lead.id);
      expect(heard.map((item) => [item.text, item.budget])).toEqual([
        ["First.", 58],
        ["Second.", 58]
      ]);
    } finally {
      release();
      await h.dispose();
    }
  });
});

describe("delivery", () => {
  /** Deliver `messageId` to `sessionId`'s onMessageReceived again, as a second copy of the dispatch would. */
  async function deliverAgain(h: BoardHost, flow: string, sessionId: string, messageId: string) {
    const runtime = await h.state.getRuntime();
    const run = await runAction({
      flow: h.instances[flow]!,
      actionName: "onMessageReceived",
      input: { messageId },
      userId: "alice",
      orgId: ORG,
      sessionId,
      source: "internal",
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig }
    } as never);
    expect(run.error, messageOf(run.error)).toBeUndefined();
    await h.settled();
  }

  it("acts on a message id once: a second copy lands no line and wakes no turn, and a copy into another session does nothing", async () => {
    const judgment = mockGenerator({ script: [{ when: (input) => textOf(input).includes("What is the codename?"), then: { text: "Thinking." } }, fallback] });
    const h = boot({
      judgment,
      agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }), fallback] })
    });
    try {
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();
      const lead = (await boardSession(h, "alice", "lead", "otto"))!;
      const [sent] = (await logRows(h, "alice")).filter((logged) => logged.from === "otto");
      const before = { lines: (await h.messages(lead.id)).length, turns: judgment.calls.length };

      await deliverAgain(h, "coordinator", lead.id, sent!.id);
      expect((await h.messages(lead.id)).length).toBe(before.lines);
      expect(judgment.calls.length).toBe(before.turns);

      const elsewhere = await h.conversation("alice", "pm");
      await deliverAgain(h, "coordinator", elsewhere, sent!.id);
      expect(await h.messages(elsewhere)).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  it("keeps the row unconfirmed, and the tool answers it sent, when the host turns the dispatch away for now", async () => {
    const h = boot({
      agentAnswer: mockGenerator({ script: [...callOnce("ask the lead", "tell", { to: "lead", text: "What is the codename?" }), fallback] })
    });
    try {
      const lost = await h.loseDispatches("onMessageReceived");
      const otto = await agentSession(h, "alice", "otto");
      await h.post("alice", otto, "respond", { message: "Please ask the lead" }, "agent");
      await h.settled();
      lost.restore();
      // Busy is not final (FIX-2240): the sending session's pass sends it again.
      const [sent] = await logRows(h, "alice");
      expect(sent).toMatchObject({ status: "unconfirmed", reason: expect.stringMatching(/^dispatch-rejected/) });
      const outputs = (await toolOutputs(h, otto)).map((output) => JSON.stringify(output));
      expect(outputs[0]).toMatch(/^\{"sent":"msg_\w+"\}$/);
    } finally {
      await h.dispose();
    }
  });
});

