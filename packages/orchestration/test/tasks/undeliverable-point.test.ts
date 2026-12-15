// FIX-3143 D2.
/**
 * A notice settled undeliverable raises `orchestration.taskUndeliverable`, with
 * `taskSettled`'s value naming the board the row was read from, at both sites
 * that settle one: the ending's write (its filer's session is gone) and the
 * filer's pass (it aged out unheard).
 *
 * Why it matters: an installation's code (Workforce's failure report) hears a
 * failure no conversation hears only through this point. The board is the
 * one orchestration read, never one guessed from the running session's birth
 * state, which in a conversation's own pass names no board at all. And a fill
 * that fails never undoes the settle it follows: nothing would resend it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

/** Each raise of a carried hook block: the point's name, its value and its key. */
const raised = vi.hoisted(() => ({ calls: [] as Array<{ hook: string; value: unknown; key: readonly string[] }>, fail: false }));
vi.mock("@flow-state-dev/core/internal", async (original) => ({
  ...(await original<typeof import("@flow-state-dev/core/internal")>()),
  raiseCarriedHook: async (_ctx: unknown, block: { hookPlacement: { hook: { name: string } } }, value: unknown, key: readonly string[]) => {
    if (raised.fail) throw new Error("report failed");
    // As a request's recorded runs: a raise at a key that already ran in it doesn't run again.
    if (raised.calls.some((call) => call.key.join("\u0000") === key.join("\u0000"))) return;
    raised.calls.push({ hook: block.hookPlacement.hook.name, value, key });
  },
}));

import { DISPATCH_SEAM } from "@flow-state-dev/core/internal";
import { defineTaskCollection } from "../../src/tasks";
import { createDelivery } from "../../src/tasks/notice/delivery";
import { midwayQuestionAskedHook, taskUndeliverableHook } from "../../src/tasks/notice/points";
import { payBoardDebts } from "../../src/tasks/notice/pass";
import { NOTICE_DUE_MS } from "../../src/tasks/notice/task-notice";
import type { Task } from "../../src/tasks/schema/task";

const carrying = defineTaskCollection({ id: "tasks", scope: "session", carries: [taskUndeliverableHook, midwayQuestionAskedHook] });
const bare = defineTaskCollection({ id: "tasks", scope: "session" });

/** A failed row, filed by `filer`, owing its notice since `due`. */
const failed = (due: number, filer = "conv_a"): Task =>
  ({
    id: "t1",
    goal: "g",
    status: "errored",
    error: "boom",
    attempts: 1,
    createdAt: 0,
    updatedAt: 0,
    filer: { sessionId: filer },
    metadata: { "noticeOwed:1:errored": { attempt: 1, ending: "errored", error: "boom", due } },
  }) as unknown as Task;

function board(tasks: Task[], clock: { t: number }, session?: string) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return {
    collectionId: "tasks",
    ...(session !== undefined ? { session } : {}),
    now: () => clock.t,
    list: () => [...byId.values()],
    get: (id: string) => byId.get(id),
    async patchMetadata(id: string, patch: Record<string, unknown>) {
      const task = byId.get(id)!;
      byId.set(id, { ...task, metadata: { ...(task.metadata ?? {}), ...patch } });
      return { outcome: "recorded" };
    },
  };
}

/** A request in session `running`, declaring `ledger`, whose every dispatch is refused with `refused`. */
function request(running: string, ledger: unknown, refused = "busy") {
  return {
    session: { identity: { id: running } },
    request: { identity: { id: "r1" } },
    resources: { list: () => [{ config: ledger }] },
    requestHost: { wakes: { maxDebtAgeMs: 1_000, owe: async () => true, read: async () => undefined, settle: async () => "cleared" } },
    [DISPATCH_SEAM]: async () => ({ ok: false, refused, detail: "its session is gone" }),
  };
}

afterEach(() => {
  raised.calls.length = 0;
  raised.fail = false;
  vi.restoreAllMocks();
});

describe("a notice that ages out in the filer's pass", () => {
  it("raises taskUndeliverable once, naming the board the pass read, keyed by board, session, task, attempt and ending", async () => {
    const clock = { t: 10_000 };
    const ref = board([failed(0)], clock);
    const told: string[] = [];
    await payBoardDebts(request("conv_a", carrying) as never, ref as never, { onUndeliverable: async (_ctx, task) => void told.push(task.id) });

    expect(told).toEqual(["t1"]);
    expect(raised.calls).toEqual([
      {
        hook: "orchestration.taskUndeliverable",
        value: expect.objectContaining({
          notice: expect.objectContaining({ boardId: "tasks", taskId: "t1", attempt: 1, ending: "errored", error: "boom" }),
          task: expect.objectContaining({ id: "t1" }),
          board: { boardId: "tasks", session: "conv_a" },
        }),
        key: ["tasks", "conv_a", "t1", "1", "errored"],
      },
    ]);
  });

  it("raises once for each of two boards of the ledger that hold the same task id", async () => {
    // Two filers' boards, paid in one request: one board's recorded raise must not stand for the other's.
    const clock = { t: 10_000 };
    const running = request("conv_a", carrying);
    await payBoardDebts(running as never, board([failed(0, "conv_a")], clock, "conv_a") as never);
    await payBoardDebts(running as never, board([failed(0, "conv_b")], clock, "conv_b") as never);
    expect(raised.calls.map((call) => (call.value as { board: { session: string } }).board.session)).toEqual(["conv_a", "conv_b"]);
  });

  it("raises nothing on a ledger that doesn't carry it", async () => {
    const ref = board([failed(0)], { t: 10_000 });
    await payBoardDebts(request("conv_a", bare) as never, ref as never);
    expect(ref.get("t1")!.metadata?.["noticeUndeliverable:1:errored"]).toBeDefined();
    expect(raised.calls).toEqual([]);
  });

  it("logs a failed fill and still settles the notice", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    raised.fail = true;
    const ref = board([failed(0)], { t: 10_000 });
    await payBoardDebts(request("conv_a", carrying) as never, ref as never);
    expect(ref.get("t1")!.metadata?.["noticeOwed:1:errored"]).toBeNull();
    expect(ref.get("t1")!.metadata?.["noticeUndeliverable:1:errored"]).toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"orchestration.taskUndeliverable" failed'), expect.objectContaining({ error: "report failed" }));
  });
});

describe("an ending whose filer's session is gone", () => {
  it("raises taskUndeliverable from the writing request, naming the filer's board, not the running session", async () => {
    const task = failed(NOTICE_DUE_MS);
    const ref = board([task], { t: 0 }, "conv_a");
    const hooks = createDelivery(request("task_session", carrying, "session-not-found") as never, {}, { collectionId: "tasks", session: "conv_a" });
    await hooks.afterEnding(task, ref.list(), (id, patch) => ref.patchMetadata(id, patch).then(() => undefined));

    expect(ref.get("t1")!.metadata?.["noticeUndeliverable:1:errored"]).toBeDefined();
    expect(raised.calls).toEqual([
      expect.objectContaining({
        hook: "orchestration.taskUndeliverable",
        value: expect.objectContaining({ board: { boardId: "tasks", session: "conv_a" } }),
        key: ["tasks", "conv_a", "t1", "1", "errored"],
      }),
    ]);
  });

  it("raises once for each of two filers' boards that hold the same task id", async () => {
    const running = request("task_session", carrying, "session-not-found");
    for (const session of ["conv_a", "conv_b"]) {
      const task = failed(NOTICE_DUE_MS, session);
      const ref = board([task], { t: 0 }, session);
      const hooks = createDelivery(running as never, {}, { collectionId: "tasks", session });
      await hooks.afterEnding(task, ref.list(), (id, patch) => ref.patchMetadata(id, patch).then(() => undefined));
    }
    expect(raised.calls.map((call) => (call.value as { board: { session: string } }).board.session)).toEqual(["conv_a", "conv_b"]);
  });
});
