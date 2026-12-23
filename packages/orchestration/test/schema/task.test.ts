import { describe, expect, it } from "vitest";
import {
  taskHoldSchema,
  taskSchema,
  taskStatusSchema,
  isTerminalStatus,
  isTransitionAllowed,
  allowedTransitionsFrom,
  IllegalTaskTransitionError,
  type Task,
} from "../../src/tasks";
import { assertTransitionAllowed } from "../../src/tasks/schema/task-status";
import { matchesFilter } from "../../src/tasks/schema/task-init";

const baseTask = (overrides: Partial<Task> = {}): Task => ({
  id: "t1",
  goal: "do thing",
  status: "queued",
  attempts: 0,
  createdAt: 100,
  updatedAt: 100,
  ...overrides,
});

describe("task schema", () => {
  it("parses round-trip", () => {
    const task = baseTask({
      input: { x: 1 },
      labels: ["priority-high"],
      metadata: { foo: "bar" },
    });
    const parsed = taskSchema.parse(task);
    expect(parsed.id).toBe("t1");
    expect(parsed.status).toBe("queued");
    expect(parsed.attempts).toBe(0);
  });

  it("round-trips optional title and context (FIX-827)", () => {
    const task = baseTask({
      title: "Audit routes",
      context: "The 25 subdomains: a.example.com, b.example.com, …",
    });
    const parsed = taskSchema.parse(task);
    expect(parsed.title).toBe("Audit routes");
    expect(parsed.context).toBe("The 25 subdomains: a.example.com, b.example.com, …");
  });

  it("title and context are optional — a task without them still parses", () => {
    const parsed = taskSchema.parse(baseTask());
    expect(parsed.title).toBeUndefined();
    expect(parsed.context).toBeUndefined();
  });

  it("status enum locks the six canonical statuses", () => {
    const values = taskStatusSchema.options;
    expect(new Set(values)).toEqual(
      new Set([
        "queued",
        "running",
        "waiting",
        "done",
        "failed",
        "cancelled",
      ])
    );
  });

  it("reads a stored task only in the current shape", () => {
    // A row stored `blocked` or under a retired word (`pending`, `held`), or a hold stored
    // `source.kind: "row"`, is not a current task: before 1.0 an old row is not read.
    expect(taskSchema.safeParse({ ...baseTask(), status: "blocked" }).success).toBe(false);
    for (const retired of ["pending", "in_progress", "held", "completed", "errored"]) {
      expect(taskSchema.safeParse({ ...baseTask(), status: retired }).success).toBe(false);
    }
    expect(taskHoldSchema.safeParse({
      id: "q1",
      actor: "user",
      openedAt: 1,
      source: { kind: "row", closedBy: [{ by: "answer" }] },
      ask: { kind: "question", prompt: "Which region?" },
    }).success).toBe(false);
  });

});

describe("state machine validators", () => {
  it("classifies terminal statuses", () => {
    expect(isTerminalStatus("done")).toBe(true);
    expect(isTerminalStatus("failed")).toBe(true);
    expect(isTerminalStatus("cancelled")).toBe(true);
    expect(isTerminalStatus("queued")).toBe(false);
    expect(isTerminalStatus("running")).toBe(false);
  });

  it("allows queued → running, running → done/failed/cancelled/queued/waiting", () => {
    expect(isTransitionAllowed("queued", "running")).toBe(true);
    expect(isTransitionAllowed("running", "done")).toBe(true);
    expect(isTransitionAllowed("running", "failed")).toBe(true);
    expect(isTransitionAllowed("running", "queued")).toBe(true);
    expect(isTransitionAllowed("running", "cancelled")).toBe(true);
    expect(isTransitionAllowed("running", "waiting")).toBe(true);
  });

  it("rejects illegal transitions out of terminal statuses", () => {
    expect(isTransitionAllowed("done", "running")).toBe(false);
    expect(isTransitionAllowed("failed", "queued")).toBe(false);
    expect(isTransitionAllowed("cancelled", "queued")).toBe(false);
  });

  it("has no parked status: a task waiting on anything is waiting, with a hold that says on what", () => {
    expect(taskStatusSchema.options).not.toContain("parked");
    expect(taskStatusSchema.safeParse("parked").success).toBe(false);
    expect(taskStatusSchema.safeParse("awaiting_review").success).toBe(false);
  });

  it("permits waiting → queued, running (a resumed turn) and cancelled, never a settle", () => {
    expect(isTransitionAllowed("waiting", "queued")).toBe(true);
    expect(isTransitionAllowed("waiting", "cancelled")).toBe(true);
    expect(isTransitionAllowed("waiting", "running")).toBe(true);
    expect(isTransitionAllowed("waiting", "done")).toBe(false);
    expect(isTransitionAllowed("waiting", "failed")).toBe(false);
  });

  it("returns reachable statuses for a given source", () => {
    const fromPending = allowedTransitionsFrom("queued");
    expect(new Set(fromPending)).toEqual(
      new Set(["running", "waiting", "cancelled"])
    );
  });

  it("assertTransitionAllowed throws on illegal transition", () => {
    expect(() => assertTransitionAllowed("done", "running", "t1")).toThrow(
      /illegal status transition/
    );
  });

  it("assertTransitionAllowed throws a typed error carrying the refused move", () => {
    // The type is what lets the delegation tool boundary translate exactly this
    // failure into a recoverable result while every other throw propagates
    // (FIX-950). Direct collection callers still get the throw, so the class is
    // part of the package's public surface, not an internal detail.
    let caught: unknown;
    try {
      assertTransitionAllowed("done", "running", "t1");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(IllegalTaskTransitionError);
    expect(caught).toMatchObject({
      name: "IllegalTaskTransitionError",
      taskId: "t1",
      from: "done",
      to: "running",
    });
    // Message text is deliberately unchanged from the plain Error it replaced.
    expect((caught as Error).message).toBe(
      '[tasks] illegal status transition for task "t1": done → running'
    );
  });

  it("assertTransitionAllowed allows same-status no-op", () => {
    expect(() => assertTransitionAllowed("queued", "queued", "t1")).not.toThrow();
  });
});

describe("matchesFilter", () => {
  it("undefined filter matches everything", () => {
    expect(matchesFilter(baseTask())).toBe(true);
  });

  it("status filter as scalar", () => {
    expect(matchesFilter(baseTask(), { status: "queued" })).toBe(true);
    expect(matchesFilter(baseTask({ status: "done" }), { status: "queued" })).toBe(false);
  });

  it("status filter as array", () => {
    expect(
      matchesFilter(baseTask({ status: "running" }), {
        status: ["queued", "running"],
      })
    ).toBe(true);
  });

  it("assignee filter", () => {
    expect(matchesFilter(baseTask({ assignee: "alice" }), { assignee: "alice" })).toBe(true);
    expect(matchesFilter(baseTask({ assignee: "bob" }), { assignee: "alice" })).toBe(false);
  });

  it("hasLabel filter", () => {
    expect(
      matchesFilter(baseTask({ labels: ["priority-high"] }), { hasLabel: "priority-high" })
    ).toBe(true);
    expect(matchesFilter(baseTask({ labels: [] }), { hasLabel: "x" })).toBe(false);
  });

  it("hasAllLabels filter", () => {
    expect(
      matchesFilter(baseTask({ labels: ["a", "b", "c"] }), {
        hasAllLabels: ["a", "b"],
      })
    ).toBe(true);
    expect(
      matchesFilter(baseTask({ labels: ["a"] }), { hasAllLabels: ["a", "b"] })
    ).toBe(false);
  });
});
