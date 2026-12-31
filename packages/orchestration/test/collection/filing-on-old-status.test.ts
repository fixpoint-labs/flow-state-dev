/**
 * Filing a task that depends on a row stored under a status the board no longer knows (a word
 * from before the rename) reads that row; it never writes it back. A real store checks every
 * write against the task schema, so a write-back of an old status throws and takes the filing
 * with it. The old row is left as stored: not migrated, not read as a current status.
 *
 * The store here refuses any write that carries a status the board doesn't know, as a store
 * with the task schema on its writes does. Only the resource-backed board reads a dependency
 * through a write; the state-backed one has no such read.
 */
import { describe, expect, it } from "vitest";
import type { JsonObject } from "@flow-state-dev/core";
import type { ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import { TaskFilingRefusedError, type Task, type TaskCollectionRef } from "../../src/tasks";
import { isTaskStatus } from "../../src/tasks/schema/task-status";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createFakeResourceCollection } from "../helpers";

/** What a schema-checked store throws when a write carries a status the board doesn't know. */
function assertKnownStatus(written: unknown): void {
  const status = (written as { status?: unknown } | undefined)?.status;
  if (status !== undefined && !isTaskStatus(status as string)) throw new Error(`schema check: unknown status "${String(status)}"`);
}

/** A resource ref whose writes are checked, as a store with the task schema on its writes does. */
function checkedRef<T extends JsonObject>(ref: ResourceRef<T>): ResourceRef<T> {
  const checked = Object.create(ref) as ResourceRef<T>;
  checked.updateState = async (updater) =>
    ref.updateState(async (prev) => {
      const next = await updater(prev);
      assertKnownStatus(next);
      return next;
    });
  checked.setState = async (next) => {
    assertKnownStatus(next);
    return ref.setState(next);
  };
  checked.patchState = async (updates) => {
    assertKnownStatus(updates);
    return ref.patchState(updates);
  };
  return checked;
}

function checkedCollection<T extends JsonObject>(base: ResourceCollectionRef<T>): ResourceCollectionRef<T> {
  const checked = Object.create(base) as ResourceCollectionRef<T>;
  checked.get = async (key) => checkedRef(await base.get(key));
  checked.getOptional = async (key) => {
    const found = await base.getOptional(key);
    return found === undefined ? undefined : checkedRef(found);
  };
  checked.create = async (key, initial) => {
    assertKnownStatus(initial);
    return checkedRef(await base.create(key, initial));
  };
  checked.list = async (prefix) => (await base.list(prefix)).map(checkedRef);
  checked.findBy = async (index, value) => (await base.findBy(index, value)).map(checkedRef);
  return checked;
}

type Backing = {
  /** A board over a store holding `row` as an earlier release left it, which refuses any write of an old status. */
  boardWith: (seeded: Task) => Promise<TaskCollectionRef>;
};

const BACKINGS: readonly (readonly [string, Backing])[] = [
  [
    "resource-backed",
    {
      boardWith: async (seeded) => {
        const base: ResourceCollectionRef<JsonObject> = createFakeResourceCollection();
        // Stored before the check was on its writes.
        await base.create(seeded.id, seeded as unknown as JsonObject);
        return createResourceBackedTaskCollection({ collectionId: "tasks", collection: checkedCollection(base), now: () => 2_000 });
      },
    },
  ],
];

describe.each(BACKINGS)("filing on a row stored under a status the board does not know (%s)", (_name, backing) => {
  const stored = { attempts: 0, createdAt: 1_000, updatedAt: 1_000, revision: 1 };
  const oldTask = (status: string) => ({ ...stored, id: "old", goal: "old", status }) as unknown as Task;

  it.each(["pending", "in_progress", "held", "completed", "errored"])(
    "files a task that depends on a row stored as %s, and leaves that row as stored",
    async (word) => {
      const tasks = await backing.boardWith(oldTask(word));
      const filed = await tasks.createTask({ id: "new", goal: "new", deps: ["old"] });
      expect(filed.id).toBe("new");
      expect(tasks.get("new")?.deps).toEqual(["old"]);
      expect(tasks.get("old")?.status).toBe(word);
    }
  );

  it("still refuses a dependency that is not on the board, so the read is not skipped", async () => {
    const tasks = await backing.boardWith(oldTask("in_progress"));
    await expect(tasks.createTask({ id: "new", goal: "new", deps: ["missing"] })).rejects.toBeInstanceOf(TaskFilingRefusedError);
  });
});
