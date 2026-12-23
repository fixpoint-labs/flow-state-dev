/**
 * Workgroups (FIX-3311): a workstream's workers talk on one message board of
 * their own, each in a session of its own for it. An act opens it naming the
 * owner's workers and starts the work with a task whose `target` names it;
 * inside it a tell or `askSession` to another worker in it goes on its board,
 * a turn may ask unless it answers a waited question, and a task for one of
 * them runs in the assignee's session there. None of their long sessions
 * gains any of it.
 *
 * Read from the store (the message log, the board record, the tasks and
 * each session's requests), never from a tool's return alone.
 */
import { describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { defineFlow, sequencer } from "@flow-state-dev/core";
import { createInProcessFetch } from "@flow-state-dev/engine";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import { z } from "zod";
import { openWorkgroup, type WorkerManifest } from "../src";
import { createWorkforceClient } from "../src/workers/client";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { pairBoardId, workgroupBoardId } from "../src/messages/message-board";
import type { WorkerMessageResourceState } from "../src/messages/log-row";
import { boardWorkers, bootBoardHost, ORG, type BoardHost } from "./conversation-board-harness";

const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");
const IN_GROUP = ["helper-a", "otto", "helper-b"];
/** The workstream's session, and so its workgroup's board. */
const WS = "ws-launch";
const BOARD = workgroupBoardId(WS);

/** The board workers, an opener whose delegates are the three in the workgroup, and those three; helper-a files on helper-b. */
function workers(): WorkerManifest[] {
  const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared, body: "You help.", skills: [] });
  return [
    ...boardWorkers(),
    worker("opener", { description: "Starts the work.", delegates: IN_GROUP }),
    worker("helper-a", { description: "Knows colours.", delegates: ["helper-b"] }),
    worker("helper-b", { description: "Knows numbers." })
  ];
}

/** The "workstream": an act that opens the workgroup, its work started with a task for helper-a; and one that opens it again with other workers. */
function workstreamFlow(group = IN_GROUP, filer = "opener"): FlowInstance {
  const start = { filer, assignee: "helper-a", goal: "KICKOFF: tell otto the colour" };
  const act = sequencer({ name: "act", inputSchema: z.object({}).passthrough() }).step(openWorkgroup({ members: group, start }));
  const reopen = sequencer({ name: "reopen", inputSchema: z.object({}).passthrough() }).step(openWorkgroup({ members: ["helper-a", "helper-b"], start }));
  return defineFlow({ kind: "ws", actions: { open: { block: act }, reopen: { block: reopen } } } as never)() as unknown as FlowInstance;
}

/** Every message row in alice's log, oldest first. */
async function logMessages(h: BoardHost): Promise<WorkerMessageResourceState[]> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", ""));
  return Object.values(entries)
    .map((value) => value.state as WorkerMessageResourceState)
    .sort((a, b) => a.at - b.at);
}

async function boardRecord(h: BoardHost, id: string) {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/message-boards/");
  return Object.values(entries)
    .map((value) => value.state as { id: string; members: string[]; window: string[] })
    .find((board) => board.id === id);
}

/** A tool call the first time a model input mentions `marker`, and `after` once it has. */
function onceOn(marker: string, toolCalls: Array<{ toolName: string; args: Record<string, unknown> }>, after: string): MockGeneratorScriptEntry[] {
  let called = false;
  return [
    { when: (input: unknown) => called && textOf(input).includes(marker), then: { text: after } },
    {
      when: (input: unknown) => {
        if (called || !textOf(input).includes(marker)) return false;
        called = true;
        return true;
      },
      then: { toolCalls: toolCalls.map((call, i) => ({ toolCallId: `call-${marker}-${i}`, ...call })) }
    }
  ];
}

async function bootWithWorkstream(script: MockGeneratorScriptEntry[], group = IN_GROUP, filer = "opener") {
  const tools: string[][] = [];
  const h = bootBoardHost({
    durable: true,
    standard: workers(),
    agentAnswer: mockGenerator({ script: [...script, { when: () => true, then: { text: "" } }] }),
    plainFlows: { ws: workstreamFlow(group, filer) },
    observeTools: (_block: string | undefined, names: string[]) => void tools.push(names)
  });
  await h.state.getRouter();
  const created = await h.create("alice", "ws", { sessionId: WS });
  if (created.body.session?.id !== WS) throw new Error(`the workstream session wasn't created: ${JSON.stringify(created.body)}`);
  return { h, ws: WS, tools };
}

describe("a workgroup", { timeout: 40_000 }, () => {
  it("talks on its own board: a tell, a question from a worker's workgroup session and its answer, and a task for one of them run there; no long session gains any of it", async () => {
    const { h, ws } = await bootWithWorkstream([
      // helper-a's task, in its workgroup session: tell otto, and file helper-b a task naming the workgroup.
      ...onceOn(
        "KICKOFF",
        [
          { toolName: "tell", args: { to: "otto", text: "The colour is teal." } },
          { toolName: "createTask", args: { goal: "CHECK: confirm the colour", assignee: "helper-b", target: BOARD } }
        ],
        "Kicked off."
      ),
      // helper-b answers the question its sender waits on.
      { when: (input) => textOf(input).includes("is waiting for your answer"), then: { text: "The number is 7." } },
      // otto, woken by the tell in its workgroup session, puts a question to helper-b.
      ...onceOn("The colour is teal.", [{ toolName: "askSession", args: { to: "helper-b", prompt: "QUESTION: which number?" } }], "Teal, and 7."),
      { when: (input) => textOf(input).includes("CHECK: confirm the colour"), then: { text: "Teal confirmed." } }
    ]);
    try {
      const board = BOARD;
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      // A task's ending reaches a filer in another workgroup session by the filer's wake, due 2s on.
      for (const until = Date.now() + 15_000; Date.now() < until; ) {
        if ((await h.rows("alice")).every((task) => task.status === "done")) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      await h.settled(30_000);

      // One board, its three workers fixed at open.
      expect(await boardRecord(h, board)).toMatchObject({ id: board, members: ["helper-a", "helper-b", "otto"] });

      const alice = h.client("alice");
      const on = async (worker: string) => (await alice.findWorkerSession({ worker, messageBoardId: board }))!;
      const [aOn, ottoOn, bOn] = [await on("helper-a"), await on("otto"), await on("helper-b")];

      const messages = await logMessages(h);
      const tell = messages.find((m) => m.text === "The colour is teal.");
      const ask = messages.find((m) => m.text === "QUESTION: which number?");
      const answer = messages.find((m) => m.text === "The number is 7.");
      expect(tell).toMatchObject({ from: "helper-a", to: "otto", messageBoardId: board, toSession: ottoOn.id });
      // The question went from otto's workgroup session, which a tell started, onto the workgroup's board.
      expect(ask).toMatchObject({ from: "otto", to: "helper-b", messageBoardId: board, fromSession: ottoOn.id, toSession: bOn.id });
      expect(ask?.deadlineAt).toBeDefined();
      expect(answer).toMatchObject({ from: "helper-b", to: "otto", messageBoardId: board, inReplyTo: ask?.id });
      // Nothing between them went on a pair's board.
      expect(messages.filter((m) => m.messageBoardId !== board)).toEqual([]);
      expect(await boardRecord(h, pairBoardId("helper-a", "otto"))).toBeUndefined();

      // The task for helper-b names the workgroup, and ran in helper-b's session there.
      const tasks = await h.rows("alice");
      const check = tasks.find((task) => task.goal === "CHECK: confirm the colour");
      expect(check).toMatchObject({ assignee: "helper-b", target: board, targetSessionId: bOn.id, status: "done" });
      expect(check?.partition).toBe(aOn.id);
      expect((await h.requestsOf(bOn.id)).map((r) => r.actionName)).toContain("onTaskReceived");
      const kickoff = tasks.find((task) => task.goal === "KICKOFF: tell otto the colour");
      // The work the act started ran in helper-a's workgroup session, and ended once its piece did.
      expect(kickoff).toMatchObject({ assignee: "helper-a", target: board, targetSessionId: aOn.id, status: "done" });

      // None of their long sessions gains a turn or a message.
      for (const worker of IN_GROUP) {
        const long = await alice.findWorkerSession({ worker });
        if (long !== undefined) expect(await h.requestsOf(long.id)).toEqual([]);
      }
      // The worker sessions view lists no workgroup session.
      for (const [worker, session] of [["helper-a", aOn], ["otto", ottoOn], ["helper-b", bOn]] as const) {
        const listed = (await h.workerSessions("alice", worker)) as Array<{ id: string }>;
        expect(listed.some((entry) => entry.id === session.id)).toBe(false);
      }
    } finally {
      await h.dispose();
    }
  });

  it("leaves a turn answering a waited question with no tool that asks, tells or files", async () => {
    const { h, ws, tools } = await bootWithWorkstream([
      ...onceOn("KICKOFF", [{ toolName: "askSession", args: { to: "helper-b", prompt: "QUESTION: which number?" } }], "Asked."),
      { when: (input) => textOf(input).includes("is waiting for your answer"), then: { text: "The number is 7." } }
    ]);
    try {
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      const answer = (await logMessages(h)).find((m) => m.text === "The number is 7.");
      expect(answer).toMatchObject({ from: "helper-b", messageBoardId: workgroupBoardId(ws) });
      // The asking turn, a task's in helper-a's workgroup session, was offered askSession and the task tools.
      expect(tools.some((names) => names.includes("askSession") && names.includes("createTask"))).toBe(true);
      // helper-b's answering turn was offered none of them.
      expect(tools.some((names) => !names.includes("askSession") && !names.includes("tell") && !names.includes("createTask"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });
});

describe("opening a workgroup", { timeout: 40_000 }, () => {
  it("refuses a name that isn't a worker on the user's roster, by name, and opens and files nothing", async () => {
    const { h, ws } = await bootWithWorkstream([], ["helper-a", "nobody"]);
    try {
      await h.post("alice", ws, "open", {}, "ws");
      const requests = await h.settled();
      const refused = requests.find((r) => r.actionName === "openWorkgroup");
      expect(JSON.stringify(refused)).toMatch(/not_a_worker: \\"nobody\\" isn't a worker on your roster/);
      expect(await boardRecord(h, BOARD)).toBeUndefined();
      expect(await h.rows("alice")).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  it("keeps who is in it fixed: a repeat open reaches the same board and files nothing more, and one naming others is refused", async () => {
    const { h, ws } = await bootWithWorkstream([]);
    try {
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      expect((await h.rows("alice")).filter((task) => task.goal.startsWith("KICKOFF"))).toHaveLength(1);
      await h.post("alice", ws, "reopen", {}, "ws");
      const requests = await h.settled(30_000);
      expect(JSON.stringify(requests.filter((r) => r.actionName === "openWorkgroup"))).toMatch(/members_fixed: workgroup/);
      expect(await boardRecord(h, BOARD)).toMatchObject({ members: ["helper-a", "helper-b", "otto"] });
    } finally {
      await h.dispose();
    }
  });

  it("refuses a task naming it for a worker who isn't in it, and a target that names no workgroup", async () => {
    const { h, ws } = await bootWithWorkstream([], ["helper-a", "otto"]);
    try {
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      const conv = (await h.client("alice").ensureWorkerSession({ worker: "opener" })).id;
      const outside = await h.act("alice", conv, "createTask_tasks", { goal: "x", assignee: "helper-b", target: BOARD }, "agent");
      expect(JSON.stringify(outside.output ?? outside.error)).toMatch(/not_a_member: a task for workgroup/);
      const nowhere = await h.act("alice", conv, "createTask_tasks", { goal: "x", assignee: "otto", target: "ws-billing" }, "agent");
      expect(JSON.stringify(nowhere.output ?? nowhere.error)).toMatch(/target_unavailable: target \\"ws-billing\\" names no workgroup/);
      expect((await h.rows("alice")).map((task) => task.goal)).toEqual(["KICKOFF: tell otto the colour"]);
    } finally {
      await h.dispose();
    }
  });

  it("refuses another user, and alice in another org, a target naming alice's workgroup as it refuses an unknown id, and changes nothing of alice's", async () => {
    const { h, ws } = await bootWithWorkstream([], ["helper-a", "otto"]);
    try {
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      const runtime = await h.state.getRuntime();
      const aliceSessions = async () => (await runtime.stores.session.list({ userId: "alice", orgId: ORG, parentage: "all" } as never)).map((s: { id: string }) => s.id).sort();
      const before = { board: await boardRecord(h, BOARD), rows: await h.rows("alice"), sessions: await aliceSessions() };
      const inProcess = createInProcessFetch(h.state);
      const inOrg = (userId: string, orgId: string) =>
        createWorkforceClient(
          createClient({
            userId,
            fetcher: (input, init) => {
              const headers = new Headers(init?.headers);
              headers.set("x-user", userId);
              headers.set("x-org", orgId);
              return inProcess(input, { ...init, headers });
            }
          })
        );
      for (const [userId, orgId] of [["bob", ORG], ["alice", "globex"]] as const) {
        const conv = (await inOrg(userId, orgId).ensureWorkerSession({ worker: "opener" })).id;
        const file = (target: string) => h.act(userId, conv, "createTask_tasks", { goal: "x", assignee: "otto", target }, "agent", orgId);
        const said = async (target: string) => {
          const result = await file(target);
          return JSON.stringify(result.output ?? result.error).replaceAll(target, "<id>");
        };
        const unknown = await said("ws-billing");
        expect(unknown).toMatch(/target_unavailable: target \\"<id>\\" names no workgroup/);
        expect(await said(BOARD)).toBe(unknown);
      }
      expect({ board: await boardRecord(h, BOARD), rows: await h.rows("alice"), sessions: await aliceSessions() }).toEqual(before);
    } finally {
      await h.dispose();
    }
  });

  it("files its first task on a later open when the first open's filing failed, and only once", async () => {
    // The filer isn't on the roster yet, so the first open's filing is refused after the board exists.
    const { h, ws } = await bootWithWorkstream([], IN_GROUP, "my.opener");
    try {
      await h.post("alice", ws, "open", {}, "ws");
      const first = await h.settled(30_000);
      expect(JSON.stringify(first.filter((r) => r.actionName === "openWorkgroup"))).toMatch(/no worker \\"my.opener\\" on your roster/);
      expect(await boardRecord(h, BOARD)).toBeDefined();
      expect(await h.rows("alice")).toEqual([]);
      expect((await h.hire("alice", { id: "my.opener", flow: "agent", instructions: "Mine.", settings: { delegates: IN_GROUP } })).error).toBeUndefined();
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      expect((await h.rows("alice")).filter((task) => task.goal.startsWith("KICKOFF"))).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  });

  it("files one first task when two opens run at once", async () => {
    const { h, ws } = await bootWithWorkstream([]);
    try {
      await Promise.all([h.post("alice", ws, "open", {}, "ws"), h.post("alice", ws, "open", {}, "ws")]);
      await h.settled(30_000);
      expect((await h.rows("alice")).filter((task) => task.goal.startsWith("KICKOFF"))).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  });

  it("keeps a workgroup task's assignee: moving it to another worker is refused, and it stays in its session there", async () => {
    const { h, ws } = await bootWithWorkstream([]);
    try {
      await h.post("alice", ws, "open", {}, "ws");
      await h.settled(30_000);
      const conv = (await h.client("alice").ensureWorkerSession({ worker: "opener" })).id;
      const filed = await h.act("alice", conv, "createTask_tasks", { goal: "HELD: for otto", assignee: "otto", target: BOARD, held: true }, "agent");
      const taskId = (filed.output as { taskId?: string }).taskId!;
      const before = (await h.rows("alice")).find((task) => task.id === taskId);
      expect(before).toMatchObject({ assignee: "otto", target: BOARD });
      const moved = await h.act("alice", conv, "updateTask_tasks", { id: taskId, assignee: "helper-b" }, "agent");
      expect(JSON.stringify(moved.output ?? moved.error)).toMatch(/assignee_fixed/);
      expect((await h.rows("alice")).find((task) => task.id === taskId)).toMatchObject({ assignee: "otto", targetSessionId: before?.targetSessionId });
    } finally {
      await h.dispose();
    }
  });
});
