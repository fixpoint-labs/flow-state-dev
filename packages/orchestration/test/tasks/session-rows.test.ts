/**
 * The rows that run in one session (FIX-2160): its tasks and their follow-ups.
 *
 * Why it matters: a message about a coding task is refused while any row in
 * the task's session is open, and a follow-up waiting to start has no run link
 * of its own yet. A reader that kept only rows linked to the session would let
 * a message resume the coding session the follow-up is about to resume.
 */
import { describe, expect, it } from "vitest";
import type { Task, TaskCollectionRef } from "../../src/tasks";
import { tasksInSession } from "../../src/tasks/helpers/session-rows";

const row = (id: string, over: Partial<Task> = {}) => ({ id, status: "done", ...over }) as Task;
const ledger = (rows: Task[]) => ({ list: () => rows }) as unknown as TaskCollectionRef;

describe("tasksInSession", async () => {
  it("keeps a linked task and its follow-up waiting to start, and nothing else", async () => {
    const rows = [
      row("root", { run: { sessionId: "s1" } as Task["run"] }),
      row("next", { status: "queued", followUpOf: "root" }),
      row("other", { run: { sessionId: "s2" } as Task["run"] }),
      row("loose", { status: "queued" }),
    ];

    expect((await tasksInSession(ledger(rows), "s1")).map((task) => task.id)).toEqual(["root", "next"]);
  });

  it("finds the chain from a follow-up that ran there, as well as from its root", async () => {
    const rows = [
      row("root", { run: { sessionId: "s0" } as Task["run"] }),
      row("next", { followUpOf: "root", run: { sessionId: "s1" } as Task["run"] }),
    ];

    expect((await tasksInSession(ledger(rows), "s1")).map((task) => task.id)).toEqual(["root", "next"]);
  });

  it("is empty for a session no row ran in", async () => {
    expect(await tasksInSession(ledger([row("loose", { status: "queued" })]), "s1")).toEqual([]);
  });
});
