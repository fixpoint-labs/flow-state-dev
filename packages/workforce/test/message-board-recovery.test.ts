/**
 * A board message goes on the board's window where it lands: the turn that
 * hears it puts it there before it runs, once. The send never appends it, so
 * a message refused or never delivered takes no place in the window.
 *
 * Every append is recorded with whether it ran in the turn that heard the message.
 */
import { describe, expect, it, vi } from "vitest";
import { mockGenerator } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { boardWorkers, bootBoardHost } from "./conversation-board-harness";
import { pairBoardId } from "../src/messages/message-board";

const ORG = "acme";
const helperA: WorkerManifest = { id: "helper-a", declared: { description: "Knows colours." }, body: "You help.", skills: [] };
const appended: Array<{ messageId: string; inHearingTurn: boolean }> = [];

vi.mock("../src/messages/message-board", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/messages/message-board")>();
  return {
    ...original,
    postToBoard: async (...args: Parameters<typeof original.postToBoard>) => {
      const [ctx, , messageId] = args;
      appended.push({ messageId, inHearingTurn: (ctx.request?.state as Record<string, unknown> | undefined)?.workforceReceivedMessageId !== undefined || ctx.session.state?.messageBoardId !== undefined });
      return original.postToBoard(...args);
    }
  };
});

describe("a board message and the board's window", () => {
  it("goes on the window once, where it lands, before the turn that hears it runs", async () => {
    let told = false;
    const agentAnswer = mockGenerator({
      script: [
        {
          when: (input: unknown) => {
            if (told || !JSON.stringify(input).includes("Tell helper-a the date")) return false;
            told = true;
            return true;
          },
          then: { toolCalls: [{ toolCallId: "call-date", toolName: "tell", args: { to: "helper-a", text: "The launch moved to the 9th." } }] }
        },
        { when: () => true, then: { text: "" } }
      ]
    });
    const h = bootBoardHost({ standard: [...boardWorkers(), helperA], agentAnswer });
    try {
      const alice = h.client("alice");
      const ottoLong = await alice.ensureWorkerSession({ worker: "otto" });
      await h.post("alice", ottoLong.id, "respond", { message: "Tell helper-a the date" }, "agent");
      await h.settled();

      const board = pairBoardId("otto", "helper-a");
      const runtime = await h.state.getRuntime();
      const boards = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, "workforce/message-boards/");
      const record = Object.values(boards)
        .map((value) => value.state as { id: string; window: string[] })
        .find((entry) => entry.id === board);
      const sent = appended.filter((a) => !a.messageId.endsWith("_answer"));
      expect(sent).toHaveLength(1);
      // Appended in helper-a's session on the board, where the message landed, never by otto's send.
      expect(sent[0]!.inHearingTurn).toBe(true);
      expect(record?.window).toEqual([sent[0]!.messageId]);
    } finally {
      await h.dispose();
    }
  });
});
