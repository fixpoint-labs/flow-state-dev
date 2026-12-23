/**
 * The filed cascade's payment cancels only the work the ending owed for
 * (FIX-2080 D2). A retry's debt can be paid late, after a crash: by then the
 * next attempt may be running in the same session, or the task may have
 * completed, and the pieces that attempt filed carry the same parent. Only
 * the pieces filed by the time of the ending are the debt's.
 */
import { describe, expect, it } from "vitest";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Task, TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { CASCADE_DUE_MS } from "@flow-state-dev/orchestration/internal";
import type { TaskFilter } from "@flow-state-dev/orchestration/tasks";
import { filedCascadeOver } from "../src/conversation-board/cascade";

const ENDED_AT = 1_000;

/** A piece of `parent`, open, filed at `createdAt`. */
function piece(id: string, createdAt: number): Task {
  return { id, goal: id, status: "running", attempts: 1, createdAt, updatedAt: createdAt, parent: "parent" } as Task;
}

/** The parent row as a late payment finds it: `status`, with the debt its retry left. */
function parent(status: Task["status"], owed: Task["cascadeOwed"]): Task {
  return {
    id: "parent",
    goal: "parent",
    status,
    attempts: 2,
    createdAt: 0,
    updatedAt: 2_000,
    run: { sessionId: "task-session", requestId: "r2", attempt: 2, startedAt: 0 },
    cascadeOwed: owed
  } as Task;
}

/** Pay the debt over boards holding `pieces`, by session, and return the ids it cancelled. */
async function pay(row: Task, pieces: Task[], others: Record<string, Task[]> = {}): Promise<string[]> {
  const cancelled: string[] = [];
  const boards: Record<string, Task[]> = { "task-session": pieces, ...others };
  const boardOf = (tasks: Task[]) =>
    ({
      list: (filter?: TaskFilter) => tasks.filter((task) => filter?.parent === undefined || task.parent === filter.parent),
      cancel: async (id: string) => {
        cancelled.push(id);
        return { outcome: "recorded" as const };
      }
    }) as unknown as TaskCollectionRef;
  // The boards holding a piece of the task, as the parent index answers across sessions.
  const holding = async (_ctx: BlockContext, taskId: string) => Object.keys(boards).filter((session) => boards[session]!.some((task) => task.parent === taskId));
  const cascade = filedCascadeOver(async (_ctx, session) => boardOf(boards[session] ?? []), holding);
  expect(await cascade.pay({} as BlockContext, row)).toBe(true);
  return cancelled;
}

describe("a late payment of a filed cascade (FIX-2080 D2)", () => {
  const before = piece("first-attempt-piece", ENDED_AT - 100);
  const after = piece("second-attempt-piece", ENDED_AT + 500);
  const owed = { due: ENDED_AT + CASCADE_DUE_MS, endedAt: ENDED_AT };

  it("leaves the pieces of the retry that started before the debt was paid", async () => {
    expect(await pay(parent("running", owed), [before, after])).toEqual(["first-attempt-piece"]);
  });

  it("leaves the pieces of an attempt that went on to complete", async () => {
    expect(await pay(parent("done", owed), [before, after])).toEqual(["first-attempt-piece"]);
  });

  // A task's session files its pieces on its own board; a reassign opens another session, so a
  // task's pieces can sit on two boards. The ending reaches both through the parent index.
  it("cancels the open pieces on every board that holds one, and no task under another parent", async () => {
    const stranger = { ...piece("strangers-piece", ENDED_AT - 50), parent: "someone-else" } as Task;
    const elsewhere = piece("reassigned-attempt-piece", ENDED_AT - 10);
    expect(await pay(parent("running", owed), [before, stranger], { "second-session": [elsewhere] })).toEqual(["first-attempt-piece", "reassigned-attempt-piece"]);
  });

  it("owes no cascade for a task no run worked: nothing could have filed under it", () => {
    const cascade = filedCascadeOver(async () => undefined, async () => []);
    const never = { ...parent("cancelled", undefined), run: undefined } as Task;
    expect(cascade.owes(never, { kind: "cancelled" } as never)).toBe(false);
    expect(cascade.owes(parent("cancelled", undefined), { kind: "cancelled" } as never)).toBe(true);
  });

  it("guesses no ending time for a debt that names none: it has no end time, so every open piece is its", async () => {
    expect(await pay(parent("running", { due: ENDED_AT + CASCADE_DUE_MS }), [before, after])).toEqual(["first-attempt-piece", "second-attempt-piece"]);
  });
});
