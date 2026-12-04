/**
 * A message delivered to a task session finds the task on the board the
 * session was opened for, however many of the owner's other boards hold a
 * task under the same id.
 *
 * Why it matters: a task id can be the filer's choice, so many conversations
 * can hold one. A read across sessions answers a page of them, which need not
 * hold the board this session works; then the message bypasses the task's
 * external wait, and a close never releases the stop it names.
 *
 * Against a real sequencer-backed board, read off a hand-built context.
 */
import { describe, expect, it, vi } from "vitest";
import { createStateBackedTaskCollection } from "@flow-state-dev/orchestration/internal";
import { ticketForClaim } from "@flow-state-dev/orchestration/tasks";
import type { TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";

const boards = new Map<string, TaskCollectionRef>();

vi.mock("../src/conversation-board/ledger", async (original) => {
  const { boardSessionFromBirthState } = await import("../src/conversation-board/birth-state-board");
  const boardAt = (session?: string) => (session === undefined ? undefined : boards.get(session));
  return {
    ...(await original<typeof import("../src/conversation-board/ledger")>()),
    // A page of other conversations holding a task under the same id, and not this session's.
    sessionsHoldingTask: async () => Array.from({ length: 50 }, (_, n) => `other-${n}`),
    conversationLedgerAt: async (_ctx: unknown, session?: string) => boardAt(session),
    ledgerFromBirthState: async (ctx: Parameters<typeof boardSessionFromBirthState>[0]) => boardAt(boardSessionFromBirthState(ctx))
  };
});

const { answerExternalWait } = await import("../src/messages/queue");

/** A board in memory: the two fields the sequencer backing reads. */
function memoryState() {
  let state: Record<string, unknown> = { tasks: {} };
  return {
    get state() {
      return state;
    },
    async atomicState(mutator: (s: Record<string, unknown>) => Record<string, unknown>) {
      state = { ...state, ...mutator(state) };
      return true;
    }
  };
}

/** Task `t1` on `session`'s board, run in `runSession`, waiting on its pull request. */
async function board(session: string, runSession: string) {
  const ref = await createStateBackedTaskCollection({ collectionId: "tasks", state: memoryState() as never, now: () => 1_000 });
  await ref.createTask({ id: "t1", goal: "fix the bug" });
  const claimed = (await ref.claim("coder", { leaseDurationMs: 10_000 }))!;
  const claim = ticketForClaim("tasks", claimed);
  await ref.linkRun("t1", { sessionId: runSession, requestId: `r_${session}`, attempt: 1, startedAt: 1_000 } as never, { claim });
  await ref.awaitExternal!("t1", { prompt: "Waiting for pull request #7 to merge or close.", events: [{ event: "pull-request", key: "github.com/acme/app/7" }] }, { claim });
  boards.set(session, ref);
  return ref;
}

describe("a message to a task session, when many boards hold its task's id", () => {
  it("answers the wait on the board the session was opened for", async () => {
    for (let n = 0; n < 50; n += 1) await board(`other-${n}`, `s_other_${n}`);
    const own = await board("alice-conversation", "s_task");
    const ctx = {
      session: { identity: { id: "s_task" }, state: { taskId: "t1", filingSessionId: "alice-conversation~0123456789abcdef" } },
      resources: {}
    };
    expect(await answerExternalWait(ctx as never, { id: "msg_1", from: "github.reviewer", text: "Requested changes" })).toBe(true);
    expect(own.get("t1")!.steers).toEqual([expect.objectContaining({ message: "Requested changes", from: "service" })]);
  });
});
