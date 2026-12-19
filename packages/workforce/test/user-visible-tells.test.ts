// FIX-3318 D4.
/**
 * Where a tell by name lands: the sender says whether the user
 * should see the exchange (`userVisible`), and the recipient's flow picks the
 * session (`messageSession` on its `onMessageReceived`).
 *
 * Why it matters: a tell that hands work over to be done with the user (a
 * builder asking a manager to plan a plugin with them) must land where the
 * user reads it, the recipient's conversation with them. Side chatter between
 * workers stays on their pair's message board, off the user's list. The
 * recipient knows its own sessions best, so its flow may pick another, and the
 * server still keeps that pick to the user's own sessions for that worker.
 *
 * Read from the store and the sessions' items, never from a tool's return alone.
 */
import { describe, expect, it } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { mockGenerator, type MockGeneratorScriptEntry } from "@flow-state-dev/testing";
import { z } from "zod";
import { workerConfigSchema, type WorkerManifest } from "../src";
import { bootBoardHost, boardWorkers, ORG, type BoardHost } from "./conversation-board-harness";
import { MESSAGE_RECEIVED_ENTRY } from "../src/messages/keys";
import { WORKER_MESSAGES_PATTERN, workerMessagesResources } from "../src/messages/message-log";
import { messageReceivedEntry, type MessageSessionPicker } from "../src/messages/message-received-entry";
import { pairBoardId } from "../src/messages/message-board";
import type { WorkerMessageResourceState } from "../src/messages/log-row";
import type { WorkerInstallation } from "../src/workers/installation";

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

/** A worker flow with no turn whose `onMessageReceived` picks the session with `pick`. */
function pickyFlow(installation: WorkerInstallation, pick: { current: MessageSessionPicker }) {
  const turn = handler({ name: "picky-turn", inputSchema: z.object({ message: z.string() }), outputSchema: z.unknown(), execute: async () => "ok" });
  return defineFlow({
    kind: "picky",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...workerMessagesResources },
    internal: {
      actions: {
        [MESSAGE_RECEIVED_ENTRY]: messageReceivedEntry({ installation, flowKind: "picky", messageSession: (ctx, message) => pick.current(ctx, message) })
      }
    },
    actions: { respond: { block: turn, userMessage: (i: { message: string }) => i.message } }
  } as never);
}

function workers(): WorkerManifest[] {
  const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared, body: "You help.", skills: [] });
  return [...boardWorkers(), worker("helper-a", { description: "Builds plugins." }), worker("picky", { flow: "picky", description: "Picks its sessions." })];
}

function boot(script: MockGeneratorScriptEntry[], pick: { current: MessageSessionPicker } = { current: () => undefined }) {
  return bootBoardHost({
    standard: workers(),
    agentAnswer: mockGenerator({ script: [...script, fallback] }),
    flows: (installation) => ({ picky: { flow: pickyFlow(installation, pick), roles: [] } })
  });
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

/** helper-a's conversation tells `args`. */
async function tellFromHelper(h: BoardHost): Promise<string> {
  const helper = await h.client("alice").ensureWorkerSession({ worker: "helper-a" });
  await h.post("alice", helper.id, "respond", { message: "Hand it over" }, "agent");
  await h.settled();
  return helper.id;
}

describe("a tell by name the user should see", () => {
  it("lands in the recipient's conversation with the user, on no board", async () => {
    const h = boot(tellOnce("Hand it over", { to: "otto", text: "Plan the new plugin with the user.", userVisible: true }));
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

  it("goes on the pair's board when the sender doesn't say the user should see it", async () => {
    const h = boot(tellOnce("Hand it over", { to: "otto", text: "FYI: the build is green." }));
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

describe("the recipient's flow picking the session", () => {
  it("lands where its picker says, told who sent it and whether the user should see it", async () => {
    const asked: unknown[] = [];
    // This flow keeps every tell in its conversation with the user.
    const pick = {
      current: ((_ctx, message) => {
        asked.push(message);
        return {};
      }) as MessageSessionPicker
    };
    const h = boot(tellOnce("Hand it over", { to: "picky", text: "FYI: the build is green." }), pick);
    try {
      await tellFromHelper(h);
      const conversation = await h.client("alice").ensureWorkerSession({ worker: "picky" });
      const [message] = await logMessages(h);
      expect(message).toMatchObject({ to: "picky", toSession: conversation.id });
      expect(message!.messageBoardId).toBeUndefined();
      expect(await boardIds(h)).toEqual([]);
      expect(asked).toEqual([{ from: "helper-a", userVisible: false }]);
    } finally {
      await h.dispose();
    }
  });

  it("can't pick a board the sender isn't on: the tell is refused by name, and nothing is sent", async () => {
    const pick = { current: (() => ({ messageBoardId: pairBoardId("picky", "otto") })) as MessageSessionPicker };
    const h = boot(tellOnce("Hand it over", { to: "picky", text: "FYI: the build is green." }), pick);
    try {
      const helper = await tellFromHelper(h);
      expect(await logMessages(h)).toEqual([]);
      expect((await outputsIn(h, helper)).some((output) => output.includes("no_board"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });
});
