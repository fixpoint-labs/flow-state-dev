/**
 * A resource whose state is a map of task rows reads as empty when one row no longer parses.
 *
 * The engine reads a resource's stored state through its schema and, when the whole value fails
 * the parse, reads the schema's default instead. With `tasks: z.record(z.string(), taskSchema)`
 * one row under a status the board no longer knows fails that parse, so every other row in the
 * map vanishes from the read. The row type the built-in board declares (`z.unknown()`) parses
 * whatever is stored, so the old row stays an old row and its neighbours stay readable.
 *
 * Rows are seeded straight into the store, as an earlier release left them.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, defineResource, handler } from "@flow-state-dev/core";
import type { JsonObject } from "@flow-state-dev/core/types";
import { createExecutionContext, type StoreRegistry } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { taskBoardStateSchema } from "../../src/task-board/schemas";
import { taskSchema } from "../../src/tasks";

const typedRows = defineResource({
  scope: "session",
  stateSchema: z.object({ tasks: z.record(z.string(), taskSchema).default({}) })
});
const looseRows = defineResource({ scope: "session", stateSchema: taskBoardStateSchema });

function makeFlow() {
  return defineFlow({
    kind: "old-row-board",
    actions: {
      run: {
        inputSchema: z.string(),
        block: handler({ name: "noop", resources: { typedRows, looseRows }, execute: () => "ok" })
      }
    }
  })();
}

const stored = { attempts: 0, createdAt: 1_000, updatedAt: 1_000, revision: 1 };
const currentRow = { ...stored, id: "current", goal: "current", status: "queued" };
/** A status from before the rename: what an earlier release left on disk. */
const oldRow = { ...stored, id: "old", goal: "old", status: "in_progress" };

async function readTasks(stores: StoreRegistry, key: "typedRows" | "looseRows") {
  await stores.resourceState.set("session", "sess_1", key, { tasks: { current: currentRow, old: oldRow } } as unknown as JsonObject, "any");
  const ctx = await createExecutionContext({
    orgId: DEFAULT_ORG_ID,
    flow: makeFlow(),
    actionName: "run",
    requestId: "req_1",
    sessionId: "sess_1",
    userId: "user_1",
    stores
  });
  const state = (ctx.resources[key] as any).state as { tasks: Record<string, unknown> };
  return Object.keys(state.tasks).sort();
}

describe("a map of task rows read through the resource's schema", () => {
  // Pins today's read so the hazard is visible: the engine's fallback to the default is
  // unchanged, and the state-backed collection's docs tell callers to declare rows as
  // `z.unknown()` so they are not exposed to it. If the fallback changes, this flips.
  it("reads as empty when it declares rows as taskSchema and one row has a removed status", async () => {
    expect(await readTasks(createInMemoryStores(), "typedRows")).toEqual([]);
  });

  it("keeps every row readable when it declares rows as z.unknown(), as the task board does", async () => {
    expect(await readTasks(createInMemoryStores(), "looseRows")).toEqual(["current", "old"]);
  });
});
