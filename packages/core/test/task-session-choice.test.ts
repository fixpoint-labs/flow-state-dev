/**
 * A `task` address's `{ by }` session policy (FIX-3311): it answers a child
 * `key`, an existing session's `id`, or an `id` with `state`, which the seam
 * creates at that id from that state when absent. Anything else is refused
 * before anything is dispatched.
 */
import { describe, expect, it } from "vitest";
import { resolveTaskSessionTarget, type DispatchAddress, type TaskDispatchInput } from "../src/types";

const envelope = { boardId: "tasks", assignee: "otto", taskId: "t1", attempt: 1, createdAt: 1, incarnationId: "i" } as unknown as TaskDispatchInput;
const task = { assignee: "otto", taskId: "t1", input: {} };
const ctx = {} as never;
const address = (by: () => unknown): Extract<DispatchAddress, { type: "task" }> =>
  ({ type: "task", action: "onTaskReceived", session: { by }, state: { fromAddress: true } }) as never;

describe("a { by } session choice", () => {
  it("carries an id's starting state to the target, and leaves a bare id with none", async () => {
    expect(await resolveTaskSessionTarget("b", address(() => ({ id: "s1", state: { workerId: "otto" } })), envelope, task, ctx)).toEqual({
      id: "s1",
      state: { workerId: "otto" }
    });
    // A bare id delivers into an existing session only: the address's own state is a child's, never an id's.
    expect(await resolveTaskSessionTarget("b", address(() => ({ id: "s1" })), envelope, task, ctx)).toEqual({ id: "s1" });
  });

  it("refuses a state that isn't an object, and a key with state", async () => {
    await expect(resolveTaskSessionTarget("b", address(() => ({ id: "s1", state: "x" })), envelope, task, ctx)).rejects.toThrow(/not one/);
    await expect(resolveTaskSessionTarget("b", address(() => ({ key: "k", state: {} })), envelope, task, ctx)).rejects.toThrow(/not one/);
  });
});
