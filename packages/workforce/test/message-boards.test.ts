/**
 * Message boards (FIX-3318): two workers that tell each other things share
 * one board, `pair:<a>:<b>`. Each message is a row in the user's message log
 * carrying the board's id, and the board keeps its workers and a window of
 * its latest messages. Each worker hears on the board in a session of its own,
 * whose turn reads the window from its own side (its messages as
 * `assistant`, the other's as `user`, named), files nothing, asks no one and
 * keeps its flow's `tell`. Neither worker's long session gains the exchange,
 * and the server, never a tool's input, says who sent a message.
 *
 * Read from the store and from what each model was handed, never from a
 * tool's return alone.
 */
import { describe, expect, it } from "vitest";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { boardWorkers, bootBoardHost, type BoardHost } from "./conversation-board-harness";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { messageBoardHistory, MESSAGE_BOARDS_RESOURCE, pairBoardId, readBoardAs } from "../src/messages/message-board";
import type { WorkerMessageResourceState } from "../src/messages/log-row";
import { deriveWorkerSessionId } from "../src/workers/derive-session-id";

const ORG = "acme";

/** A scripted model input as text, with its escapes dropped. */
const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

/** The first call whose input mentions `marker` calls `tell` with `args` once; later calls that mention it say `after`. */
function tellOnce(marker: string, args: Record<string, unknown>, after = ""): MockGeneratorScriptEntry[] {
  let called = false;
  return [
    { when: (input: unknown) => called && textOf(input).includes(marker), then: { text: after } },
    {
      when: (input: unknown) => {
        if (called || !textOf(input).includes(marker)) return false;
        called = true;
        return true;
      },
      then: { toolCalls: [{ toolCallId: `call-${marker}`, toolName: "tell", args }] }
    }
  ];
}

const fallback: MockGeneratorScriptEntry = { when: () => true, then: { text: "" } };

/** The board workers and two agent workers; helper-a has a delegate, so its long session files. */
function workers(): WorkerManifest[] {
  const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared, body: "You help.", skills: [] });
  return [...boardWorkers(), worker("helper-a", { description: "Knows colours.", delegates: ["helper-b"] }), worker("helper-b", { description: "Knows numbers." })];
}

/** Every message row in alice's log, oldest first. */
async function logMessages(h: BoardHost): Promise<WorkerMessageResourceState[]> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", ""));
  return Object.values(entries)
    .map((value) => value.state as WorkerMessageResourceState)
    .sort((a, b) => a.at - b.at);
}

/** The board record `id` in alice's scope. */
async function boardRecord(h: BoardHost, id: string): Promise<{ id: string; members: string[]; window: string[] } | undefined> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/message-boards/");
  return Object.values(entries).map((value) => value.state as { id: string; members: string[]; window: string[] }).find((board) => board.id === id);
}

/** The received-message items a session holds. */
async function receivedIn(h: BoardHost, sessionId: string): Promise<unknown[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "data" && item.dataType === "workforce:received");
}

/** `worker`'s own session on the board it shares with `other`. */
const onBoard = (h: BoardHost, worker: string, other: string) => h.client("alice").findWorkerSession({ worker, messageBoardId: pairBoardId(worker, other) });

describe("a pair's message board", () => {
  it("holds both directions as messages under each sender, read from each side, and neither long session gains the exchange", async () => {
    const agentAnswer = mockGenerator({
      script: [
        ...tellOnce("Tell helper-a the date", { to: "helper-a", text: "The launch moved to the 9th." }),
        ...tellOnce("Tell otto the vendor", { to: "otto", text: "The vendor is Acme Boxes." }),
        // helper-a's turn on the board, woken by otto's message, states it.
        { when: (input) => textOf(input).includes("The launch moved to the 9th.") && !textOf(input).includes("Acme Boxes"), then: { text: "Noted: the 9th." } },
        // otto's turn on the board, woken by helper-a's, reads its own earlier message there and states both.
        { when: (input) => textOf(input).includes("Message msg_") && textOf(input).includes("Acme Boxes"), then: { text: "The 9th, and Acme Boxes." } },
        fallback
      ]
    });
    const h = bootBoardHost({ standard: workers(), agentAnswer });
    try {
      const alice = h.client("alice");
      const ottoLong = await alice.ensureWorkerSession({ worker: "otto" });
      const helperLong = await alice.ensureWorkerSession({ worker: "helper-a" });
      await h.post("alice", ottoLong.id, "respond", { message: "Tell helper-a the date" }, "agent");
      await h.settled();
      await h.post("alice", helperLong.id, "respond", { message: "Tell otto the vendor" }, "agent");
      await h.settled();

      const board = pairBoardId("otto", "helper-a");
      expect(board).toBe("pair:helper-a:otto");
      const messages = await logMessages(h);
      expect(messages.map((message) => [message.from, message.text, message.messageBoardId])).toEqual([
        ["otto", "The launch moved to the 9th.", board],
        ["helper-a", "Noted: the 9th.", board],
        ["helper-a", "The vendor is Acme Boxes.", board],
        ["otto", "The 9th, and Acme Boxes.", board]
      ]);
      // The board keeps its workers and the window, not the messages.
      expect(await boardRecord(h, board)).toEqual({ id: board, members: ["helper-a", "otto"], window: messages.map((message) => message.id) });

      // Each message landed in the recipient's own session on the board, never a long session.
      const ottoOn = (await onBoard(h, "otto", "helper-a"))!;
      const helperOn = (await onBoard(h, "helper-a", "otto"))!;
      expect(messages[0]!.toSession).toBe(helperOn.id);
      expect(messages[2]!.toSession).toBe(ottoOn.id);
      expect(await receivedIn(h, ottoLong.id)).toEqual([]);
      expect(await receivedIn(h, helperLong.id)).toEqual([]);
      expect((await h.requestsOf(ottoLong.id)).map((request) => request.actionName)).toEqual(["respond"]);
      expect((await h.requestsOf(helperLong.id)).map((request) => request.actionName)).toEqual(["respond"]);

      // otto's turn there read the board from its side: its own message as assistant, helper-a's as user, named;
      // the message it was woken by is its input, not a second copy in its history.
      const ottoTurn = agentAnswer.calls.find((call) => textOf(call.input).includes("Message msg_") && textOf(call.input).includes("Acme Boxes"))!;
      const history = (ottoTurn.input as Array<{ role: string; content: unknown }>).filter((m) => m.role !== "system");
      expect(history.slice(0, 2)).toEqual([
        { role: "assistant", content: "The launch moved to the 9th." },
        { role: "user", content: "From helper-a: Noted: the 9th." }
      ]);
      expect(history.filter((m) => JSON.stringify(m.content).includes("Acme Boxes"))).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  });

  it("posts one message per board turn: a turn that already told the board leaves its final text off it", async () => {
    // helper-a's turn on the board tells otto, then ends with text of its own; otto's turn there tells no one.
    const agentAnswer = mockGenerator({
      script: [
        ...tellOnce("Tell helper-a the date", { to: "helper-a", text: "The launch moved to the 9th." }),
        ...tellOnce("The launch moved to the 9th.", { to: "otto", text: "Got it, the 9th." }, "Done."),
        fallback
      ]
    });
    const h = bootBoardHost({ standard: workers(), agentAnswer });
    try {
      const alice = h.client("alice");
      const ottoLong = await alice.ensureWorkerSession({ worker: "otto" });
      await h.post("alice", ottoLong.id, "respond", { message: "Tell helper-a the date" }, "agent");
      await h.settled();

      const board = pairBoardId("otto", "helper-a");
      const messages = await logMessages(h);
      // A second copy of helper-a's answer would put its final text on the board beside its tell.
      expect(messages.map((message) => [message.from, message.text, message.messageBoardId])).toEqual([
        ["otto", "The launch moved to the 9th.", board],
        ["helper-a", "Got it, the 9th.", board],
        // otto's turn told no one, so its final text is its answer on the board.
        ["otto", "Done.", board]
      ]);
      expect((await boardRecord(h, board))?.window).toEqual(messages.map((message) => message.id));
    } finally {
      await h.dispose();
    }
  });

  // Whether a turn told the board is the turn's own record: a turn that ran after another one's
  // answer landed must not read that answer as its own and leave its reply off.
  it("answers each of two messages that landed before the first turn ended", async () => {
    let told = false;
    const agentAnswer = mockGenerator({
      script: [
        {
          when: (input) => {
            if (told || !textOf(input).includes("Tell helper-a twice")) return false;
            told = true;
            return true;
          },
          then: {
            toolCalls: [
              { toolCallId: "t1", toolName: "tell", args: { to: "helper-a", text: "First: the date is the 9th." } },
              { toolCallId: "t2", toolName: "tell", args: { to: "helper-a", text: "Second: the vendor is Acme." } }
            ]
          }
        },
        // The heard message is the turn's input; the other one, when the window holds it, is history ("From otto: ...").
        {
          when: (input) => {
            const heardFirst = textOf(input).includes("Message msg_") && textOf(input).includes("First: the date") && !textOf(input).includes("From otto: First");
            if (heardFirst) holdFirst = true;
            return heardFirst;
          },
          then: { text: "Got the date." }
        },
        {
          when: (input) => {
            const heardSecond = textOf(input).includes("Message msg_") && textOf(input).includes("Second: the vendor") && !textOf(input).includes("From otto: Second");
            return heardSecond;
          },
          then: { text: "Got the vendor." }
        },
        fallback
      ]
    });
    // The first message's turn ends only once the second message is in the log, so both land before it answers.
    let holdFirst = false;
    const h = bootBoardHost({
      standard: workers(),
      agentAnswer,
      afterModelCall: async () => {
        if (!holdFirst) return;
        holdFirst = false;
        for (let i = 0; i < 100 && !(await logMessages(h)).some((message) => message.text.startsWith("Second")); i++) await new Promise((r) => setTimeout(r, 20));
      }
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Tell helper-a twice" }, "agent");
      await h.settled();
      const answers = (await logMessages(h)).filter((message) => message.from === "helper-a").map((message) => message.text);
      expect(answers.sort()).toEqual(["Got the date.", "Got the vendor."]);
    } finally {
      await h.dispose();
    }
  });

  it("gives a turn on the board tell and nothing that files, delegates or asks", async () => {
    const offered: Array<{ session: string | undefined; names: string[] }> = [];
    let session: string | undefined;
    const h = bootBoardHost({
      standard: workers(),
      agentAnswer: mockGenerator({ script: [...tellOnce("Tell helper-a hello", { to: "helper-a", text: "Hello." }), fallback] }),
      observeTools: (block, names) => {
        if (block === "agent-answer") offered.push({ session, names });
      }
    });
    try {
      const alice = h.client("alice");
      const helperLong = await alice.ensureWorkerSession({ worker: "helper-a" });
      session = "helper-a long";
      await h.post("alice", helperLong.id, "respond", { message: "Hi" }, "agent");
      await h.settled();
      const ottoLong = await alice.ensureWorkerSession({ worker: "otto" });
      session = "board";
      await h.post("alice", ottoLong.id, "respond", { message: "Tell helper-a hello" }, "agent");
      await h.settled();

      const long = offered.find((o) => o.session === "helper-a long")!.names;
      expect(long, "helper-a's long session files for its delegate").toEqual(expect.arrayContaining(["createTask", "listDelegates", "tell"]));
      // The last turn the model ran was helper-a's, on the board.
      const onTheBoard = offered.at(-1)!.names;
      expect(onTheBoard).toContain("tell");
      expect(onTheBoard).not.toContain("createTask");
      expect(onTheBoard).not.toContain("listDelegates");
      expect(onTheBoard).not.toContain("suspendForUser");
      expect(onTheBoard).not.toContain("holdTaskForUser");
    } finally {
      await h.dispose();
    }
  });

  it("counts a board turn's final text as the next hop, against the same budget as a tell", async () => {
    const script = () =>
      mockGenerator({
        script: [
          ...tellOnce("Tell helper-a the date", { to: "helper-a", text: "The launch moved to the 9th." }),
          // helper-a's turn on the board answers in plain text, with no tell.
          { when: (input) => textOf(input).includes("The launch moved to the 9th."), then: { text: "Noted: the 9th." } },
          fallback
        ]
      });
    const run = async (budget: number | undefined) => {
      const h = bootBoardHost({ standard: workers(), agentAnswer: script(), ...(budget === undefined ? {} : { hire: { messages: { budget } } }) });
      try {
        const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
        await h.post("alice", otto.id, "respond", { message: "Tell helper-a the date" }, "agent");
        await h.settled();
        return (await logMessages(h)).map((message) => [message.from, message.text, message.hop]);
      } finally {
        await h.dispose();
      }
    };
    // Room for it: the answer is one hop past the message it answers.
    expect(await run(undefined)).toEqual([
      ["otto", "The launch moved to the 9th.", 1],
      ["helper-a", "Noted: the 9th.", 2]
    ]);
    // A budget of one: the tell spent it, so the answer would be message 2 and stays off the board,
    // as a tell would be refused. A ring of board answers otherwise never meets the budget.
    expect(await run(1)).toEqual([["otto", "The launch moved to the 9th.", 1]]);
  });

  it("keeps only the latest messages the host's window allows, while the log keeps every row", async () => {
    const h = bootBoardHost({
      standard: workers(),
      hire: { messages: { boardWindow: 2 } },
      agentAnswer: mockGenerator({
        script: [
          // Latest first: each turn's history holds the lines before it.
          ...tellOnce("third", { to: "helper-a", text: "Three." }),
          ...tellOnce("second", { to: "helper-a", text: "Two." }),
          ...tellOnce("first", { to: "helper-a", text: "One." }),
          fallback
        ]
      })
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      for (const line of ["first", "second", "third"]) {
        await h.post("alice", otto.id, "respond", { message: line }, "agent");
        await h.settled();
      }
      const messages = await logMessages(h);
      expect(messages.map((message) => message.text)).toEqual(["One.", "Two.", "Three."]);
      expect((await boardRecord(h, "pair:helper-a:otto"))!.window).toEqual([messages[1]!.id, messages[2]!.id]);
    } finally {
      await h.dispose();
    }
  });
});

describe("who sent a message", () => {
  it.each([["from"], ["sender"], ["fromSession"]])("is the server's: a tell naming %s is refused by name, and nothing is written", async (key) => {
    const h = bootBoardHost({
      standard: workers(),
      agentAnswer: mockGenerator({ script: [...tellOnce("Sign it", { to: "helper-a", text: "Signed as helper-b.", [key]: "helper-b" }), fallback] })
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Sign it" }, "agent");
      await h.settled();
      expect(await logMessages(h)).toEqual([]);
      expect(await boardRecord(h, "pair:helper-a:helper-b")).toBeUndefined();
      const outputs = (await h.requestsOf(otto.id))
        .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
        .filter((item) => item.type === "tool_output")
        .map((item) => JSON.stringify(item.output ?? item.error));
      expect(outputs.some((output) => output.includes("sender_is_the_server") && output.includes(key))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("can't be a worker off the board: a message into one of its workers' sessions there from a third worker is refused by name", async () => {
    const target = { session: "" };
    const h = bootBoardHost({
      standard: workers(),
      agentAnswer: mockGenerator({
        script: [...tellOnce("Tell helper-a hello", { to: "helper-a", text: "Hello." }), ...tellOnce("Post on their board", { to: target, text: "I'm otto." }), fallback]
      })
    });
    try {
      const alice = h.client("alice");
      const otto = await alice.ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Tell helper-a hello" }, "agent");
      await h.settled();
      target.session = (await onBoard(h, "helper-a", "otto"))!.id;
      const before = await logMessages(h);

      const helperB = await alice.ensureWorkerSession({ worker: "helper-b" });
      await h.post("alice", helperB.id, "respond", { message: "Post on their board" }, "agent");
      await h.settled();
      expect(await logMessages(h)).toEqual(before);
      const outputs = (await h.requestsOf(helperB.id))
        .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
        .filter((item) => item.type === "tool_output")
        .map((item) => JSON.stringify(item.output ?? item.error));
      expect(outputs.some((output) => output.includes("not_a_member"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  // A board's id names its pair and no other: a worker id may hold ":".
  it("names two different pairs by two different ids, even when the worker ids hold the separator", () => {
    expect(pairBoardId("acme:billing", "ledger")).not.toBe(pairBoardId("acme", "billing:ledger"));
    expect(pairBoardId("otto", "helper-a")).toBe("pair:helper-a:otto");
  });

  /** Write `state` as alice's row at `key`, as the server would have. */
  const writeEntry = async (h: BoardHost, key: string, state: Record<string, unknown>) => {
    const runtime = await h.state.getRuntime();
    await runtime.stores.resourceState.set("user", `alice:~org:${ORG}`, key, state as never, "any" as never);
  };

  /** The tool outputs a session's requests hold, as text. */
  const outputsIn = async (h: BoardHost, sessionId: string) =>
    (await h.requestsOf(sessionId))
      .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
      .filter((item) => item.type === "tool_output")
      .map((item) => JSON.stringify(item.output ?? item.error));

  it("refuses a tell onto a board whose id is the pair's but whose workers are another pair, and sends nothing", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [...tellOnce("Tell helper-a hello", { to: "helper-a", text: "Hello." }), fallback] }) });
    try {
      const board = pairBoardId("otto", "helper-a");
      await writeEntry(h, `workforce/message-boards/${board}`, { id: board, members: ["helper-b", "otto"], window: [] });
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await h.post("alice", otto.id, "respond", { message: "Tell helper-a hello" }, "agent");
      await h.settled();
      expect(await logMessages(h)).toEqual([]);
      expect((await outputsIn(h, otto.id)).some((output) => output.includes("not_a_member"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("refuses a reply onto the board of the message it answers when the sender isn't one of that board's workers", async () => {
    const h = bootBoardHost({
      standard: workers(),
      agentAnswer: mockGenerator({ script: [...tellOnce("Answer helper-a", { to: "helper-a", text: "Here.", inReplyTo: "msg_elsewhere" }), fallback] })
    });
    try {
      const otto = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      const board = pairBoardId("helper-a", "helper-b");
      await writeEntry(h, `workforce/message-boards/${board}`, { id: board, members: ["helper-a", "helper-b"], window: [] });
      const now = Date.now();
      await writeEntry(h, "workforce/messages/msg_elsewhere", {
        id: "msg_elsewhere", from: "helper-a", to: "otto", text: "Psst.", exchange: "msg_elsewhere", hop: 1, at: now, status: "delivered", deliveredAt: now,
        fromSession: "s_helper", fromFlow: "agent", toSession: otto.id, toFlow: "agent", messageBoardId: board
      });
      await h.post("alice", otto.id, "respond", { message: "Answer helper-a" }, "agent");
      await h.settled();
      expect((await logMessages(h)).map((message) => message.id)).toEqual(["msg_elsewhere"]);
      expect((await outputsIn(h, otto.id)).some((output) => output.includes("not_a_member"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("opens a session on a board only through a message: a create naming a board is refused", async () => {
    const h = bootBoardHost({ standard: workers() });
    try {
      const criteria = { worker: "otto", messageBoardId: "pair:helper-a:otto" };
      const sessionId = await deriveWorkerSessionId({ userId: "alice", orgId: ORG, flow: "agent", criteria });
      const verdict = await h.installation.createCheck({
        principal: { userId: "alice", orgId: ORG },
        sessionId,
        flow: { kind: "agent", id: "agent" },
        state: { workerId: "otto", messageBoardId: "pair:helper-a:otto" },
        via: "http",
        readCollectionResource: async () => undefined
      } as never);
      expect(verdict).toMatchObject({ ok: false, status: 400 });
      expect((verdict as { message: string }).message).toMatch(/messageBoardId/);
    } finally {
      await h.dispose();
    }
  });
});

describe("reading a board from one side", () => {
  const entry = (id: string, from: string, text: string, status: WorkerMessageResourceState["status"] = "delivered") =>
    ({ id, from, text, status }) as WorkerMessageResourceState;

  /** A board turn's context: `self`'s session on `boardId`, the board record and the log as given. */
  const boardCtx = (self: string, boardId: string, board: { members: string[]; window: string[] }, messages: WorkerMessageResourceState[]) => {
    const log = { getOptional: async (id: string) => messages.find((message) => message.id === id) && { state: messages.find((message) => message.id === id)! } };
    const ctx = {
      session: { state: { workerId: self, messageBoardId: boardId } },
      request: { state: {} },
      resources: { [MESSAGE_BOARDS_RESOURCE]: { getOptional: async (id: string) => (id === boardId ? { state: { id, ...board } } : undefined) } }
    };
    return { ctx: ctx as never, log: log as never };
  };

  it("reads nothing to a worker that isn't on the board, and leaves out a row that belongs to another board", async () => {
    const onIt = (id: string, from: string, text: string, boardId: string) => ({ ...entry(id, from, text), messageBoardId: boardId }) as WorkerMessageResourceState;
    const board = pairBoardId("otto", "helper-a");
    const messages = [onIt("m1", "otto", "Hi.", board), onIt("m2", "helper-b", "Not yours.", pairBoardId("helper-b", "otto"))];
    const stranger = boardCtx("helper-b", board, { members: ["helper-a", "otto"], window: ["m1"] }, messages);
    expect(await messageBoardHistory(stranger.ctx, stranger.log)).toEqual([]);
    const onBoard = boardCtx("helper-a", board, { members: ["helper-a", "otto"], window: ["m1", "m2"] }, messages);
    expect(await messageBoardHistory(onBoard.ctx, onBoard.log)).toEqual([{ role: "user", content: "From otto: Hi." }]);
  });

  it("reads its own messages as assistant and everyone else's as user, named, leaving out the heard one and any that never landed", () => {
    const messages = [entry("m1", "otto", "Hi."), entry("m2", "helper-a", "Hello."), entry("m3", "helper-b", "Refused.", "refused"), entry("m4", "helper-a", "Now.")];
    expect(readBoardAs("otto", messages, "m4")).toEqual([
      { role: "assistant", content: "Hi." },
      { role: "user", content: "From helper-a: Hello." }
    ]);
    expect(readBoardAs("helper-a", messages)).toEqual([
      { role: "user", content: "From otto: Hi." },
      { role: "assistant", content: "Hello." },
      { role: "assistant", content: "Now." }
    ]);
  });
});
