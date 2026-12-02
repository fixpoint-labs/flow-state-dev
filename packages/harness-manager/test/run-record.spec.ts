/**
 * The run record: its two key vocabularies, and obligation A's fence.
 *
 * The fence is tested at its own seam with fake collections, because the thing
 * under test is a RELATIONSHIP between two rows at one instant — the board's
 * claim and the run row's marker disagreeing — and staging that through a live
 * board would mean racing a lease renewal to reproduce it.
 */
import { describe, expect, it } from "vitest";
import type { BlockContext } from "@flow-state-dev/core/types";
import {
  RUNS,
  openRunRecord,
  runTopic,
  runTopicPrefix,
  writeRunRecord,
  type AttemptIdentity,
  type RunRecordState,
} from "../src/run-record";

const BOARD = "conductor-tasks-test";
const ISSUE = "FIX-1219";
const PHASE = "implement";
const EPIC = "conductor-tasks-test-epic";
const TOPIC = runTopic(EPIC, ISSUE, PHASE);
const TASK = "task_1";
/** What every run here opens with; these tests read the keys and the fence, not these values. */
const OPENED = { workspacePath: "/w/a", branch: "b", childSessionId: "sess_run", chainRoot: "task_a" };

/**
 * A collection that keys and merges the way a real one does.
 *
 * The pattern prefix is prepended here exactly as `resolveCollectionKey` does,
 * so `path` is the STORAGE key and the doubled-prefix bug is visible rather than
 * abstracted away. `upsert` patch-merges, which is what makes the clearing rule
 * necessary in the first place.
 */
function fakeCollection(prefix: string) {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    rows,
    async getOptional(key: string) {
      const stored = rows.get(key);
      return stored === undefined
        ? undefined
        : { state: stored, path: `${prefix}/${key}` };
    },
    async upsert(key: string, update: Record<string, unknown>) {
      rows.set(key, { ...rows.get(key), ...update });
      return { state: rows.get(key), path: `${prefix}/${key}` };
    },
    async list(keyPrefix?: string) {
      return [...rows.entries()]
        .filter(([key]) => keyPrefix === undefined || key.startsWith(keyPrefix))
        .map(([key, state]) => ({ state, path: `${prefix}/${key}` }));
    },
  };
}

/** A context carrying just the two collections the fence reads. */
function contextWith(runs: ReturnType<typeof fakeCollection>, board: ReturnType<typeof fakeCollection>) {
  return { resources: { [RUNS]: runs, [BOARD]: board } } as unknown as BlockContext;
}

function identity(attempt: number): AttemptIdentity {
  return { taskId: TASK, attempt, topic: TOPIC, boardCollectionId: BOARD };
}

/** A board row as a claim leaves it. */
function claimed(attempts: number, status = "in_progress") {
  return { id: TASK, status, attempts };
}

describe("the run record — the two key vocabularies", () => {
  it("resolves what it is written with, in both spellings", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    await board.upsert(TASK, claimed(1));
    const ctx = contextWith(runs, board);

    await openRunRecord(ctx, identity(1), OPENED);

    // Written and read by the BARE topic.
    expect(await runs.getOptional(TOPIC)).toBeDefined();
    // A prefix listing of one issue's phases takes the bare prefix too.
    expect(await runs.list(runTopicPrefix(EPIC, ISSUE))).toHaveLength(1);

    // And the STORAGE key it produced carries the prefix exactly once. A
    // doubled `runs/runs/…` is the failure this pins, and every read written
    // the same wrong way would agree with it — which is why the literal is
    // asserted rather than a round trip.
    const stored = (await runs.getOptional(TOPIC))!.path;
    expect(stored).toBe(`runs/${EPIC}/${ISSUE}/${PHASE}`);
    // Which is what a route's `topicPrefix=runs/<epic>/<issue>/` then matches.
    expect(stored.startsWith(`runs/${runTopicPrefix(EPIC, ISSUE)}`)).toBe(true);
  });
});

describe("the run record — obligation A", () => {
  /**
   * **The restaged behaviour.** The original staged the older attempt writing
   * *after* the replacement already wrote — an ordering the real sequence
   * cannot produce, because the replacement spends that window WAITING for
   * ownership of the checkout and has not reached this row yet. A check that
   * cannot fire is not a check.
   *
   * This stages the ordering the reclaim actually produces: the board has
   * already moved to attempt 2 (the counter is incremented inside the claim
   * write, before anything is dispatched), the replacement has not yet opened
   * the row, and the displaced attempt 1 — still alive, still unaware — writes
   * its verdict.
   *
   * A row-local fence PERMITS this write: the row carries attempt 1's own
   * marker, and such a fence has to permit same-attempt progress or the live
   * attempt could never write at all. Only a fence that reads the board refuses
   * it. Verified by reverting `writeRunRecord` to a row-local check and watching
   * this go red.
   */
  it("refuses a displaced attempt's write while the row still carries its own marker", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    // Attempt 1 claims and opens the row.
    await board.upsert(TASK, claimed(1));
    await openRunRecord(ctx, identity(1), OPENED);

    // The lease lapses and attempt 2 is claimed. The board's counter moves; the
    // run row does not, because attempt 2 is still waiting for the checkout.
    await board.upsert(TASK, claimed(2));
    const rowBefore = (await runs.getOptional(TOPIC))!.state as RunRecordState;
    expect(rowBefore.attempt).toBe(1);

    // Attempt 1, still running, writes its verdict.
    const verdict = await writeRunRecord(ctx, identity(1), {
      outcome: "succeeded",
      sessionId: "sess_displaced",
      reason: "attempt 1 thinks it finished",
    });

    expect(verdict).toBe("refused");
    const after = (await runs.getOptional(TOPIC))!.state as RunRecordState;
    expect(after.sessionId).toBeNull();
    expect(after.outcome).toBe("running");
    expect(after.reason).toBeNull();
  });

  it("still refuses once the replacement HAS opened the row", async () => {
    // The other half of the same window — the replacement got the checkout
    // first. Both orderings must refuse, and the row must read the
    // replacement's values afterwards.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, claimed(1));
    await openRunRecord(ctx, identity(1), OPENED);
    await board.upsert(TASK, claimed(2));
    await openRunRecord(ctx, identity(2), OPENED);
    await writeRunRecord(ctx, identity(2), { sessionId: "sess_live" });

    expect(await writeRunRecord(ctx, identity(1), { sessionId: "sess_stale" })).toBe(
      "refused",
    );
    const after = (await runs.getOptional(TOPIC))!.state as RunRecordState;
    expect(after.attempt).toBe(2);
    expect(after.sessionId).toBe("sess_live");
  });

  it("permits the live attempt's own progress", async () => {
    // The constraint that rules out the naive "refuse anything that is not
    // strictly newer": one attempt writes its row several times.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, claimed(3));
    expect(await openRunRecord(ctx, identity(3), OPENED)).toBe(
      "applied",
    );
    expect(await writeRunRecord(ctx, identity(3), { sessionId: "s" })).toBe("applied");
    expect(await writeRunRecord(ctx, identity(3), { outcome: "succeeded" })).toBe("applied");
  });

  it("refuses a write once the row is no longer in a status an attempt owns", async () => {
    // The counter alone is not ownership: `reclaim()` returns a row to
    // `pending` WITHOUT touching `attempts`, so in the window before the next
    // claim a displaced worker matches the counter by construction.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, claimed(1));
    await openRunRecord(ctx, identity(1), OPENED);
    await board.upsert(TASK, claimed(1, "pending"));

    expect(await writeRunRecord(ctx, identity(1), { sessionId: "s" })).toBe("refused");
  });

  it("refuses a write once this attempt's lease has lapsed", async () => {
    // The substrate refuses a SETTLEMENT on a lapsed lease exactly as it
    // refuses one on a lost claim — both are `"lost-claim"`. A fence that took
    // only the status half would admit the write the substrate rejects, and the
    // two would then disagree in the one direction that matters: an open board
    // row beside a run record reading `succeeded`.
    //
    // Note the counter and the status both still MATCH here. The lease is the
    // only thing separating this attempt from a live one, which is what makes
    // this the conjunct rather than a restatement of the two above.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, claimed(1));
    await openRunRecord(ctx, identity(1), OPENED);
    await board.upsert(TASK, { ...claimed(1), leaseUntil: Date.now() - 1_000 });

    expect(await writeRunRecord(ctx, identity(1), { outcome: "succeeded" })).toBe("refused");
  });

  it("still applies a write while the lease is live", async () => {
    // The other half of the same rule. A refusal condition that fires on every
    // row would pass the test above while breaking every real run, so the
    // live-lease case is asserted rather than assumed.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, { ...claimed(1), leaseUntil: Date.now() + 60_000 });
    await openRunRecord(ctx, identity(1), OPENED);

    expect(await writeRunRecord(ctx, identity(1), { outcome: "succeeded" })).toBe("applied");
  });

  it("still applies a write to a running row held on a question, which holds no lease", async () => {
    // A row waiting on a person is not waiting on a lease: its question
    // dropped the lease (FIX-2133), and the substrate reads a row with none as
    // not lapsed. A mirror that read it as lapsed would refuse every write from
    // the run that asked.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, claimed(1));
    await openRunRecord(ctx, identity(1), OPENED);
    const { leaseUntil: _lease, ...held } = claimed(1) as Record<string, unknown>;
    await board.upsert(TASK, held as never);

    expect(await writeRunRecord(ctx, identity(1), { reason: "asked" })).toBe("applied");
  });
});

describe("the run record — the clearing rule", () => {
  it("clears the previous attempt's metadata when a new attempt opens", async () => {
    // `upsert` patch-merges, so a field an update omits survives. Writing only
    // what this attempt can report would leave attempt 1's session id and cost
    // beside attempt 2's outcome — a row claiming to describe a run it does not
    // describe.
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);

    await board.upsert(TASK, claimed(1));
    await openRunRecord(ctx, identity(1), OPENED);
    await writeRunRecord(ctx, identity(1), {
      sessionId: "sess_one",
      finalMessage: "attempt one said this",
      costUsd: 1.25,
      outcome: "failed",
      reason: "ran out of turns",
    });

    await board.upsert(TASK, claimed(2));
    await openRunRecord(ctx, identity(2), OPENED);

    const row = (await runs.getOptional(TOPIC))!.state as RunRecordState;
    expect(row.sessionId).toBeNull();
    expect(row.finalMessage).toBeNull();
    expect(row.costUsd).toBeNull();
    expect(row.reason).toBeNull();
    // The checkout and branch are re-stated, not cleared — they describe the
    // issue-phase, not the attempt.
    expect(row.workspacePath).toBe("/w/a");
    expect(row.attempt).toBe(2);
  });
});

describe("two epics on one issue-phase get different run rows", () => {
  // The half that made this a WRONG answer rather than a missing one: without
  // the discriminator, either epic's manager overwrites the other's checkout,
  // session, cost and outcome, and `status` returns `run:` present and
  // belonging to someone else.
  it("resolves distinct topics and distinct storage keys", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(TASK, claimed(1));

    const alpha = runTopic("conductor-tasks-alpha", ISSUE, PHASE);
    const beta = runTopic("conductor-tasks-beta", ISSUE, PHASE);
    expect(alpha).not.toBe(beta);

    await writeRunRecord(ctx, { ...identity(1), topic: alpha }, { sessionId: "sess_alpha" });
    await writeRunRecord(ctx, { ...identity(1), topic: beta }, { sessionId: "sess_beta" });

    // Neither overwrote the other.
    expect(((await runs.getOptional(alpha))!.state as RunRecordState).sessionId).toBe(
      "sess_alpha",
    );
    expect(((await runs.getOptional(beta))!.state as RunRecordState).sessionId).toBe(
      "sess_beta",
    );
    // And each key stays under `runs/`, exactly once.
    expect((await runs.getOptional(alpha))!.path).toBe(`runs/${alpha}`);
  });

  it("still lists one epic's phases without seeing the other's", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(TASK, claimed(1));

    await writeRunRecord(
      ctx,
      { ...identity(1), topic: runTopic("conductor-tasks-alpha", ISSUE, PHASE) },
      { sessionId: "a" },
    );
    await writeRunRecord(
      ctx,
      { ...identity(1), topic: runTopic("conductor-tasks-beta", ISSUE, PHASE) },
      { sessionId: "b" },
    );

    expect(await runs.list(runTopicPrefix("conductor-tasks-alpha", ISSUE))).toHaveLength(1);
  });
});

describe("two turns of one attempt (FIX-2133 D3)", () => {
  // An answered question owes its task one more turn on the same attempt, so
  // the attempt alone no longer tells the asking run from the answer's run.
  it("refuses the earlier turn's write once a later turn of the attempt has opened the record", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(TASK, { ...claimed(1), turn: 1 });
    expect(await openRunRecord(ctx, { ...identity(1), turn: 1 }, OPENED)).toBe("applied");

    // The answer's turn claims the row and opens the record on the same attempt.
    await board.upsert(TASK, { ...claimed(1), turn: 2 });
    expect(await openRunRecord(ctx, { ...identity(1), turn: 2 }, OPENED)).toBe("applied");

    // The board row's turn has moved on, and so has the record's.
    expect(await writeRunRecord(ctx, { ...identity(1), turn: 1 }, { sessionId: "late" })).toBe("refused");
    // Read against a board row that still shows the earlier turn, the record alone refuses it.
    await board.upsert(TASK, { ...claimed(1), turn: 1 });
    expect(await writeRunRecord(ctx, { ...identity(1), turn: 1 }, { sessionId: "late" })).toBe("refused");
    expect(((await runs.getOptional(TOPIC))!.state as RunRecordState).sessionId).toBeNull();
  });

  it("compares turns within one task: a task filed again under the same id opens its record at turn 1", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(TASK, { ...claimed(1), turn: 2, incarnationId: "first" });
    expect(await openRunRecord(ctx, { ...identity(1), turn: 2, incarnationId: "first" }, OPENED)).toBe("applied");

    // Deleted and filed again under the same id: a new task, on its first attempt's first turn.
    await board.upsert(TASK, { ...claimed(1), turn: 1, incarnationId: "second" });
    expect(await openRunRecord(ctx, { ...identity(1), turn: 1, incarnationId: "second" }, OPENED)).toBe("applied");
    // The old task's late write is refused by the board row, which is the new task's.
    expect(await writeRunRecord(ctx, { ...identity(1), turn: 2, incarnationId: "first" }, { sessionId: "old" })).toBe("refused");
  });

  it("compares attempts within one task: a task filed again under the same id opens its record at attempt 1", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(TASK, { ...claimed(3), incarnationId: "first" });
    expect(await openRunRecord(ctx, { ...identity(3), incarnationId: "first" }, OPENED)).toBe("applied");

    // Deleted and filed again under the same id: a new task, on its first attempt.
    await board.upsert(TASK, { ...claimed(1), incarnationId: "second" });
    expect(await openRunRecord(ctx, { ...identity(1), incarnationId: "second" }, OPENED)).toBe("applied");
    expect(((await runs.getOptional(TOPIC))!.state as RunRecordState).attempt).toBe(1);
    // The old task's late write is refused by the board row, which is the new task's.
    expect(await writeRunRecord(ctx, { ...identity(3), incarnationId: "first" }, { sessionId: "old" })).toBe("refused");
  });

  it("still refuses an earlier attempt of the same task", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(TASK, { ...claimed(2), incarnationId: "first" });
    expect(await openRunRecord(ctx, { ...identity(2), incarnationId: "first" }, OPENED)).toBe("applied");

    // The board read is stale (the monotonic backstop's window): it still shows attempt 1.
    await board.upsert(TASK, { ...claimed(1), incarnationId: "first" });
    expect(await writeRunRecord(ctx, { ...identity(1), incarnationId: "first" }, { sessionId: "stale" })).toBe("refused");
  });
});

describe("a follow-up continuing its root's record", () => {
  // A follow-up opens its root's record with attempts of its own, so the record alone cannot tell a stale
  // root attempt from a live one: two tasks' attempts are two counters. The board fence on the writer's own
  // task is what refuses a root attempt that is over, whatever attempt the follow-up is on.
  const ROOT = "task_root";
  const FOLLOW_UP = "task_root-f1";
  const as = (taskId: string, attempt: number): AttemptIdentity => ({ ...identity(attempt), taskId });

  async function followUpOpened(rootAttempt: number) {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(ROOT, { id: ROOT, status: "in_progress", attempts: rootAttempt, leaseUntil: Date.now() + 60_000 });
    expect(await openRunRecord(ctx, as(ROOT, rootAttempt), OPENED)).toBe("applied");
    await board.upsert(FOLLOW_UP, { id: FOLLOW_UP, status: "in_progress", attempts: 1 });
    expect(await openRunRecord(ctx, as(FOLLOW_UP, 1), OPENED)).toBe("applied");
    return { runs, board, ctx };
  }

  it("refuses a late write of a root attempt whose lease lapsed, on the attempt number the follow-up is on", async () => {
    const { runs, board, ctx } = await followUpOpened(1);
    await board.upsert(ROOT, { leaseUntil: Date.now() - 1_000 });
    expect(await writeRunRecord(ctx, as(ROOT, 1), { sessionId: "zombie", outcome: "failed" })).toBe("refused");
    expect((await runs.getOptional(TOPIC))!.state).toMatchObject({ taskId: FOLLOW_UP, outcome: "running", sessionId: null });
  });

  it("refuses a late write of a root attempt another attempt took over, or of a root that settled", async () => {
    const { board, ctx } = await followUpOpened(2);
    await board.upsert(ROOT, { attempts: 3 });
    expect(await writeRunRecord(ctx, as(ROOT, 2), { sessionId: "zombie" })).toBe("refused");
    await board.upsert(ROOT, { attempts: 2, status: "completed" });
    expect(await writeRunRecord(ctx, as(ROOT, 2), { sessionId: "zombie" })).toBe("refused");
  });

  it("applies the follow-up's own writes, though the root's record carried a later attempt", async () => {
    const { runs, ctx } = await followUpOpened(3);
    expect(await writeRunRecord(ctx, as(FOLLOW_UP, 1), { sessionId: "follow-up" })).toBe("applied");
    expect((await runs.getOptional(TOPIC))!.state).toMatchObject({ taskId: FOLLOW_UP, attempt: 1, sessionId: "follow-up" });
  });
});

describe("a stale attempt's write that lands after a follow-up took the record over", () => {
  // The board read and the record write are two steps. A root attempt can read its task live, pause, and
  // write only after a replacement settled the root and a follow-up opened the shared record. The record
  // then names the follow-up, so the attempt and turn fences (one task's counters) say nothing; without a
  // rule across tasks, the stale root write lands on the follow-up's live run.
  const ROOT = "task_root";
  const FOLLOW_UP = "task_root-f1";
  const as = (taskId: string, attempt: number): AttemptIdentity => ({ ...identity(attempt), taskId });

  it("refuses a root write that read its task live, once a follow-up has opened the record", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(ROOT, { id: ROOT, status: "in_progress", attempts: 1, leaseUntil: Date.now() + 60_000 });
    expect(await openRunRecord(ctx, as(ROOT, 1), OPENED)).toBe("applied");

    // The stale attempt's board read answers live; by the time it writes, the root settled and the follow-up opened.
    const liveRoot = { id: ROOT, status: "in_progress", attempts: 1, leaseUntil: Date.now() + 60_000 };
    const stale: AttemptIdentity = {
      ...as(ROOT, 1),
      readBoardRow: async () => {
        await board.upsert(ROOT, { status: "completed" });
        await board.upsert(FOLLOW_UP, { id: FOLLOW_UP, status: "in_progress", attempts: 1 });
        expect(await openRunRecord(ctx, as(FOLLOW_UP, 1), { ...OPENED, childSessionId: "sess_follow_up" })).toBe("applied");
        return liveRoot;
      },
    };
    expect(await writeRunRecord(ctx, stale, { sessionId: "zombie", outcome: "failed" })).toBe("refused");
    expect((await runs.getOptional(TOPIC))!.state).toMatchObject({ taskId: FOLLOW_UP, outcome: "running", sessionId: null });
  });

  it("still lets a follow-up's opening write take its root's record over", async () => {
    const runs = fakeCollection(RUNS);
    const board = fakeCollection(BOARD);
    const ctx = contextWith(runs, board);
    await board.upsert(ROOT, { id: ROOT, status: "completed", attempts: 1 });
    await runs.upsert(TOPIC, { taskId: ROOT, attempt: 1, outcome: "succeeded" });
    await board.upsert(FOLLOW_UP, { id: FOLLOW_UP, status: "in_progress", attempts: 1 });
    // Only an open takes a record over: the follow-up's other writes wait for its open.
    expect(await writeRunRecord(ctx, as(FOLLOW_UP, 1), { sessionId: "early" })).toBe("refused");
    expect(await openRunRecord(ctx, as(FOLLOW_UP, 1), OPENED)).toBe("applied");
    expect(await writeRunRecord(ctx, as(FOLLOW_UP, 1), { sessionId: "follow-up" })).toBe("applied");
    expect((await runs.getOptional(TOPIC))!.state).toMatchObject({ taskId: FOLLOW_UP, sessionId: "follow-up" });
  });
});
