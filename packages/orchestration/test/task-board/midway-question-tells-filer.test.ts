/**
 * A task's midway question raises `orchestration.midwayQuestionAsked` only when
 * it is the asking turn's own (FIX-2241, FIX-3143): the question was recorded,
 * or a replay of that turn was declined after it was. A decline for any other
 * reason leaves the row's questions to the turn that asked them. And the raise
 * never fails the question: a throwing fill is logged, and a row with no filer
 * raises nothing.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

/** Each raise of a carried hook block: the point's name, its value and its key. */
const raised = vi.hoisted(() => ({ calls: [] as Array<{ hook: string; value: unknown; key: readonly string[] }>, fail: false }));
vi.mock("@flow-state-dev/core/internal", async (original) => ({
  ...(await original<typeof import("@flow-state-dev/core/internal")>()),
  raiseCarriedHook: async (_ctx: unknown, block: { hookPlacement: { hook: { name: string } } }, value: unknown, key: readonly string[]) => {
    if (raised.fail) throw new Error("send failed");
    raised.calls.push({ hook: block.hookPlacement.hook.name, value, key });
  },
}));

import type { BlockContext } from "@flow-state-dev/core/types";
import { askMidway } from "../../src/task-board";
import { openWorkerClaimScope, stampCurrentClaim } from "../../src/task-board/flow-policy-wiring";
import type { TaskClaimTicket } from "../../src/tasks/claim-ticket";
import { defineTaskCollection, type TaskCollectionRef } from "../../src/tasks";
import { newOwnHolds } from "../../src/tasks/collection/holds";
import { midwayQuestionAskedHook } from "../../src/tasks/notice/points";
import type { Task } from "../../src/tasks/schema/task";

const ticket: TaskClaimTicket = { collectionId: "board", taskId: "t1", attempt: 1, createdAt: 1, turn: 2 };
/** The ledger the asking flow declares: it carries the midway point. */
const declared = defineTaskCollection({ id: "board", scope: "session", carries: [midwayQuestionAskedHook] });
const ctx = {
  request: { identity: { id: "r_worker" }, incarnation: "i1" },
  resources: { list: () => [{ config: declared }] },
} as unknown as BlockContext;

/** A held row with one open midway question, opened in `questionTurn`; `null` files it with no filer. */
function heldRow(questionTurn: number, filer: string | null = "conv_a"): Task {
  return {
    id: "t1",
    status: "waiting",
    attempts: 1,
    turn: 2,
    askedInTurn: questionTurn,
    holds: newOwnHolds([{ kind: "question", prompt: "which region?" }], 0, { midway: true }),
    ...(filer !== null ? { filer: { sessionId: filer } } : {}),
  } as unknown as Task;
}

/** A ledger that answers a question with `outcome`, whose committed row is `row`; `told` is each raise of the midway point. */
function fakeLedger(outcome: Awaited<ReturnType<NonNullable<TaskCollectionRef["ask"]>>>, task: Task) {
  raised.calls.length = 0;
  raised.fail = false;
  const ledger = {
    collectionId: "board",
    ask: async () => outcome,
    get: () => task,
    getCommitted: async () => task,
  } as unknown as TaskCollectionRef;
  return { ledger, told: raised.calls };
}

/** Put the question from a request holding `ticket`, in an async context of its own so the stamp can't leak. */
function questionAsWorker(ledger: TaskCollectionRef) {
  return new Promise<Awaited<ReturnType<typeof askMidway>>>((resolve, reject) => {
    setImmediate(() => {
      openWorkerClaimScope();
      stampCurrentClaim(ticket, ctx);
      askMidway(ctx, ledger, [{ prompt: "which region?" }]).then(resolve, reject);
    });
  });
}

describe("askMidway tells the filer only the asking turn's questions", () => {
  it("tells after the question is recorded", async () => {
    const { ledger, told } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, heldRow(2));
    expect((await questionAsWorker(ledger)).ok).toBe(true);
    expect(told).toHaveLength(1);
  });

  it("tells again when a replay of the same turn is declined after its question was recorded", async () => {
    const { ledger, told } = fakeLedger({ outcome: "declined", reason: "lost-claim", status: "waiting" } as never, heldRow(2));
    expect((await questionAsWorker(ledger)).ok).toBe(false);
    expect(told).toHaveLength(1);
  });

  it("tells nothing when declined and the row's questions were asked by another turn", async () => {
    // The open question is turn 1's; this request holds turn 2's ticket.
    const { ledger, told } = fakeLedger({ outcome: "declined", reason: "lost-claim", status: "waiting" } as never, heldRow(1));
    expect((await questionAsWorker(ledger)).ok).toBe(false);
    expect(told).toHaveLength(0);
  });
});

describe("askMidway keeps the question when the telling's row read fails", () => {
  afterEach(() => vi.restoreAllMocks());

  it("answers the recorded question and logs the failed read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ledger, told } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, heldRow(2));
    (ledger as { getCommitted: unknown }).getCommitted = async () => {
      throw new Error("store unavailable");
    };
    expect(await questionAsWorker(ledger)).toEqual({ ok: true, questions: ["hold_1"] });
    expect(told).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/couldn't be read.*store unavailable/));
  });
});

describe("the midway point's raise", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is raised with the board, the committed row and its open midway questions, keyed by board, task and hold ids", async () => {
    const held = heldRow(2);
    const { ledger, told } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, held);
    await questionAsWorker(ledger);
    const [hold] = held.holds as Array<{ id: string }>;
    expect(told).toEqual([{ hook: "orchestration.midwayQuestionAsked", value: { boardId: "board", task: held, holds: [hold] }, key: ["board", "t1", hold!.id] }]);
  });

  it("is raised with the row as plain data when the committed read carries its live items() reader", async () => {
    // A recorded input is cloned: a function on the value would fail the raise (DataCloneError).
    const held = heldRow(2);
    const { ledger, told } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, { ...held, items: () => [] } as unknown as Task);
    await questionAsWorker(ledger);
    const { task } = told[0]!.value as { task: Task };
    expect(() => structuredClone(task)).not.toThrow();
    expect(task).toEqual(held);
  });

  it("logs a throwing fill and never fails the question", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { ledger } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, heldRow(2));
    raised.fail = true;
    expect(await questionAsWorker(ledger)).toEqual({ ok: true, questions: ["hold_1"] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"orchestration.midwayQuestionAsked" failed'), expect.objectContaining({ boardId: "board", error: "send failed" }));
  });

  it("is not raised for a row with no known filer", async () => {
    const { ledger, told } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, heldRow(2, null));
    expect((await questionAsWorker(ledger)).ok).toBe(true);
    expect(told).toHaveLength(0);
  });

  it("is not raised on a ledger that doesn't carry the point", async () => {
    const { ledger, told } = fakeLedger({ outcome: "recorded", questions: ["hold_1"] } as never, heldRow(2));
    const bare = defineTaskCollection({ id: "board", scope: "session" });
    const plain = { ...ctx, resources: { list: () => [{ config: bare }] } } as unknown as BlockContext;
    await new Promise<void>((resolve, reject) => {
      setImmediate(() => {
        openWorkerClaimScope();
        stampCurrentClaim(ticket, plain);
        askMidway(plain, ledger, [{ prompt: "which region?" }]).then(() => resolve(), reject);
      });
    });
    expect(told).toHaveLength(0);
  });
});

describe("a ledger's delivery", () => {
  it("refuses onMidwayQuestion by name, pointing at the carried point", () => {
    expect(() => defineTaskCollection({ id: "old", scope: "session", delivery: { onMidwayQuestion: async () => undefined } as never })).toThrow(
      /delivery\.onMidwayQuestion is gone.*carries: \[midwayQuestionAskedHook\]/
    );
  });
});
