/**
 * A task's `statusNote` says what a run is doing on it, so the board keeps it
 * only while the row is `running`. Before this, a run's last note ("Checking
 * the work…") stayed on a row that had ended, been requeued or been reclaimed,
 * and a screen showed a stopped run as still busy. Red on the parent commit:
 * every case below but the first fails, the note still on the row.
 */
import { describe, expect, it } from "vitest";
import { ticketForClaim, type Task, type TaskCollectionRef } from "../../src/tasks";
import { applyAbandonmentSettlement } from "../../src/tasks/collection/internal";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import { createFakeSequencerState } from "../helpers";

function board(collectionId: string): TaskCollectionRef {
  return createStateBackedTaskCollection({
    collectionId,
    state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} }),
  });
}

/** A board holding task `t`, claimed, with a run's note on it; and that claim. */
async function noted(id: string, maxAttempts = 1) {
  const collection = board(id);
  await collection.createTask({ id: "t", goal: "g", maxAttempts });
  const claim = ticketForClaim(collection.collectionId, (await collection.claim("w"))!);
  await collection.reportProgress!("t", { statusNote: "Checking the work…" }, { claim });
  return { collection, claim };
}

describe("a run's status note lives only while the row runs", () => {
  it("is kept while the run holds the row", async () => {
    const { collection } = await noted("note-running");
    expect(collection.get("t")).toMatchObject({ status: "running", statusNote: "Checking the work…" });
  });

  it("goes when the task finishes", async () => {
    const { collection, claim } = await noted("note-done");
    await collection.complete("t", "the result", { claim });
    expect(collection.get("t")?.status).toBe("done");
    expect(collection.get("t")?.statusNote).toBeUndefined();
  });

  it("goes when the attempt fails for good", async () => {
    const { collection, claim } = await noted("note-failed");
    await collection.fail("t", "boom", { claim });
    expect(collection.get("t")?.status).toBe("failed");
    expect(collection.get("t")?.statusNote).toBeUndefined();
  });

  it("goes when a failed attempt is queued for a retry: no run is on it until the next claim", async () => {
    const { collection, claim } = await noted("note-retry", 2);
    await collection.fail("t", "boom", { claim });
    expect(collection.get("t")?.status).toBe("queued");
    expect(collection.get("t")?.statusNote).toBeUndefined();
  });

  it("goes when a run whose lease lapsed has spent its abandonments and fails", async () => {
    const { collection } = await noted("note-abandoned");
    const running = collection.get("t") as Task;
    const failed = applyAbandonmentSettlement(running, running.leaseUntil! + 1, 1);
    expect(failed.status).toBe("failed");
    expect(failed.statusNote).toBeUndefined();
  });

  it("goes when a run whose lease lapsed is reclaimed", async () => {
    const { collection } = await noted("note-reclaimed");
    const lease = collection.get("t")!.leaseUntil!;
    expect(await collection.reclaim(lease + 1)).toBe(1);
    expect(collection.get("t")?.status).toBe("queued");
    expect(collection.get("t")?.statusNote).toBeUndefined();
  });
});
