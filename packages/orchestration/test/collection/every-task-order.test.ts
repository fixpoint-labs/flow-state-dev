/**
 * `readEveryTask` answers a board in memory in its own order. A planner files its steps in one
 * tick, and a judge or a combine reads them back in the order they were filed: sorting them by id
 * would put `task-10` before `task-2`.
 */
import { describe, expect, it } from "vitest";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import { createFakeSequencerState, everyTask } from "../helpers";

describe("every task on a board in memory", () => {
  it("comes back in the board's own order, steps filed in one tick included", async () => {
    const ref = createStateBackedTaskCollection({
      collectionId: "plan",
      state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} }),
      now: () => 1_000,
    });
    for (const n of [1, 2, 3, 10, 11]) await ref.createTask({ id: `task-${n}`, goal: `step ${n}` });
    const every = (await everyTask(ref)).map((task) => task.id);
    expect(every).toEqual(["task-1", "task-2", "task-3", "task-10", "task-11"]);
    expect(every).toEqual(ref.list().map((task) => task.id));
  });
});
