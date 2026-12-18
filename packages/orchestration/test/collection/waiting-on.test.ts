/**
 * `parkTurn` (FIX-2077 D1, FIX-3301): a claimed task whose turn parks keeps its claim with no
 * lease, and says why one way: `waiting` on a hold, or `queued` for a turn it is owed.
 *
 * A lease means "a live worker holds this". A task waiting on a person, or
 * on work it filed, has no live worker, so the row drops its lease and is
 * `waiting` on the hold that names what releases it, and the reclaim (which
 * takes only rows whose lease ran out) leaves it alone: a waiting task is
 * never run twice. Admission takes the turn up again: `running`, with a lease.
 */
import { describe, expect, it } from "vitest";
import {
  isClaimable,
  ticketForClaim,
  type TaskClaimTicket,
  type TaskCollectionRef,
} from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import { createFakeResourceCollection, createFakeSequencerState } from "../helpers";
import type { TaskChangeEvent } from "../../src/tasks/collection/change-event";

interface Backing {
  collection: TaskCollectionRef;
  setNow: (n: number) => void;
  /** Every task-change the backing published. */
  events: TaskChangeEvent[];
}

async function sequencerBacking(): Promise<Backing> {
  let clock = 1000;
  const events: TaskChangeEvent[] = [];
  return {
    events,
    collection: createStateBackedTaskCollection({
      collectionId: "tasks",
      state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} }),
      now: () => clock,
      onChange: (event) => events.push(event),
    }),
    setNow: (n) => {
      clock = n;
    },
  };
}

async function resourceBacking(): Promise<Backing> {
  let clock = 1000;
  const events: TaskChangeEvent[] = [];
  return {
    events,
    collection: await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: createFakeResourceCollection(),
      now: () => clock,
      onChange: (event) => events.push(event),
    }),
    setNow: (n) => {
      clock = n;
    },
  };
}

describe.each([
  ["sequencer-backed", sequencerBacking],
  ["resource-backed", resourceBacking],
])("parkTurn (%s)", (_name, makeBacking) => {
  /** Claim `t` at t=1000 under a 10-second lease. */
  async function claimed(): Promise<Backing & { claim: TaskClaimTicket }> {
    const backing = await makeBacking();
    await backing.collection.createTask({ id: "t", goal: "t" });
    const task = (await backing.collection.claim("w", { leaseDurationMs: 10_000 }))!;
    return { ...backing, claim: ticketForClaim(backing.collection.collectionId, task) };
  }

  /** The kinds of the row's open holds: what it says it waits on. */
  const holdKinds = (task: { holds?: readonly { ask: { kind: string } }[] } | undefined) => (task?.holds ?? []).map((hold) => hold.ask.kind);

  it("a parked stop is waiting on its hold with no lease, so a reclaim past the old deadline leaves it", async () => {
    const { collection, claim, setNow } = await claimed();

    expect(await collection.parkTurn!("t", "suspended", { claim })).toEqual({ outcome: "recorded" });
    const held = collection.get("t")!;
    expect(held.status).toBe("waiting");
    expect(holdKinds(held)).toEqual(["suspended"]);
    expect(held.leaseUntil).toBeUndefined();

    setNow(1000 + 60_000);
    expect(isClaimable(held, () => undefined, collection.now())).toBe(false);
    expect(await collection.claim("w2", { leaseDurationMs: 10_000 })).toBeNull();
    expect(await collection.reclaim()).toBe(0);
    expect(collection.get("t")).toMatchObject({ status: "waiting", attempts: 1 });
  });

  // A screen redraws a task from its `task-change` items: a park or a take-up that moves the status
  // publishes one, or the screen shows the task running for its whole wait.
  it("a park and a take-up that move the status each publish a task-change; a write that keeps it publishes none", async () => {
    const { collection, claim, events } = await claimed();
    events.length = 0;
    await collection.parkTurn!("t", "children", { claim });
    await collection.parkTurn!("t", null, { claim, leaseUntil: 60_000 });
    expect(events.map((event) => [event.kind, event.prevStatus, event.task.status])).toEqual([
      ["parked", "running", "waiting"],
      ["parked", "waiting", "running"],
    ]);
    // Taken up again while running: no status moved, so nothing is published.
    await collection.parkTurn!("t", null, { claim, leaseUntil: 70_000 });
    expect(events).toHaveLength(2);
  });

  it("work it filed leaves it waiting on its children hold", async () => {
    const { collection, claim } = await claimed();
    await collection.parkTurn!("t", "children", { claim });
    expect(collection.get("t")).toMatchObject({ status: "waiting", leaseUntil: undefined });
    expect(holdKinds(collection.get("t"))).toEqual(["children"]);
  });

  it("a steer's turn leaves it queued for the turn it owes, which the claim takes on its attempt", async () => {
    const { collection, claim } = await claimed();
    await collection.parkTurn!("t", "steer", { claim, owesTurn: true });
    const queued = collection.get("t")!;
    expect(queued).toMatchObject({ status: "queued", turnOwed: true, leaseUntil: undefined });
    expect(holdKinds(queued)).toEqual([]);
    const next = await collection.claim("w", { leaseDurationMs: 10_000 });
    expect(next).toMatchObject({ id: "t", status: "running", attempts: 1 });
  });

  it("admission takes the turn up: running again, the hold off, a lease of the span the claim committed to", async () => {
    const { collection, claim, setNow } = await claimed();
    await collection.parkTurn!("t", "children", { claim });

    setNow(50_000);
    expect(await collection.parkTurn!("t", null, { claim, leaseUntil: 60_000 })).toEqual({ outcome: "recorded" });
    const admitted = collection.get("t")!;
    expect(admitted.status).toBe("running");
    expect(holdKinds(admitted)).toEqual([]);
    expect(admitted.leaseUntil).toBe(60_000);
    expect(admitted.leaseDurationMs).toBe(10_000);
  });

  it("keeps the request's answer as the output while it waits, unless a checkpoint was reported", async () => {
    const { collection, claim } = await claimed();
    await collection.parkTurn!("t", "children", { claim, answer: { output: "the answer" } });
    expect(collection.get("t")?.output).toBe("the answer");

    const other = await claimed();
    await other.collection.reportProgress!("t", { output: "checkpoint" }, { claim: other.claim });
    await other.collection.parkTurn!("t", "children", { claim: other.claim, answer: { output: "the answer" } });
    expect(other.collection.get("t")).toMatchObject({ output: "checkpoint", checkpointed: true });
  });

  it("refuses a request that does not hold the claim", async () => {
    const { collection, claim } = await claimed();
    const stale = { ...claim, attempt: claim.attempt + 1 };
    expect(await collection.parkTurn!("t", "suspended", { claim: stale })).toMatchObject({
      outcome: "declined",
      reason: "lost-claim",
    });
    expect(collection.get("t")).toMatchObject({ status: "running" });
  });

  it("a cancel ends it: an ended row keeps none of the board's holds", async () => {
    const { collection, claim } = await claimed();
    await collection.parkTurn!("t", "children", { claim });
    await collection.cancel("t", "no longer needed");
    expect(collection.get("t")).toMatchObject({ status: "cancelled" });
    expect(holdKinds(collection.get("t"))).toEqual([]);
  });

  it("refuses a complete while it waits: a waiting row settles only by cancel", async () => {
    const { collection, claim } = await claimed();
    await collection.parkTurn!("t", "children", { claim });
    expect(await collection.complete("t", "done", { claim, ifAllowed: true })).toMatchObject({ outcome: "declined", reason: "open-question" });
  });
});
