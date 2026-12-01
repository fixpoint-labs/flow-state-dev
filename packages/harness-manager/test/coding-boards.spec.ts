/**
 * An open review's landing check reads the board its task is on. The coder
 * claims from the conversation's board and, for a step a plan runs inline,
 * from the plan's: a review of a plan step must be read there, or the check
 * forgets it as one that no longer waits and it never settles when its work lands.
 */
import { describe, expect, it, vi } from "vitest";

const conversationBoard = { id: "conversation-board" };
const planBoard = { id: "plan-board" };

vi.mock("@flow-state-dev/workforce/internal", () => ({
  CONVERSATION_LEDGER_ID: "conversation",
  PLAN_LEDGER_ID: "plan",
  conversationLedgerAt: vi.fn(async () => conversationBoard),
  planLedgerAt: vi.fn(async () => planBoard),
  conversationLedgerResources: { conversation: "conversation-collection" },
  planLedgerResources: { plan: "plan-collection" },
}));

const { codingBoardAt, codingBoardResources } = await import("../src/kit/coding-boards");
const ctx = {} as never;

describe("the boards an open review's landing check reads", () => {
  it("reads a plan step's review on the plan's board", async () => {
    expect(await codingBoardAt("plan", ctx, "conv-1")).toBe(planBoard);
  });

  it("reads a dispatched task's review on the conversation's board", async () => {
    expect(await codingBoardAt("conversation", ctx, "conv-1")).toBe(conversationBoard);
  });

  it("reads no board the coder never claims from, nor one with no partition", async () => {
    expect(await codingBoardAt("elsewhere", ctx, "conv-1")).toBeUndefined();
    expect(await codingBoardAt("plan", ctx, undefined)).toBeUndefined();
  });

  it("declares both boards' collections, so the flow the check fires on can read either", () => {
    expect(codingBoardResources).toEqual({ conversation: "conversation-collection", plan: "plan-collection" });
  });
});
