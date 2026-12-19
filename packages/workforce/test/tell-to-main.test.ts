// FIX-3318 D4.
/**
 * A tell to `{ main: <worker id> }` lands in that worker's main session, its
 * conversation with the user; a tell to a bare worker id goes on the pair's
 * message board.
 *
 * Why it matters: work a teammate must take up with the user (a builder asking
 * a manager to plan a plugin with them) has to land where the user reads it.
 * Chatter between workers stays on their board, off the user's list. The
 * sender says which by the target it names, and `{ main }` is checked against
 * the roster as a bare id is.
 *
 * Read from the store and the sessions' items, never from a tool's return alone.
 */
import { describe, expect, it } from "vitest";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { bootBoardHost, boardWorkers, ORG, type BoardHost } from "./conversation-board-harness";
import { WORKER_MESSAGES_PATTERN } from "../src/messages/message-log";
import { pairBoardId } from "../src/messages/message-board";
import type { WorkerMessageResourceState } from "../src/messages/log-row";

/** A scripted model input as text, with its escapes dropped. */
const textOf = (input: unknown) => JSON.stringify(input).replaceAll("\\", "");

/** The first call whose input mentions `marker` calls `tell` with `args` once. */
function tellOnce(marker: string, args: Record<string, unknown>): MockGeneratorScriptEntry[] {
  let called = false;
  return [
    { when: (input: unknown) => called && textOf(input).includes(marker), then: { text: "" } },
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

function workers(): WorkerManifest[] {
  return [...boardWorkers(), { id: "helper-a", declared: { description: "Builds plugins." }, body: "You help.", skills: [] }];
}

function boot(args: Record<string, unknown>) {
  return bootBoardHost({ standard: workers(), agentAnswer: mockGenerator({ script: [...tellOnce("Hand it over", args), fallback] }) });
}

/** Every message row in alice's log, oldest first. */
async function logMessages(h: BoardHost): Promise<WorkerMessageResourceState[]> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, WORKER_MESSAGES_PATTERN.replace("*", ""));
  return Object.values(entries)
    .map((value) => value.state as WorkerMessageResourceState)
    .sort((a, b) => a.at - b.at);
}

/** The message boards in alice's scope, by id. */
async function boardIds(h: BoardHost): Promise<string[]> {
  const runtime = await h.state.getRuntime();
  const entries = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/message-boards/");
  return Object.values(entries).map((value) => (value.state as { id: string }).id);
}

/** The received-message items a session holds, by text. */
async function receivedIn(h: BoardHost, sessionId: string): Promise<string[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "data" && item.dataType === "workforce:received")
    .map((item) => item.data?.text ?? item.value?.text);
}

/** The tool outputs a session's requests hold, as text. */
async function outputsIn(h: BoardHost, sessionId: string): Promise<string[]> {
  return (await h.requestsOf(sessionId))
    .flatMap((request) => (request as unknown as { items?: any[] }).items ?? [])
    .filter((item) => item.type === "tool_output")
    .map((item) => JSON.stringify(item.output ?? item.error));
}

/** helper-a's conversation runs the turn that tells. */
async function tellFromHelper(h: BoardHost): Promise<string> {
  const helper = await h.client("alice").ensureWorkerSession({ worker: "helper-a" });
  await h.post("alice", helper.id, "respond", { message: "Hand it over" }, "agent");
  await h.settled();
  return helper.id;
}

describe("a tell to a worker's main session", () => {
  it("lands in that worker's conversation with the user, on no board", async () => {
    const h = boot({ to: { main: "otto" }, text: "Plan the new plugin with the user." });
    try {
      const helper = await tellFromHelper(h);
      const ottoConversation = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      const messages = await logMessages(h);
      expect(messages.map((message) => [message.from, message.to, message.text]), JSON.stringify(await outputsIn(h, helper))).toEqual([
        ["helper-a", "otto", "Plan the new plugin with the user."]
      ]);
      expect(messages[0]!.toSession).toBe(ottoConversation.id);
      expect(messages[0]!.messageBoardId).toBeUndefined();
      expect(await boardIds(h)).toEqual([]);
      // The user reads it in otto's conversation.
      expect(await receivedIn(h, ottoConversation.id)).toEqual(["Plan the new plugin with the user."]);
    } finally {
      await h.dispose();
    }
  });

  it("is refused by name for a worker that isn't on the roster, and nothing is sent", async () => {
    const h = boot({ to: { main: "nobody" }, text: "Plan it with the user." });
    try {
      const helper = await tellFromHelper(h);
      expect(await logMessages(h)).toEqual([]);
      expect((await outputsIn(h, helper)).some((output) => output.includes('no_worker: no worker \\"nobody\\"'))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("is never an answer: inReplyTo goes with the worker's id, and nothing is sent", async () => {
    const h = boot({ to: { main: "otto" }, text: "Yes.", inReplyTo: "msg_earlier" });
    try {
      const helper = await tellFromHelper(h);
      expect(await logMessages(h)).toEqual([]);
      expect((await outputsIn(h, helper)).some((output) => output.includes("no_such_message"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });
});

describe("a tell to a bare worker id", () => {
  it("goes on the pair's board, not the worker's main session", async () => {
    const h = boot({ to: "otto", text: "FYI: the build is green." });
    try {
      await tellFromHelper(h);
      const board = pairBoardId("helper-a", "otto");
      const onBoard = await h.client("alice").findWorkerSession({ worker: "otto", messageBoardId: board });
      const [message] = await logMessages(h);
      expect(message).toMatchObject({ messageBoardId: board, toSession: onBoard!.id });
      const ottoConversation = await h.client("alice").ensureWorkerSession({ worker: "otto" });
      expect(await receivedIn(h, ottoConversation.id)).toEqual([]);
    } finally {
      await h.dispose();
    }
  });
});
