/**
 * A board message whose send wrote its log entry but never reached the
 * board's window (the process ended between the two, or the append threw)
 * still goes on the window: the turn that hears it puts it there before it
 * runs, so neither side's board history misses a message that was delivered.
 *
 * The send's own append is dropped once for each message, standing in for the
 * crash; the append the delivery makes is the real one.
 */
import { describe, expect, it, vi } from "vitest";
import { mockGenerator } from "@flow-state-dev/testing";
import type { WorkerManifest } from "../src";
import { boardWorkers, bootBoardHost } from "./conversation-board-harness";
import { pairBoardId } from "../src/messages/message-board";

const ORG = "acme";
const helperA: WorkerManifest = { id: "helper-a", declared: { description: "Knows colours." }, body: "You help.", skills: [] };
const dropped = new Set<string>();

vi.mock("../src/messages/message-board", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/messages/message-board")>();
  return {
    ...original,
    // The first append of each message is lost, as if the send ended right after its log entry.
    postToBoard: async (...args: Parameters<typeof original.postToBoard>) => {
      const [, , messageId] = args;
      if (!dropped.has(messageId)) {
        dropped.add(messageId);
        return;
      }
      return original.postToBoard(...args);
    }
  };
});

describe("a board message whose send never reached the window", () => {
  it("is on the window by the time the turn that hears it runs, and that turn reads it", async () => {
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
      expect(dropped.size).toBe(1);
      // Without the delivery's append the window would stay empty: both sides' history would miss the message for good.
      expect(record?.window).toEqual([...dropped]);
    } finally {
      await h.dispose();
    }
  });
});
