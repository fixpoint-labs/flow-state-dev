/**
 * The worker sessions view (FIX-2158's rule; FIX-2725 moved it from the
 * client's `listWorkerSessions` onto the roster flow's view) and the session
 * turns view. Real engine; the caller is a verified user. Reads the view and
 * where a request ran, never a stored key, and seeds nothing by hand.
 */
import { describe, expect, it, vi } from "vitest";
import { pairBoardId } from "../src/messages/message-board";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { MESSAGE_RECEIVED_ENTRY } from "../src/messages/keys";
import { boardWorkers, bootBoardHost, messageOf, type BoardHost } from "./conversation-board-harness";
import { sessionTurnsViewRef, workerSessionsViewRef } from "../src/workers/session-views-ref";
import { TURN_ACTIONS } from "../src/workers/turn-actions";
import { RESPOND_ACTION } from "../src/worker-door";

/** A scripted model input as text, with its escapes dropped. */
const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

const fallback: MockGeneratorScriptEntry = { when: () => true, then: { text: "" } };

/** The board's workers, and an agent worker that messages otto when asked to. */
function workers(): WorkerManifest[] {
  return [...boardWorkers(), { id: "helper-a", declared: { description: "Passes things on." }, body: "You help.", skills: [] }];
}

/** helper-a's first turn asked to "tell otto" messages otto once. */
function tellsOtto(): MockGeneratorScriptEntry[] {
  let sent = false;
  return [
    {
      when: (input: unknown) => {
        if (sent || !textOf(input).includes("Tell otto hello")) return false;
        sent = true;
        return true;
      },
      then: { toolCalls: [{ toolCallId: "tell-otto", toolName: "tell", args: { to: "otto", text: "Hello otto." } }] }
    },
    fallback
  ];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A session with `worker` on the agent flow, created by `userId` at a random id. */
async function open(h: BoardHost, userId: string, worker = "otto"): Promise<string> {
  const created = await h.create(userId, "agent", { state: { workerId: worker } });
  if (created.status !== 201) throw new Error(`creating ${worker}'s session failed: ${JSON.stringify(created.body)}`);
  return created.body.session!.id;
}

/** Run one turn in `sessionId` and wait for it, so the session's latest activity is now. */
async function use(h: BoardHost, userId: string, sessionId: string): Promise<void> {
  await sleep(5);
  await h.post(userId, sessionId, "respond", { message: "Hi." }, "agent");
  await h.settled();
}

describe("a user's conversations with one worker", () => {
  it("no-create · lists a session opened at a random id before the first ensure, marks none default, and creates nothing", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const alice = h.client("alice");
      const random = await open(h, "alice");
      const listed = await h.workerSessions("alice", "otto");
      expect(listed.map((entry) => [entry.id, entry.isDefault])).toEqual([[random, false]]);
      // Q2: no title yet reads "Untitled", never a guess from its words.
      expect(listed[0]?.title).toBe("Untitled");
      expect(listed[0]?.state).toEqual({ workerId: "otto" });
      expect(await alice.findWorkerSession({ worker: "otto" })).toBeUndefined();
    } finally {
      await h.dispose();
    }
  });

  it("three-sessions · lists the default conversation first and marked, then the others by latest activity", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const alice = h.client("alice");
      const main = await alice.ensureWorkerSession({ worker: "otto" });
      const first = await open(h, "alice");
      const second = await open(h, "alice");
      // The first-created one is used last, so a creation-order list fails;
      // both are used after the default, so a plain activity order fails too.
      await use(h, "alice", main.id);
      await use(h, "alice", second);
      await use(h, "alice", first);
      const listed = await h.workerSessions("alice", "otto");
      expect(listed.map((entry) => [entry.id, entry.isDefault])).toEqual([
        [main.id, true],
        [first, false],
        [second, false]
      ]);
      expect((await alice.findWorkerSession({ worker: "otto" }))?.id).toBe(main.id);
    } finally {
      await h.dispose();
    }
  });

  it("own-only · another user on the same worker id gets only their own session", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await open(h, "alice");
      const bobs = await open(h, "bob");
      expect((await h.workerSessions("bob", "otto")).map((entry) => entry.id)).toEqual([bobs]);
      expect(await h.workerSessions("alice", "otto")).toHaveLength(2);
    } finally {
      await h.dispose();
    }
  });

  it("no-task-runs · leaves out the session a task handed to the worker runs in", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const alice = h.client("alice");
      const main = await alice.ensureWorkerSession({ worker: "otto" });
      const front = await h.conversation("alice", "front");
      const filed = await h.act("alice", front, "createTask_tasks", { goal: "Check the logs", assignee: "otto" });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      const taskId = (filed.output as { taskId: string }).taskId;
      await h.settled();
      const run = await alice.findWorkerSession({ worker: "otto", taskId, filingSessionId: await h.filingOf("alice", front) });
      expect(run, "the task ran in its own session").toBeDefined();
      const listed = (await h.workerSessions("alice", "otto")).map((entry) => entry.id);
      expect(listed).toEqual([main.id]);
      expect(listed).not.toContain(run!.id);
    } finally {
      await h.dispose();
    }
  });

  it("default-behind-100 · lists the default first and marked though 100 newer conversations fill a page", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const main = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      for (let at = 0; at < 100; at += 1) {
        await sleep(1);
        await open(h, "alice");
      }
      // FIX-2754: the default is read by id, so finding it reads no page past the first.
      const store = (await h.state.getRuntime()).stores.session;
      const reads = vi.spyOn(store, "list");
      const listed = await h.workerSessions("alice", "otto");
      expect(listed[0] && [listed[0].id, listed[0].isDefault]).toEqual([main.id, true]);
      expect(listed).toHaveLength(100);
      expect(listed.filter((entry) => entry.isDefault)).toHaveLength(1);
      const pages = reads.mock.calls.filter(([options]) => options?.state?.workerId === "otto").map(([options]) => options?.offset ?? 0);
      expect(pages).toEqual([0]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-3318: by name, a message goes on the pair's message board, in the worker's own session there.
  it("message-on-board · a message another worker addresses to the worker lands in its session on their board, which the list leaves out", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: tellsOtto() }) });
    try {
      const alice = h.client("alice");
      const main = await alice.ensureWorkerSession({ worker: "otto" });
      const first = await open(h, "alice");
      const second = await open(h, "alice");
      await use(h, "alice", first);
      await use(h, "alice", second);
      const helper = await open(h, "alice", "helper-a");
      await h.post("alice", helper, "respond", { message: "Tell otto hello" }, "agent");
      await h.settled();
      const received = (await (await h.state.getRuntime()).stores.request.list({})).filter(
        (request) => request.actionName === MESSAGE_RECEIVED_ENTRY
      );
      const onBoard = (await alice.findWorkerSession({ worker: "otto", messageBoardId: pairBoardId("otto", "helper-a") }))!;
      expect(received.map((request) => request.sessionId)).toEqual([onBoard.id]);
      const listed = await h.workerSessions("alice", "otto");
      expect([listed[0]?.id, listed[0]?.isDefault]).toEqual([main.id, true]);
      expect(listed.map((entry) => entry.id), "the board session is not one of the user's conversations").not.toContain(onBoard.id);
    } finally {
      await h.dispose();
    }
  });

  it("throws when the worker isn't on the user's roster", async () => {
    const h = bootBoardHost({ standard: workers() });
    try {
      await expect(h.workerSessions("alice", "nobody")).rejects.toThrow();
    } finally {
      await h.dispose();
    }
  });

  it("closed · a session the user closed stays listed, marked closed, after its words and until they write in it again", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const alice = h.client("alice");
      const main = await alice.ensureWorkerSession({ worker: "otto" });
      const { id } = await alice.startSession("otto");
      await alice.send(id, "Hi.");
      await h.settled();
      const marks = async () => Object.fromEntries((await h.workerSessions("alice", "otto")).map((entry) => [entry.id, entry.closed]));
      expect(await marks()).toEqual({ [main.id]: false, [id]: false });
      await alice.closeSession(id);
      expect(await marks()).toEqual({ [main.id]: false, [id]: true });
      expect(await h.messages(id), "its words are still there").not.toHaveLength(0);
      await alice.send(id, "One more thing.");
      await h.settled();
      expect(await marks()).toEqual({ [main.id]: false, [id]: false });
    } finally {
      await h.dispose();
    }
  });

  it("closed-title · closing and opening a session again leaves its title and an app's own metadata", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const alice = h.client("alice");
      const { id } = await alice.startSession("otto");
      await h.fsd("alice").sessions.updateMetadata(id, { title: "Pricing page", metadata: { colour: "blue" } });
      await alice.closeSession(id);
      await alice.send(id, "Hi.");
      await h.settled();
      expect((await h.workerSessions("alice", "otto")).map((entry) => entry.title)).toEqual(["Pricing page"]);
      expect((await h.fsd("alice").sessions.get(id)).metadata).toMatchObject({ colour: "blue" });
    } finally {
      await h.dispose();
    }
  });

  it("main-never-closed · the default conversation is listed open whatever its metadata says, so messages sent to it have somewhere to show", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const alice = h.client("alice");
      const main = await alice.ensureWorkerSession({ worker: "otto" });
      await alice.closeSession(main.id);
      expect((await h.workerSessions("alice", "otto")).map((entry) => [entry.id, entry.closed])).toEqual([[main.id, false]]);
    } finally {
      await h.dispose();
    }
  });

  it("close-own-only · another user can't close the session", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const { id } = await h.client("alice").startSession("otto");
      await expect(h.client("bob").closeSession(id)).rejects.toThrow();
      expect((await h.workerSessions("alice", "otto")).map((entry) => entry.closed)).toEqual([false]);
    } finally {
      await h.dispose();
    }
  });

  it("hears · the list hears the user's sessions and each one's turns, and no board or streamed item", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const lead = await h.conversation("alice", "lead");
      const answer = await h.fsd("alice").view(workerSessionsViewRef(), { worker: "lead" });
      expect(answer.value.map((entry) => entry.id)).toEqual([lead]);
      // A close, a title and a new session are written whole, which the user topic's `run` tells.
      expect(answer.hears.find((hearing) => hearing.topic.scope === "user" && hearing.topic.resource === undefined)?.kinds).toContain("run");
      expect(answer.hears).toContainEqual({ topic: { scope: "session", id: lead }, kinds: ["request", "state"] });
      expect(answer.hears.flatMap((hearing) => hearing.kinds)).not.toContain("items");
      // Boards are the inbox view's: one read per listed session would cost a hundred.
      expect(answer.hears.some((hearing) => hearing.topic.resource?.includes("/tasks/") === true)).toBe(false);
    } finally {
      await h.dispose();
    }
  });
});

describe("a session's turns", () => {
  it("turns · answers each turn's status, oldest first, and only turn actions", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const main = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await use(h, "alice", main.id);
      await use(h, "alice", main.id);
      const { value } = await h.fsd("alice").view(sessionTurnsViewRef(), { sessionId: main.id });
      expect(value.map((turn) => [turn.action, turn.status])).toEqual([
        [RESPOND_ACTION, "completed"],
        [RESPOND_ACTION, "completed"]
      ]);
      expect(value[0]!.startedAt).toBeLessThanOrEqual(value[1]!.startedAt);
      // When each ended: a completed turn's end is its completion.
      expect(value.map((turn) => turn.endedAt)).toEqual(value.map((turn) => turn.completedAt));
      expect(value.every((turn) => TURN_ACTIONS.includes(turn.action))).toBe(true);
      // Another user's session answers nothing.
      expect((await h.fsd("bob").view(sessionTurnsViewRef(), { sessionId: main.id })).value).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  // FIX-2771: an app's idle age is its last turn's, never the session's updatedAt, which a board pass moves.
  it("dispatch-not-a-turn · a board dispatch moves the session's updatedAt but adds no turn, so the last turn holds", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const lead = await h.conversation("alice", "lead");
      await h.post("alice", lead, "respond", { message: "Hi." }, "coordinator");
      await h.settled();
      const before = (await h.fsd("alice").view(sessionTurnsViewRef(), { sessionId: lead })).value;
      const movedFrom = (await h.session(lead)).updatedAt;
      expect(before.map((turn) => turn.action)).toEqual([RESPOND_ACTION]);
      await sleep(5);
      // A slow task: the board's pass runs in the conversation, and the task is still running when the turns are read.
      const filed = await h.act("alice", lead, "createTask_tasks", { goal: "Check the logs [slow:1000]", assignee: "eng.tasker" });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      const dispatched = async () => (await h.requestsOf(lead)).some((request) => request.actionName === "dispatch" && request.status === "completed");
      for (let i = 0; i < 200 && !(await dispatched()); i++) await sleep(10);
      expect(await dispatched()).toBe(true);
      expect((await h.session(lead)).updatedAt).toBeGreaterThan(movedFrom);
      const after = (await h.fsd("alice").view(sessionTurnsViewRef(), { sessionId: lead })).value;
      expect(after).toEqual(before);
      await h.settled();
    } finally {
      await h.dispose();
    }
  }, 20_000);

  it("history-start · names where a turn's history window began once earlier turns left it, and null while none had", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [fallback] }) });
    try {
      const main = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      // The worker reads 50 past turns: the 52nd turn is the first with one out of view, and reads from the second on.
      for (let n = 0; n < 52; n++) {
        await h.post("alice", main.id, "respond", { message: `Line ${n}.` }, "agent");
        await h.settled();
      }
      const second = (await h.requestsOf(main.id))[1]!.id;
      const { value } = await h.fsd("alice").view(sessionTurnsViewRef(), { sessionId: main.id });
      expect(value.at(-1)!.historyStart).toEqual({ requestId: second });
      expect(value.slice(0, -1).every((turn) => turn.historyStart === null)).toBe(true);
    } finally {
      await h.dispose();
    }
  }, 30_000);

  // FIX-2848 D3: a screen offers Retry from this, never from its own copy of the retry route's sources.
  it("retryable · a turn the user started is one the engine runs again; a turn another worker's message started is not", async () => {
    const h = bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: tellsOtto() }) });
    try {
      const main = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      await use(h, "alice", main.id);
      const helper = await open(h, "alice", "helper-a");
      await h.post("alice", helper, "respond", { message: "Tell otto hello" }, "agent");
      await h.settled();
      const { value } = await h.fsd("alice").view(sessionTurnsViewRef(), { sessionId: main.id });
      expect(value.map((turn) => [turn.action, turn.source, turn.retryable])).toEqual([[RESPOND_ACTION, "http", true]]);
      // The message's turn ran in otto's session on the board it shares with helper-a (FIX-3318).
      const onBoard = (await h.client("alice").findWorkerSession({ worker: "otto", messageBoardId: pairBoardId("otto", "helper-a") }))!;
      const board = await h.fsd("alice").view(sessionTurnsViewRef(), { sessionId: onBoard.id });
      expect(board.value.map((turn) => [turn.action, turn.source, turn.retryable])).toEqual([[MESSAGE_RECEIVED_ENTRY, "internal", false]]);
    } finally {
      await h.dispose();
    }
  });

  it("turn-set · names the four entries that run a session's turn", () => {
    expect([...TURN_ACTIONS].sort()).toEqual(["onMessageReceived", "onTaskSettled", "respond", "routeOn"]);
  });
});
