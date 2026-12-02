// FIX-3008.
/**
 * A followed pull request's close ends a task's stop that names it.
 *
 * Why it matters: a coding task's review of work already on a pull request is
 * a stop for the user. A message to a task held on one queues behind it until
 * someone answers, so the pull request's merge never reached the review, and
 * the task sat "waiting on you" after the work had landed. A close that names
 * the pull request the stop names now ends the stop, without cancelling the
 * task, and the run reads the pull request. Anything else is left to the queue.
 *
 * Against a hand-built context: the ledger the session's task is read from,
 * and the host's `resumeWait`, recorded.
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

const { releaseStopOnClose } = await import("../src/messages/queue");

const PR_7 = { event: "pull-request", key: "github.com/acme/app/7" };

/** Task `t1` in session `s_task`, held on a review stop that names `closedBy` (none: a stop stored before stops named any). */
function heldOnReview(closedBy?: ReadonlyArray<{ event: string; key: string }>): void {
  const task = {
    id: "t1",
    status: "in_progress",
    run: { sessionId: "s_task" },
    holds: [
      {
        id: "susp_1",
        actor: "user",
        openedAt: 1_000,
        source: {
          kind: "suspension",
          requestId: "r_run",
          suspensionId: "susp_1",
          ...(closedBy === undefined ? {} : { closedBy: closedBy.map((r) => ({ by: "event", ...r })) })
        }
      }
    ]
  } as unknown as Task;
  ledger = { list: () => [task] } as unknown as TaskCollectionRef;
}

/** A task session's context whose host records each resume, answering `answer`. */
function context(answer: { ok: true } | { ok: false; refused: string; detail: string } = { ok: true }) {
  const resumes: unknown[] = [];
  const ctx = {
    session: { identity: { id: "s_task" }, state: { taskId: "t1", filingSessionId: "alice-conversation~0123456789abcdef" } },
    resources: {},
    requestHost: {
      resumeWait: async (input: unknown) => {
        resumes.push(input);
        return answer;
      }
    }
  };
  return { ctx, resumes };
}

describe("a pull request's close delivered to a task session", () => {
  it("ends the review stop that names that pull request, without cancelling the task", async () => {
    heldOnReview([PR_7]);
    const { ctx, resumes } = context();
    expect(await releaseStopOnClose(ctx as never, { closes: PR_7 })).toBe(true);
    // A stop-only cancel: no `taskCancelled`, so the task goes on and the run reads the pull request.
    expect(resumes).toEqual([{ suspension: { requestId: "r_run", suspensionId: "susp_1" }, outcome: { cancelled: true } }]);
  });

  it("counts a copy of the close as taken once the stop already ended", async () => {
    heldOnReview([PR_7]);
    const { ctx } = context({ ok: false, refused: "already-resolved", detail: "answered" });
    expect(await releaseStopOnClose(ctx as never, { closes: PR_7 })).toBe(true);
  });

  it("leaves the stop alone on another pull request's close", async () => {
    heldOnReview([PR_7]);
    const { ctx, resumes } = context();
    expect(await releaseStopOnClose(ctx as never, { closes: { event: "pull-request", key: "github.com/acme/app/8" } })).toBe(false);
    expect(resumes).toEqual([]);
  });

  it("leaves a message that closes nothing to the queue", async () => {
    heldOnReview([PR_7]);
    const { ctx, resumes } = context();
    expect(await releaseStopOnClose(ctx as never, {})).toBe(false);
    expect(resumes).toEqual([]);
  });

  // BP-030: a stop mirrored before stops named their events names none, and waits for the user as before.
  it("leaves a stored stop that names no events to the queue", async () => {
    heldOnReview();
    const { ctx, resumes } = context();
    expect(await releaseStopOnClose(ctx as never, { closes: PR_7 })).toBe(false);
    expect(resumes).toEqual([]);
  });

  it("ends nothing from a session that runs no task", async () => {
    heldOnReview([PR_7]);
    const { ctx, resumes } = context();
    expect(await releaseStopOnClose({ ...ctx, session: { identity: { id: "s_chat" }, state: {} } } as never, { closes: PR_7 })).toBe(false);
    expect(resumes).toEqual([]);
  });
});
