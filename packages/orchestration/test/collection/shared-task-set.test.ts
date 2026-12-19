/**
 * Same-request freshness of the durable (resource-backed) task set (FIX-990).
 *
 * The mechanism backstop for the wake-staleness bug. A resource-backed
 * `TaskCollectionRef` keeps a synchronous view of *which* tasks exist; each
 * call to `createResourceBackedTaskCollection` used to hydrate that view into
 * a private map, so a task added through one resolution stayed invisible to
 * every resolution taken before it. A worker parked in `.waitForCondition`
 * holds exactly such an earlier resolution.
 *
 * These assertions are mechanism-level and carry no timing, which is what
 * makes them the primary evidence: the end-to-end latency guard in
 * `packages/integration-tests/src/scenarios/task-board-resource-wake-stale-ref.test.ts`
 * documents its own false-pass mode and is corroborating only.
 *
 * The isolation case pins the *keying* decision rather than reasoning about
 * it: the record hangs off the resource-collection instance (per request, per
 * scope instance), never off the `collectionId` string. Keyed on the string,
 * two tenants holding a same-named board would read one another's tasks.
 *
 * Two cases pull in opposite directions on purpose, because reconciling the
 * record against the store has to satisfy both: a task removed underneath the
 * record must disappear from it, while a task added *while* a sibling
 * resolution is reading the store must survive. Merge-only fails the first;
 * replace-wholesale fails the second.
 *
 * The store is read once a request, by its first resolution (as a prefetched
 * board was): a later one answers from the record, so the read races only
 * resolutions taken together.
 */
import { describe, expect, it } from "vitest";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createFakeResourceCollection } from "../helpers";

/**
 * Hold the next read of the store's tasks in play (the board's one read a request) after it has
 * taken its snapshot, until `release`. Later reads pass straight through.
 */
function holdNextRead(backing: ReturnType<typeof createFakeResourceCollection>): () => void {
  const realFindBy = backing.findBy.bind(backing);
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  backing.findBy = async (index, value) => {
    const snapshot = await realFindBy(index, value);
    if (first) {
      first = false;
      await held;
    }
    return snapshot;
  };
  return release;
}

describe("resource-backed task set: two resolutions in one request", () => {
  it("makes a task added through one resolution visible to a resolution taken earlier", async () => {
    const backing = createFakeResourceCollection();

    // Both refs resolve BEFORE the add — the shape of a worker that cached
    // its ref on entering the idle-wait. Resolving after the add has always
    // worked (the constructor hydrates), and would not exercise the defect.
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    await refA.createTask({ id: "t1", goal: "g1" });

    expect(refA.count()).toBe(1);
    // The assertion the fix is for: 0 before, 1 after. No timing involved.
    expect(refB.count()).toBe(1);
    expect(refB.get("t1")?.goal).toBe("g1");
    expect(refB.list().map((t) => t.id)).toEqual(["t1"]);
  });

  it("keeps a task added through the earlier resolution visible to a later one", async () => {
    // The reverse direction: the shared record must not shadow what the
    // constructor's own hydration would have found anyway.
    const backing = createFakeResourceCollection();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await refA.createTask({ id: "t1", goal: "g1" });

    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    expect(refB.count()).toBe(1);
  });

  it("reflects a status transition made through one resolution in the other", async () => {
    // Task *data* was never stale (each entry reads a live `.state` getter);
    // this pins that sharing the set did not cost that liveness.
    const backing = createFakeResourceCollection();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    await refA.createTask({ id: "t1", goal: "g1" });
    await refB.claim("w1");

    expect(refA.get("t1")?.status).toBe("running");
    expect(refA.count({ status: ["running"] })).toBe(1);
  });

  it("isolates two separate collection instances that share a collectionId", async () => {
    // Two scope instances (two sessions, users, or orgs) resolve the same
    // board id onto two different resource collections. Nothing may cross.
    const sessionOne = createFakeResourceCollection();
    const sessionTwo = createFakeResourceCollection();

    const refOne = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: sessionOne,
      now: () => 1000,
    });
    const refTwo = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: sessionTwo,
      now: () => 1000,
    });

    await refOne.createTask({ id: "mine", goal: "mine" });

    expect(refOne.count()).toBe(1);
    expect(refTwo.count()).toBe(0);
    expect(refTwo.get("mine")).toBeUndefined();
    expect(refTwo.list()).toEqual([]);
  });

  it("drops a task removed through the underlying collection", async () => {
    // `TaskCollectionRef` has no `delete`, but the resource collection under it
    // does, and a capacity eviction removes an instance the same way — both
    // land as "the store no longer lists this key". A shared record that only
    // merged would keep serving the removed ref to every later resolution.
    const backing = createFakeResourceCollection();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await refA.createTask({ id: "keep", goal: "keep" });
    await refA.createTask({ id: "gone", goal: "gone" });

    await backing.delete("gone");

    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    expect(refB.get("gone")).toBeUndefined();
    expect(refB.list().map((t) => t.id)).toEqual(["keep"]);
    expect(refB.count()).toBe(1);
    // The record is shared, so the earlier ref stops reporting the ghost too.
    expect(refA.get("gone")).toBeUndefined();
    expect(refA.count()).toBe(1);
  });

  it("keeps a task added while a concurrent resolution was reading the store", async () => {
    // Why reconciliation cannot just replace the record: the add lands after
    // the first resolution's read took its snapshot but before it hydrates, so
    // it is legitimately absent from that snapshot. Treating "absent" as
    // "removed" would delete exactly the mid-flight add the shared record
    // exists to keep. The store is read once a request, so the race is between
    // two resolutions taken together, the first of them still reading.
    const backing = createFakeResourceCollection();
    await backing.create("early", { id: "early", goal: "early", status: "queued", attempts: 0, createdAt: 1, updatedAt: 1, revision: 1 });

    // Gate the read on `backing` ITSELF rather than on a wrapper object: the
    // record is keyed on the collection instance, so a wrapper would get its
    // own record and the two resolutions would never contend for one.
    const release = holdNextRead(backing);
    const pendingRefB = createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    // Let the gated read take its snapshot and park on the barrier.
    await Promise.resolve();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await refA.createTask({ id: "during", goal: "during" });
    release();
    const refB = await pendingRefB;

    // Both refs read the one shared record, so the mid-flight add has to be
    // present through either of them.
    expect(refA.get("during")?.goal).toBe("during");
    expect(refA.list().map((t) => t.id).sort()).toEqual(["during", "early"]);
    expect(refB.get("during")?.goal).toBe("during");
    expect(refB.count()).toBe(2);
  });

  it("keeps a same-id task recreated under the record, through a later resolution", async () => {
    // The one that catches a key-based cleanup. A task is removed and then
    // recreated under the SAME id. A cleanup that asks "is this key still
    // known?" could drop the replacement the store holds. The question that
    // has to be asked is "is this still the exact ref I decided to retire?".
    const backing = createFakeResourceCollection();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await refA.createTask({ id: "recycled", goal: "first" });
    // Removed underneath the record, then recreated under the same id.
    await backing.delete("recycled");
    await refA.createTask({ id: "recycled", goal: "second" });

    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    expect(refA.get("recycled")?.goal).toBe("second");
    expect(refB.get("recycled")?.goal).toBe("second");
    expect(refA.count()).toBe(1);
  });

  it("does not adopt a ref whose instance vanished after the store was read", async () => {
    // The adopt side of the read window. The read hands back refs, and an
    // instance can be deleted or evicted after that array exists but before
    // the continuation walks it. Such a ref's live `state` getter falls back to
    // the schema's defaults, and a task envelope cannot be defaulted (`id` and
    // `goal` are required), so it reads as `{}` with no id. Adopting it would key
    // the record on `undefined`: an entry no `get` can address, that `list()`
    // renders as a malformed task and unfiltered `count()` still counts.
    const backing = createFakeResourceCollection();
    const queued = (id: string) => ({ id, goal: id, status: "queued", attempts: 0, createdAt: 1, updatedAt: 1, revision: 1 });
    await backing.create("safe", queued("safe"));
    await backing.create("doomed", queued("doomed"));

    const release = holdNextRead(backing); // its snapshot holds refs for BOTH tasks
    const pendingRefB = createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await Promise.resolve();
    // Removed after the ref array exists, before the continuation reads it.
    await backing.delete("doomed");
    release();
    const refB = await pendingRefB;
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    expect(refB.list().map((t) => t.id)).toEqual(["safe"]);
    expect(refB.count()).toBe(1);
    expect(refA.count()).toBe(1);
    // No phantom under a malformed key, through either handle.
    expect(refB.list().every((t) => typeof t.id === "string")).toBe(true);
    expect(refA.list().every((t) => typeof t.id === "string")).toBe(true);
  });

  it("drops a task removed under the record after the request read it", async () => {
    // The store is read once a request: a later resolution doesn't read it
    // again, so a row removed since reads no id, and the board answers it as gone.
    const backing = createFakeResourceCollection();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await refA.createTask({ id: "safe", goal: "safe" });
    await refA.createTask({ id: "doomed", goal: "doomed" });
    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    await backing.delete("doomed");

    expect(refB.list().map((t) => t.id)).toEqual(["safe"]);
    expect(refB.get("doomed")).toBeUndefined();
    expect(refA.get("doomed")).toBeUndefined();
  });

  it("ignores a stored instance that carries no task id", async () => {
    // Not a race: an instance written straight onto the resource collection
    // without a task envelope. It reaches the adopt loop the same way a
    // vanished ref does — no id to key on — which is why the guard tests the id
    // rather than trying to detect whether the instance is still there.
    const backing = createFakeResourceCollection();
    await backing.create("orphan", { goal: "no id here" });

    const tasks = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    expect(tasks.count()).toBe(0);
    expect(tasks.list()).toEqual([]);
  });

  it("does not lose an entry when two resolutions add concurrently", async () => {
    const backing = createFakeResourceCollection();
    const refA = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });
    const refB = await createResourceBackedTaskCollection({
      collectionId: "tasks",
      collection: backing,
      now: () => 1000,
    });

    await Promise.all([
      refA.createTask({ id: "a", goal: "a" }),
      refB.createTask({ id: "b", goal: "b" }),
    ]);

    expect(refA.list().map((t) => t.id).sort()).toEqual(["a", "b"]);
    expect(refB.list().map((t) => t.id).sort()).toEqual(["a", "b"]);
  });
});
