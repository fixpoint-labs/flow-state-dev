/**
 * Whether a followed pull request's close, sent to a task session, wakes it.
 *
 * Why it matters: a task that failed or was cancelled keeps its pull-request
 * follow narrowed to the close, so the session's record still learns the pull
 * request merged. That close must not run a turn, which would resume the
 * failed run. A follow-up chain shares one session, so the session's newest
 * task decides: a completed root under a failed follow-up still wakes nothing,
 * and a failed root under a completed follow-up wakes it as any close would.
 *
 * Against a hand-built context: the ledger the session's tasks are read from.
 */
import { describe, expect, it, vi } from "vitest";
import type { Task, TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";

let ledger: TaskCollectionRef | undefined;

vi.mock("../src/conversation-board/ledger", async (original) => {
  const { boardSessionFromBirthState } = await import("../src/conversation-board/birth-state-board");
  return {
    ...(await original<typeof import("../src/conversation-board/ledger")>()),
    // The board the birth state names: none without one, else the test's ledger.
    ledgerFromBirthState: async (ctx: Parameters<typeof boardSessionFromBirthState>[0]) =>
      boardSessionFromBirthState(ctx) === undefined ? undefined : ledger
  };
});

const { closesEndedTask } = await import("../src/messages/queue");

const PR_7 = { event: "pull-request", key: "github.com/acme/app/7" };

/** The session's tasks, oldest first: a root and its follow-ups, each run in session `s_task`. */
function chain(...statuses: Task["status"][]): void {
  const tasks = statuses.map(
    (status, i) =>
      ({ id: `t${i}`, status, createdAt: 1_000 + i, run: { sessionId: "s_task" }, ...(i === 0 ? {} : { followUpOf: "t0" }) }) as unknown as Task
  );
  ledger = { list: () => tasks } as unknown as TaskCollectionRef;
}

// The session's state names the root, as a follow-up's run leaves it.
const ctx = { session: { identity: { id: "s_task" }, state: { taskId: "t0", filingSessionId: "alice-conversation~0123456789abcdef" } }, resources: {} };

describe("a pull request's close delivered to a task session", () => {
  it("runs no turn when the session's newest task failed, though an earlier one completed", async () => {
    chain("completed", "errored");
    expect(await closesEndedTask(ctx as never, { closes: PR_7 })).toBe(true);
  });

  it("runs no turn when the only task was cancelled", async () => {
    chain("cancelled");
    expect(await closesEndedTask(ctx as never, { closes: PR_7 })).toBe(true);
  });

  it("runs a turn when the newest task completed, though an earlier one failed", async () => {
    chain("errored", "completed");
    expect(await closesEndedTask(ctx as never, { closes: PR_7 })).toBe(false);
  });

  it("runs a turn for a message that closes nothing", async () => {
    chain("errored");
    expect(await closesEndedTask(ctx as never, {})).toBe(false);
  });
});
