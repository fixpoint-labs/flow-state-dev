/**
 * BR-12 for every status the task substrate ships; which worker holds a row;
 * BR-15's "done rows are left out".
 *
 * The status list is the substrate's own enum, not a copy: a status added
 * there lands here and must be placed, or this fails.
 */
import { describe, expect, it } from "vitest";
import { taskStatusSchema, waitsForRelease } from "@flow-state-dev/orchestration/tasks";
import { COLUMNS, columnFor, isDone } from "../src/lib/columns";
import { boardTaskOf } from "@flow-state-dev/workforce/browser";
import { openBoardTasks } from "../src/lib/inbox";
import { workerFor } from "../src/lib/shift";
import type { BoardTaskView } from "../src/lib/boards";
import { toWorker } from "../src/lib/workers";

/** Where BR-12 puts each shipped status. */
const EXPECTED: Record<string, (typeof COLUMNS)[number]> = {
  queued: "QUEUED",
  waiting: "RUNNING",
  running: "RUNNING",
  failed: "NEEDS YOU",
  done: "DONE",
  cancelled: "DONE",
};

describe("BR-12: a row's column", () => {
  it("draws the five columns in v2's order: IN REVIEW before NEEDS YOU (v2:1327)", () => {
    expect([...COLUMNS]).toEqual(["QUEUED", "RUNNING", "IN REVIEW", "NEEDS YOU", "DONE"]);
  });

  it("places every shipped status", () => {
    const shipped = taskStatusSchema.options;
    expect([...shipped].sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const status of shipped) expect([status, columnFor(status)]).toEqual([status, EXPECTED[status]]);
  });

  it("tags a task held for its filer's release, and nothing else, and puts it in QUEUED", () => {
    const release = { id: "board:release", actor: "system", openedAt: 1, source: { kind: "board" }, ask: { kind: "release", prompt: "Held until released." } } as const;
    const children = { ...release, id: "board:children", ask: { kind: "children", prompt: "Waits on the work it filed." } } as const;
    expect(waitsForRelease({ status: "waiting", holds: [release] })).toBe(true);
    expect(waitsForRelease({ status: "waiting", holds: [children] })).toBe(false);
    expect(taskStatusSchema.options.filter((status) => waitsForRelease({ status }))).toEqual([]);
    expect(columnFor("waiting", [release])).toBe("QUEUED");
  });

  it("IN REVIEW holds no shipped status", () => {
    expect(taskStatusSchema.options.filter((s) => columnFor(s) === "IN REVIEW")).toEqual([]);
  });

  it("done is exactly done and cancelled", () => {
    expect(taskStatusSchema.options.filter(isDone).sort()).toEqual(["cancelled", "done"]);
  });
});

const row = (status: string, assignee: string | null, id = status): BoardTaskView =>
  boardTaskOf("s_1.tasks", "s_1", id, { id, title: id, status, assignee });

describe("which worker holds a row, when a bare name is in more than one team", () => {
  const ops = toWorker({ id: "ops.builder", kind: "worker" })!;
  const eng = toWorker({ id: "eng.builder", kind: "worker" })!;
  const rowFor = (assignee: string) => boardTaskOf("s_1.tasks", "s_1", "r", { id: "r", title: "r", status: "running", assignee });

  it("attributes the row to no worker, never to several", () => {
    const roster = [ops, eng];
    expect(workerFor(roster, rowFor("builder"))).toBeUndefined();
  });

  it("resolves a name only one worker carries", () => {
    const roster = [ops, toWorker({ id: "eng.reviewer", kind: "worker" })!];
    expect(workerFor(roster, rowFor("builder"))?.id).toBe("ops.builder");
  });

  it("a full worker id always wins", () => {
    const roster = [ops, eng];
    expect(workerFor(roster, rowFor("ops.builder"))?.id).toBe("ops.builder");
  });
});

describe("BR-15: Tasks leaves done rows out (BR-27)", () => {
  it("keeps every open row and drops done ones", () => {
    // The inbox view's tasks, as Tasks draws them (`openBoardTasks`).
    const tasks = taskStatusSchema.options.map((s) => ({ ...row(s, "builder"), owner: "@builder" }));
    expect(openBoardTasks({ items: [], tasks }).map((r) => r.status).sort()).toEqual(["failed", "queued", "running", "waiting"]);
  });
});
