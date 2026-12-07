/**
 * One schedule, one index row — through the real collection into a real
 * SQLite schedule index.
 *
 * Every flow stores a person's data in one cell per (org, person), so the
 * same person can hold a schedule named `weekly` in several cells at once.
 * The index mirrors each schedule under the cell it is stored in, so turning
 * one of them off leaves the others due, each carrying its own organization.
 */
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance, InstanceOwnerPin, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowRegistry, runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { defineScheduleCollection } from "@flow-state-dev/scheduled";
import { createSQLiteScheduleIndex } from "../src/schedule-index";
import { initializeSchema } from "../src/schema";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";

/** Every due row, far in the future so every schedule written here is due. */
const FAR_FUTURE = Date.UTC(2100, 0, 1);

let db: Database.Database | undefined;
afterEach(() => {
  db?.close();
  db = undefined;
});

function boot() {
  db = new Database(":memory:");
  initializeSchema(db);
  const index = createSQLiteScheduleIndex(db);
  const schedules = defineScheduleCollection({ pattern: "schedules/*", index });

  const create = handler({
    name: "create",
    inputSchema: z.object({ key: z.string() }),
    outputSchema: z.object({ ok: z.boolean() }),
    resources: { schedules },
    execute: async (input, ctx) => {
      await (ctx.resources.schedules as unknown as ResourceCollectionRef).create(input.key, {
        cron: "0 9 * * MON",
        kind: "ping",
        enabled: true,
      });
      return { ok: true };
    },
  });
  const disable = handler({
    name: "disable",
    inputSchema: z.object({ key: z.string() }),
    outputSchema: z.object({ ok: z.boolean() }),
    resources: { schedules },
    execute: async (input, ctx) => {
      const row = await (ctx.resources.schedules as unknown as ResourceCollectionRef).get(input.key);
      await row.setState({ cron: "0 9 * * MON", kind: "ping", enabled: false });
      return { ok: true };
    },
  });
  const remove = handler({
    name: "remove",
    inputSchema: z.object({ key: z.string() }),
    outputSchema: z.object({ ok: z.boolean() }),
    resources: { schedules },
    execute: async (input, ctx) => {
      await (ctx.resources.schedules as unknown as ResourceCollectionRef).delete(input.key);
      return { ok: true };
    },
  });

  const kind = (name: string, cardinality: "collection" | "singleton") =>
    defineFlow({
      kind: name,
      cardinality,
      resources: { schedules },
      actions: {
        create,
        disable,
        remove,
      },
    });
  const workerKind = kind("research", "collection");
  const appKind = kind("reminders", "singleton");

  const registry = createFlowRegistry();
  const stores = createInMemoryStores();
  const register = (flow: unknown, pin?: InstanceOwnerPin) => {
    registry.register(flow as FlowInstance, pin === undefined ? undefined : { pin });
    return flow as FlowInstance;
  };
  /** A worker hired for `userId` in `orgId`. */
  const worker = (orgId: string, userId = "alice") =>
    register(workerKind({ id: `${orgId}.~${userId}.research` }), { orgId, userId });
  const app = () => register(appKind());
  /** `userId` runs `actionName` on `flow` while admitted under `orgId`. */
  const run = async (
    flow: FlowInstance,
    actionName: "create" | "disable" | "remove",
    orgId: string,
    key = "weekly",
    userId = "alice"
  ) => {
    const result = await runAction({ sessionId: oneOffSessionId(), flow, actionName, input: { key }, userId, orgId, stores, runtimeConfig: {} });
    expect(result.error).toBeUndefined();
  };
  const due = () => index.claimDue(FAR_FUTURE, 100);

  return { stores, worker, app, run, due, db: db! };
}

describe("schedule index rows are one per storage cell", () => {
  it("keeps two workers' same-named schedules apart, and disabling one leaves the other due", async () => {
    const h = boot();
    const acme = h.worker("acme");
    const globex = h.worker("globex");

    await h.run(acme, "create", "acme");
    await h.run(globex, "create", "globex");
    await h.run(acme, "disable", "acme");

    const rows = await h.due();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      cell: "alice:~org:globex",
      userId: "alice",
      orgId: "globex",
      key: "weekly",
    });
  });

  it("deleting in one worker leaves the other worker's row due", async () => {
    const h = boot();
    const acme = h.worker("acme");
    const globex = h.worker("globex");

    await h.run(acme, "create", "acme");
    await h.run(globex, "create", "globex");
    await h.run(globex, "remove", "globex");

    const rows = await h.due();
    expect(rows.map((r) => [r.cell, r.orgId])).toEqual([["alice:~org:acme", "acme"]]);
  });

  it("files an app flow's and a worker's schedule in one org under one cell", async () => {
    const h = boot();
    await h.run(h.app(), "create", "acme");
    expect((await h.due()).map((r) => [r.cell, r.orgId])).toEqual([["alice:~org:acme", "acme"]]);

    // The worker in that org reads the same schedule: turning it off there
    // takes the one row out of the index.
    await h.run(h.worker("acme"), "disable", "acme");
    expect(await h.due()).toEqual([]);
  });

  it("files a row under the cell its schedule is stored in", async () => {
    const h = boot();
    const acme = h.worker("acme", "a:b");
    await h.run(acme, "create", "acme", "weekly", "a:b");

    const [row] = await h.due();
    expect(row.cell).toBe("a\\:b:~org:acme");
    // The schedule itself lives at exactly that cell.
    expect(await h.stores.resourceState.get("user", row.cell, "schedules/weekly")).toBeDefined();
  });
});

