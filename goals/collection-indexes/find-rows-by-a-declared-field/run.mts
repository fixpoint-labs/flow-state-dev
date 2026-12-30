/**
 * Goal check — a flow finds a collection's rows by a declared field and gets
 * the same rows on every store; on SQLite and Postgres it reads an index kept
 * in step with the rows, including rows written before the index existed
 * (FIX-2532).
 *
 * **Model-free.** A real `createFlowState` host per store (memory, SQLite on a
 * file, Postgres on PGlite), each serving one flow over a user-scoped
 * collection of task rows kept per partition, with a declared `byTaskId`
 * index; its `file` action adds rows in the partition its session names, and
 * its `find` action answers which partitions hold an id, through `findBy`.
 *
 * Order, per store:
 *   1. Seed ledger rows and `__ids` markers straight into the store, as an
 *      older release left them: no index entries, one marker naming a
 *      partition that holds no row.
 *   2. Look up every seeded id (the first lookups: they build the index).
 *   3. File the fixture's tasks in three partitions, one id in two of them.
 *   4. Look up every id again, counting the prefix and whole-scope reads of
 *      resource state that reach the store.
 *
 * Built on the goal DSL: setup runs steps 1 to 4 on each store, and legs c, a
 * and b grade what they read.
 *
 * Signals (each failure is tagged `<signal>:<store>`, its detail naming the id):
 *   a  every lookup in step 4 returns exactly the fixture's partitions for the
 *      id, a duplicate id included, and the three stores return the same sets
 *   b  on SQLite and Postgres, step 4 makes zero prefix or whole-scope reads
 *   c  every lookup in step 2 returns the seeded rows' partitions, on the
 *      first call
 *
 * Controls (`GOAL_CONTROL`):
 *   wrong-index-values  every write's `byTaskId` entries reach the store with
 *     a wrong value. Must fail a:sqlite and a:postgres on the rows filed in
 *     step 3; a:memory (the in-memory store keeps entries now) and
 *     a:same-everywhere may go red with them.
 *   scan-only  the SQL stores' index verbs are hidden, so `findBy` scans.
 *     Must fail b:sqlite and b:postgres.
 *
 * Run: pnpm tsx goals/collection-indexes/find-rows-by-a-declared-field/run.mts
 * Fixture: GOAL_FIXTURE=<file in fixtures/> (default `default.json`)
 */
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, defineResourceCollection, handler } from "@flow-state-dev/core";
import { encodeUserSegment, type ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import type { ResourceStateSetOptions } from "@flow-state-dev/engine/host";
import type { StoreRegistry } from "@flow-state-dev/engine";
import { taskSchema } from "@flow-state-dev/orchestration/tasks";
import { createPostgresStores } from "@flow-state-dev/store-postgres/host";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { goalTmpDir, loadFixture, silentLogger } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const fixtureSchema = z.object({
  legacyRows: z.array(z.object({ partition: z.string(), id: z.string() })).min(1),
  legacyMarkers: z.array(z.object({ partition: z.string(), id: z.string() })),
  filed: z.array(z.object({ partition: z.string(), ids: z.array(z.string()).min(1) })).min(1),
  absent: z.array(z.string())
});
const fixture = fixtureSchema.parse(loadFixture(import.meta.url, process.env.GOAL_FIXTURE ?? "default.json"));

const LEDGER = "goal-work";
const USER = "u_find_rows";
/** The user cell a ledger with no flow isolation keeps its rows in. */
const CELL = `${USER}:~org:${DEFAULT_ORG_ID}`;

// ── the flow ─────────────────────────────────────────────────────────────────

// A user-scoped collection of task rows kept per partition (`<ledger>/<partition segment>/<task id>`),
// with a declared `byTaskId` index: the shape task ledgers had before boards moved to session scope,
// kept here as the collection whose declared field is read through its index.
const TASK_ID_INDEX = "byTaskId";
const ledger = defineResourceCollection({
  pattern: `${LEDGER}/**`,
  scope: "user",
  stateSchema: taskSchema,
  prefetchMode: "lazy",
  indexes: { [TASK_ID_INDEX]: (_key: string, state: { id?: unknown }) => (typeof state.id === "string" ? state.id : undefined) }
});

const fileInput = z.object({ ids: z.array(z.string()) });
const findInput = z.object({ id: z.string() });

const flow = defineFlow({
  kind: "find-rows",
  resources: { [LEDGER]: ledger },
  actions: {
    file: {
      inputSchema: fileInput,
      block: handler({
        name: "file",
        inputSchema: fileInput,
        outputSchema: z.object({}),
        execute: async (input, ctx) => {
          const collection = ctx.resources[LEDGER] as unknown as ResourceCollectionRef;
          // The partition is the session the rows are filed in.
          const segment = encodeUserSegment(ctx.session.identity.id);
          const now = Date.now();
          for (const id of input.ids) {
            await collection.create(`${segment}/${id}`, { id, goal: `do ${id}`, status: "queued", attempts: 0, createdAt: now, updatedAt: now } as never);
          }
          return {};
        }
      })
    },
    find: {
      inputSchema: findInput,
      block: handler({
        name: "find",
        inputSchema: findInput,
        outputSchema: z.array(z.string()),
        execute: async (input, ctx) => {
          // Which partitions hold the id, answered by the declared index: `<partition segment>/<task id>` rows only.
          const collection = ctx.resources[LEDGER] as unknown as ResourceCollectionRef;
          const prefix = `${LEDGER}/`;
          const partitions = new Set<string>();
          for (const row of await collection.findBy(TASK_ID_INDEX, input.id)) {
            const [segment, id, ...rest] = row.path.slice(prefix.length).split("/");
            if (!row.path.startsWith(prefix) || segment === undefined || id !== input.id || rest.length > 0) continue;
            partitions.add(decodeURIComponent(segment));
          }
          return [...partitions].sort();
        }
      })
    }
  }
})({ id: "find-rows" });

// ── the stores, and what the controls do to them ─────────────────────────────

type StoreName = "memory" | "sqlite" | "postgres";

async function rawStores(name: StoreName): Promise<StoreRegistry> {
  if (name === "memory") return (await inMemoryStores().resolve(["primary"])) as StoreRegistry;
  if (name === "sqlite") return createSQLiteStores({ filename: join(goalTmpDir("find-rows-by-field"), "store.db") });
  const pglite = new PGlite();
  return createPostgresStores({
    executor: {
      async query(text: string, values?: unknown[]) {
        const result = await pglite.query(text, values);
        return { rows: result.rows as Record<string, unknown>[], rowCount: result.affectedRows ?? 0 };
      }
    }
  });
}

/** Count the prefix and whole-scope reads of resource state that reach the store. */
function countScans(raw: StoreRegistry): { scans: number } {
  const counter = { scans: 0 };
  const store = raw.resourceState;
  const getByPrefix = store.getByPrefix.bind(store);
  const getAll = store.getAll.bind(store);
  store.getByPrefix = async (...args) => {
    counter.scans++;
    return getByPrefix(...args);
  };
  store.getAll = async (...args) => {
    counter.scans++;
    return getAll(...args);
  };
  return counter;
}

/** What the store underneath the engine is, under the running control. */
function underControl(raw: StoreRegistry, control: string): StoreRegistry {
  const store = raw.resourceState;
  if (control === "wrong-index-values") {
    const set = store.set.bind(store);
    store.set = (scopeType, scopeId, key, state, expectedVersion, options?: ResourceStateSetOptions) =>
      set(scopeType, scopeId, key, state, expectedVersion, {
        ...options,
        indexEntries: options?.indexEntries?.map((entry) =>
          entry.index.startsWith("byTaskId@") ? { ...entry, values: ['"not-this-id"'] } : entry
        )
      });
    return raw;
  }
  if (control === "scan-only") {
    const hidden = new Proxy(store, {
      get(target, key) {
        if (key === "indexes") return undefined;
        const value = Reflect.get(target, key, target) as unknown;
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
    });
    return { ...raw, resourceState: hidden };
  }
  return raw;
}

async function boot(raw: StoreRegistry, control: string) {
  const stores = underControl(raw, control);
  const state = createFlowState({
    flows: [flow] as never,
    stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(stores) } } }
  });
  const runtime = await state.getRuntime();
  const act = async (actionName: "file" | "find", input: unknown, sessionId: string) => {
    const result = await runAction({
      flow,
      actionName,
      input,
      userId: USER,
      orgId: DEFAULT_ORG_ID,
      sessionId,
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig, logger: silentLogger }
    } as never);
    if (result.error !== undefined) throw result.error;
    return result.output;
  };
  return {
    file: (partition: string, ids: string[]) => act("file", { ids }, partition),
    find: async (id: string) => (await act("find", { id }, "s_reader")) as string[]
  };
}

// ── what the fixture says each lookup must answer ────────────────────────────

const partitionsOf = (rows: ReadonlyArray<{ partition: string; id: string }>) => {
  const out = new Map<string, string[]>();
  for (const { partition, id } of rows) out.set(id, [...new Set([...(out.get(id) ?? []), partition])].sort());
  return out;
};
const filedRows = fixture.filed.flatMap(({ partition, ids }) => ids.map((id) => ({ partition, id })));
const beforeFiling = partitionsOf(fixture.legacyRows);
const afterFiling = partitionsOf([...fixture.legacyRows, ...filedRows]);
const lookedUp = [...new Set([...afterFiling.keys(), ...fixture.legacyMarkers.map((m) => m.id), ...fixture.absent])].sort();

// ── the run ──────────────────────────────────────────────────────────────────

/** What one store answered: the first lookups, the lookups after filing, and the reads those made. */
interface StoreRun {
  first: Map<string, string[]>;
  seen: Map<string, string[]>;
  scans: number;
}

const STORES = ["memory", "sqlite", "postgres"] as const;

await goal("collection-indexes › it finds rows by a declared field", { model: "n/a", issue: "FIX-2532" })
  // A wrong value in every write's index entries: the SQL stores miss the rows filed in step 3. The in-memory
  // store now keeps index entries too, so it misses them alike, and the three may then agree (a:same-everywhere green).
  .control("wrong-index-values", { mustFail: ["a:sqlite", "a:postgres"], alsoRed: ["a:memory", "a:same-everywhere"] })
  // The SQL stores' index verbs hidden, so `findBy` scans.
  .control("scan-only", { mustFail: ["b:sqlite", "b:postgres"] })
  .setup(async ({ control }) => {
    const runs = new Map<StoreName, StoreRun>();
    for (const name of STORES) {
      const raw = await rawStores(name);
      // 1. Rows and markers as an older release left them, before this host
      //    (and so the index) existed.
      for (const { partition, id } of fixture.legacyRows) {
        const row = taskSchema.parse({ id, goal: `legacy ${id}`, status: "queued", createdAt: 1, updatedAt: 1 });
        await raw.resourceState.set("user", CELL, `${LEDGER}/${encodeUserSegment(partition)}/${id}`, row as never, "absent");
      }
      for (const { partition, id } of fixture.legacyMarkers) {
        const key = `${LEDGER}__ids/${encodeUserSegment(id)}/${encodeUserSegment(partition)}`;
        await raw.resourceState.set("user", CELL, key, { partition } as never, "absent");
      }
      const counter = countScans(raw);
      const host = await boot(raw, control);

      // 2. The first lookups: built from the rows they find.
      const first = new Map<string, string[]>();
      for (const id of beforeFiling.keys()) first.set(id, await host.find(id));

      // 3. File the fixture's tasks, each partition in its own session.
      for (const { partition, ids } of fixture.filed) await host.file(partition, ids);

      // 4. Every id again, counting reads.
      const before = counter.scans;
      const seen = new Map<string, string[]>();
      for (const id of lookedUp) seen.set(id, await host.find(id));
      runs.set(name, { first, seen, scans: counter.scans - before });
    }
    return { runs };
  })
  .leg("c", "the first lookup of each seeded id returns the seeded rows' partitions", ({ runs, check, evidence }) => {
    for (const name of STORES) {
      const { first } = runs.get(name)!;
      for (const [id, want] of beforeFiling) {
        const got = first.get(id);
        check(name, JSON.stringify(got) === JSON.stringify(want), `${id}: first lookup returned ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
      }
    }
    evidence("seeded rows found on the first lookup");
  })
  .leg("a", "after filing, every lookup returns the fixture's partitions, the same on every store", ({ runs, control, check, over, evidence }) => {
    for (const name of STORES) {
      const { seen } = runs.get(name)!;
      for (const id of over(`${name} · looked-up ids`, [...seen.keys()])) {
        const got = seen.get(id);
        const want = afterFiling.get(id) ?? [];
        check(name, JSON.stringify(got) === JSON.stringify(want), `${id}: returned ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
      }
    }
    const memory = JSON.stringify([...runs.get("memory")!.seen]);
    for (const name of ["sqlite", "postgres"] as const) {
      check("same-everywhere", JSON.stringify([...runs.get(name)!.seen]) === memory, `${name} answered differently from memory`);
    }
    const duplicates = [...afterFiling].filter(([, partitions]) => partitions.length > 1).map(([id]) => id);
    over("ids held in more than one partition", duplicates);
    evidence(`${lookedUp.length} ids × 3 stores matched the fixture (duplicates: ${duplicates.join(", ")})${control === "" ? "" : ` · control ${control}`}`);
  })
  .leg("b", "on SQLite and Postgres, the lookups after the build make no prefix or whole-scope read", ({ runs, check, evidence }) => {
    for (const name of ["sqlite", "postgres"] as const) {
      const { scans } = runs.get(name)!;
      check(name, scans === 0, `the lookups after the build made ${scans} prefix or whole-scope reads, want 0`);
    }
    evidence(`reads after the build: sqlite ${runs.get("sqlite")!.scans}, postgres ${runs.get("postgres")!.scans} (memory scans: ${runs.get("memory")!.scans})`);
  })
  .run();
