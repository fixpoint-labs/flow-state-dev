/**
 * Goal check — opening a board costs what its open work costs, however many
 * finished tasks it holds (FIX-3306).
 *
 * **Model-free.** A real `createFlowState` host per store (memory, SQLite on a
 * file, Postgres on PGlite), serving one flow over a durable task board (a
 * session-scoped task ledger). Per board in the fixture, in a session of its
 * own:
 *   setup  open the empty board once, then seed its finished and open rows
 *          through the board's resource collection, a thousand a request.
 *   a      `dispatch`: one request resolves the board and claims the next task.
 *   b      `history`: one request reads a page of the board's history, then a
 *          second request reads the page after its cursor.
 *   c      `byId`: one request reads one finished task by id.
 *
 * Each request's reads are the rows the store returned to it: every key under
 * the board's prefix that `get`, `getByPrefix`, `getAll` or
 * `listAcrossSessions` handed back, wrapped on the store under the engine.
 * Rows, never wall time.
 *
 * What each leg must see (failures are tagged `<leg>:<store>:<board>`):
 *   a  the dispatch request reads no more rows than the board's open tasks,
 *      no finished one, and claims an open task
 *   b  a history read returns one page (the fixture's size, finished tasks,
 *      newest first) and a cursor, reads no more finished rows than the page,
 *      and the cursor's page is the next one
 *   c  a finished task by id is one read of a finished row, and comes back done
 *
 * Control: run this file on today's `main` (goal.md says how). There a request
 * reads every row, so (a), (b) and (c) FAIL on every store.
 *
 * Run: pnpm tsx goals/task-board/a-long-board-loads-its-open-tasks/run.mts
 * Fixture: GOAL_FIXTURE=<file in fixtures/> (default `default.json`)
 */
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, handler } from "@flow-state-dev/core";
import type { ResourceCollectionRef } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import type { StoreRegistry } from "@flow-state-dev/engine";
import { defineTaskCollection, taskSchema, type TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { taskBoard, taskWorkerInputSchema } from "@flow-state-dev/orchestration/task-board";
import { createPostgresStores } from "@flow-state-dev/store-postgres/host";
import { createSQLiteStores } from "@flow-state-dev/store-sqlite/host";
import { goalTmpDir, loadFixture, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const fixtureSchema = z.object({
  boards: z.array(z.object({ name: z.string(), finished: z.number().int().min(1), open: z.number().int().min(1) })).min(1),
  page: z.number().int().min(1)
});
const fixture = fixtureSchema.parse(loadFixture(import.meta.url, process.env.GOAL_FIXTURE ?? "default.json"));

// The flow declares no generator: clear pinned model overrides so the resolver doesn't throw.
stripIntentOverrides();

/**
 * The board's names for a finished and an open task. The control runs this file on `main`, which
 * still calls them `completed` and `pending`: the names come from the schema the run is built on.
 */
const statusNames = (taskSchema.shape.status as unknown as { options: readonly string[] }).options;
const DONE = statusNames.includes("done") ? "done" : "completed";
const OPEN = statusNames.includes("queued") ? "queued" : "pending";

const BOARD = "long-board";
const USER = "u_long_board";
const SEED_BATCH = 1000;

// ── the flow ─────────────────────────────────────────────────────────────────

const ledger = defineTaskCollection({ id: BOARD, scope: "session" });
const board = taskBoard({
  name: BOARD,
  collection: ledger,
  workers: handler({
    name: "long-board-worker",
    inputSchema: taskWorkerInputSchema,
    outputSchema: z.unknown(),
    execute: (task) => task.goal
  }) as Parameters<typeof taskBoard>[0]["workers"],
  onIdle: "complete"
});

type Board = TaskCollectionRef;
const tasksOf = async (ctx: unknown): Promise<Board> =>
  (((ctx as { fns: Record<string, { tasks(): Promise<Board> }> }).fns)[BOARD]!).tasks();

const seedInput = z.object({ ids: z.array(z.string()), finished: z.boolean() });
const historyInput = z.object({ limit: z.number(), cursor: z.string().optional() });
const byIdInput = z.object({ id: z.string() });

/** One action: its block runs `body` with the board's tasks handle. */
const action = <T extends z.ZodTypeAny>(name: string, inputSchema: T, body: (input: z.infer<T>, ctx: unknown) => Promise<unknown>) => ({
  inputSchema,
  block: handler({ name: `long-board-${name}`, inputSchema, outputSchema: z.unknown(), uses: [board.mixin], execute: async (input, ctx) => (await body(input, ctx)) ?? null })
});

const flow = defineFlow({
  kind: "long-board",
  actions: {
    open: action("open", z.object({}), async (_input, ctx) => (await tasksOf(ctx)).count()),
    // Rows written as the board writes them, straight through its resource collection, so the
    // seed is no read of the board's.
    seed: action("seed", seedInput, async (input, ctx) => {
      const collection = (ctx as { resources: Record<string, ResourceCollectionRef> }).resources[BOARD]!;
      for (const id of input.ids) {
        const at = Number(id.slice(2));
        const row = taskSchema.parse({
          id,
          goal: `task ${id}`,
          status: input.finished ? DONE : OPEN,
          attempts: input.finished ? 1 : 0,
          createdAt: at,
          updatedAt: at,
          ...(input.finished ? { completedAt: at, output: { n: at } } : {})
        });
        await collection.create(id, row as never);
      }
      return input.ids.length;
    }),
    dispatch: action("dispatch", z.object({}), async (_input, ctx) => {
      const claimed = await (await tasksOf(ctx)).claim("goal-worker");
      return { claimed: claimed?.id ?? null };
    }),
    history: action("history", historyInput, async (input, ctx) => {
      const tasks = await tasksOf(ctx);
      if (tasks.listPage === undefined) return { missing: true };
      const page = await tasks.listPage(undefined, { limit: input.limit, ...(input.cursor !== undefined ? { cursor: input.cursor } : {}) });
      return { tasks: page.tasks.map((task) => ({ id: task.id, status: task.status })), next: page.next ?? null };
    }),
    byId: action("by-id", byIdInput, async (input, ctx) => {
      const tasks = await tasksOf(ctx);
      const row = tasks.getCommitted !== undefined ? await tasks.getCommitted(input.id) : tasks.get(input.id);
      return { status: row?.status ?? null };
    })
  }
})({ id: "long-board" });

// ── the stores, and the rows each request reads ──────────────────────────────

type StoreName = "memory" | "sqlite" | "postgres";

async function rawStores(name: StoreName): Promise<StoreRegistry> {
  if (name === "memory") return (await inMemoryStores().resolve(["primary"])) as StoreRegistry;
  if (name === "sqlite") return createSQLiteStores({ filename: join(goalTmpDir("long-board"), "store.db") });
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

/** The board's rows the store returned since the last `take()`, by task id. */
function recordReads(raw: StoreRegistry): { take(): string[] } {
  let read: string[] = [];
  const prefix = `${BOARD}/`;
  const note = (keys: Iterable<string>) => {
    for (const key of keys) if (key.startsWith(prefix)) read.push(key.slice(prefix.length));
  };
  const store = raw.resourceState as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const wrap = (verb: string, keysOf: (result: unknown, args: unknown[]) => Iterable<string>) => {
    const real = store[verb]?.bind(store);
    if (real === undefined) return;
    store[verb] = async (...args: unknown[]) => {
      const result = await real(...args);
      note(keysOf(result, args));
      return result;
    };
  };
  wrap("get", (result, args) => (result === undefined ? [] : [args[2] as string]));
  wrap("getByPrefix", (result) => Object.keys(result as Record<string, unknown>));
  wrap("getAll", (result) => Object.keys(result as Record<string, unknown>));
  wrap("listAcrossSessions", (result) => (result as Array<{ key?: string; resourceKey?: string }>).map((row) => row.resourceKey ?? row.key ?? ""));
  return {
    take() {
      const out = read;
      read = [];
      return out;
    }
  };
}

async function boot(raw: StoreRegistry) {
  const state = createFlowState({
    flows: [flow] as never,
    stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(raw) } } }
  });
  const runtime = await state.getRuntime();
  return async (actionName: string, input: unknown, sessionId: string): Promise<any> => {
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
}

/** Ids that sort in filing order: `f-` finished first, then `o-` open, numbered by filing time. */
const ids = (tag: "f" | "o", from: number, count: number) =>
  Array.from({ length: count }, (_v, i) => `${tag}-${String(from + i).padStart(6, "0")}`);

// ── the run ──────────────────────────────────────────────────────────────────

/** One board shape, seeded in its own session on one store. */
interface Seeded {
  name: StoreName;
  shape: (typeof fixture.boards)[number];
  session: string;
  finished: string[];
  isFinished: Set<string>;
  act: Awaited<ReturnType<typeof boot>>;
  reads: { take(): string[] };
}

await goal("task-board › a long board loads its open tasks", { model: "n/a", issue: "FIX-3306" })
  .setup(async ({ defer }) => {
    const seeded: Seeded[] = [];
    for (const name of ["memory", "sqlite", "postgres"] as const) {
      const raw = await rawStores(name);
      defer(() => (raw as { close?: () => void }).close?.());
      const reads = recordReads(raw);
      const act = await boot(raw);
      for (const shape of fixture.boards) {
        const session = `s_${shape.name}`;
        const finished = ids("f", 1, shape.finished);
        const open = ids("o", shape.finished + 1, shape.open);

        // 1. The empty board, then its rows.
        await act("open", {}, session);
        for (let i = 0; i < finished.length; i += SEED_BATCH) await act("seed", { ids: finished.slice(i, i + SEED_BATCH), finished: true }, session);
        for (let i = 0; i < open.length; i += SEED_BATCH) await act("seed", { ids: open.slice(i, i + SEED_BATCH), finished: false }, session);
        reads.take();
        seeded.push({ name, shape, session, finished, isFinished: new Set(finished), act, reads });
      }
    }
    return { seeded };
  })
  .leg("a", "the dispatch request reads no more rows than the open tasks, no finished one, and claims an open task", async ({ seeded, over, check, evidence }) => {
    for (const { name, shape, session, isFinished, act, reads } of over("boards", seeded)) {
      const tag = `${name}:${shape.name}`;
      const dispatched = (await act("dispatch", {}, session)) as { claimed: string | null };
      const dispatchReads = reads.take();
      const dispatchFinished = dispatchReads.filter((id) => isFinished.has(id)).length;
      check(tag, dispatchReads.length <= shape.open, `the dispatch request read ${dispatchReads.length} rows, want at most the ${shape.open} open`);
      check(tag, dispatchFinished === 0, `the dispatch request read ${dispatchFinished} finished rows, want 0`);
      check(tag, dispatched.claimed !== null && !isFinished.has(dispatched.claimed), `claimed ${JSON.stringify(dispatched.claimed)}, want an open task`);
      evidence(`${tag} (${shape.finished} finished, ${shape.open} open) dispatch read ${dispatchReads.length} (${dispatchFinished} finished)`);
    }
  })
  .leg("b", "a history read returns one page of finished tasks, newest first, with a cursor to the next", async ({ seeded, over, check, fail, evidence }) => {
    for (const { name, shape, session, finished, isFinished, act, reads } of over("boards", seeded)) {
      const tag = `${name}:${shape.name}`;
      reads.take();
      const first = (await act("history", { limit: fixture.page }, session)) as { missing?: true; tasks?: Array<{ id: string; status: string }>; next?: string | null };
      const firstReads = reads.take();
      if (first.missing === true || first.tasks === undefined) {
        fail(tag, "the board has no history page read");
        continue;
      }
      const newestFirst = [...finished].reverse().slice(0, fixture.page);
      const got = over(`${tag} · first page`, first.tasks.map((task) => task.id));
      check(tag, JSON.stringify(got) === JSON.stringify(newestFirst), `the first page was ${got.length} tasks from ${got[0]} to ${got.at(-1)}, want the ${newestFirst.length} newest finished from ${newestFirst[0]}`);
      check(tag, first.next != null, `the first page carried no cursor, with ${shape.finished} finished tasks`);
      const finishedRead = firstReads.filter((id) => isFinished.has(id)).length;
      check(tag, finishedRead <= fixture.page, `the history read read ${finishedRead} finished rows, want at most the page of ${fixture.page}`);
      let secondNote = "";
      if (first.next != null) {
        const second = (await act("history", { limit: fixture.page, cursor: first.next }, session)) as { tasks: Array<{ id: string }> };
        const secondReads = reads.take().filter((id) => isFinished.has(id)).length;
        const want = [...finished].reverse().slice(fixture.page, fixture.page * 2);
        const gotNext = second.tasks.map((task) => task.id);
        check(tag, JSON.stringify(gotNext) === JSON.stringify(want), `the cursor's page was ${gotNext.length} tasks from ${gotNext[0]}, want ${want.length} from ${want[0]}`);
        check(tag, secondReads <= fixture.page, `the cursor's page read ${secondReads} finished rows, want at most ${fixture.page}`);
        secondNote = `, next page ${gotNext.length} (${secondReads} finished read)`;
      }
      evidence(`${tag} history page ${got.length} + cursor (${finishedRead} finished read${secondNote})`);
    }
  })
  .leg("c", "a finished task by id is one read of a finished row, and comes back done", async ({ seeded, over, check, evidence }) => {
    for (const { name, shape, session, finished, isFinished, act, reads } of over("boards", seeded)) {
      const tag = `${name}:${shape.name}`;
      reads.take();
      const target = finished[Math.floor(finished.length / 2)]!;
      const found = (await act("byId", { id: target }, session)) as { status: string | null };
      const byIdReads = reads.take();
      const byIdFinished = byIdReads.filter((id) => isFinished.has(id));
      check(tag, found.status === DONE, `${target} came back ${JSON.stringify(found.status)}, want ${DONE}`);
      check(tag, byIdFinished.length === 1 && byIdFinished[0] === target, `reading ${target} by id read ${byIdFinished.length} finished rows, want the one`);
      evidence(`${tag} by id ${byIdFinished.length} finished of ${byIdReads.length} read`);
    }
  })
  .run();
