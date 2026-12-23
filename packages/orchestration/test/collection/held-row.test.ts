/**
 * A held row and the release that starts it (FIX-1875 S3; `release` since
 * FIX-2080 D1, the one release since FIX-2083).
 *
 * A row filed held doesn't start until something releases it, and no claimer
 * takes it before. No caller-patchable surface reaches the status.
 */
import { describe, expect, it } from "vitest";
import {
  type Task,
  type TaskCollectionRef,
} from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import type { TaskChangeEvent } from "../../src/tasks/collection/change-event";
import { createFakeResourceCollection, createFakeSequencerState } from "../helpers";

type Backing = { tasks: TaskCollectionRef; events: TaskChangeEvent[] };

async function sequencerBacking(): Promise<Backing> {
  const events: TaskChangeEvent[] = [];
  const sequencer = createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} });
  const tasks = createStateBackedTaskCollection({
    collectionId: "tasks",
    state: sequencer,
    onChange: (event) => events.push(event),
    now: () => 1000,
  });
  return { tasks, events };
}

async function resourceBacking(): Promise<Backing> {
  const events: TaskChangeEvent[] = [];
  const tasks = await createResourceBackedTaskCollection({
    collectionId: "tasks",
    collection: createFakeResourceCollection(),
    onChange: (event) => events.push(event),
    now: () => 1000,
  });
  return { tasks, events };
}

const BACKINGS = [
  ["sequencer-backed", sequencerBacking],
  ["resource-backed", resourceBacking],
] as const;

describe.each(BACKINGS)("a held row (%s)", (_name, makeBacking) => {
  it("files held only when asked, so a plain add is ready as before", async () => {
    const { tasks } = await makeBacking();
    await tasks.createTask({ id: "ready", goal: "g", assignee: "ops" });
    await tasks.createTask({ id: "held", goal: "g", assignee: "ops", held: true });
    expect(tasks.get("ready")!.status).toBe("queued");
    expect(tasks.get("held")!.status).toBe("waiting");
  });

  // A waiting row is released only by closing its last hold: filed waiting with none, nothing
  // would ever start it, so the filing is refused and nothing is written.
  it("refuses a filing that asks to wait on nothing", async () => {
    const { tasks } = await makeBacking();
    await expect(tasks.createTask({ id: "stuck", goal: "g", assignee: "ops", status: "waiting" })).rejects.toThrow(/can't be waiting with no open hold/);
    expect(tasks.get("stuck")).toBeUndefined();
  });

  it("keeps the status out of reach of every caller-patchable write", async () => {
    const { tasks } = await makeBacking();
    await tasks.createTask({ id: "t", goal: "g", assignee: "ops", held: true });
    await tasks.patchMetadata("t", { status: "queued" });
    await tasks.setAssignee("t", "writer");
    const row = tasks.get("t") as Task;
    expect(row.status).toBe("waiting");
    expect(row.assignee).toBe("writer");
    expect(row.metadata).toEqual({ status: "queued" });
  });
});

// A held row gates every claimer of the collection, not only the board that
// files it: a plain drain or a row action claims through the substrate's
// admission, and one that took a held row would start work nobody released.
describe.each(BACKINGS)("a claimer with no start test of its own (%s)", (_name, makeBacking) => {
  it("never claims a held row, and claims it once it is released", async () => {
    const { tasks } = await makeBacking();
    await tasks.createTask({ id: "t", goal: "g", assignee: "ops", held: true });
    expect(await tasks.claim("w", { leaseDurationMs: 10_000 })).toBeNull();
    expect(tasks.get("t")!.status).toBe("waiting");

    expect(await tasks.release("t")).toEqual({ outcome: "recorded" });
    expect((await tasks.claim("w", { leaseDurationMs: 10_000 }))?.id).toBe("t");
  });

  it("claims a row filed with no hold", async () => {
    const { tasks } = await makeBacking();
    await tasks.createTask({ id: "legacy", goal: "g", assignee: "ops" });
    expect((await tasks.claim("w", { leaseDurationMs: 10_000 }))?.id).toBe("legacy");
  });
});
