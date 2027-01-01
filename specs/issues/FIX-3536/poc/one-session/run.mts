/**
 * POC: can one session per item per person run a task, wait with no lease, be woken, be cancelled
 * and be started again? See README.md. Throwaway evidence, not production code.
 */
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, defineResourceCollection, dispatcher, handler, sequencer } from "../../../../../packages/core/src/index.ts";
import { readCommitted, updateStateWith } from "../../../../../packages/core/src/helpers/index.ts";
import { dispatchThroughSeam } from "../../../../../packages/core/src/internal/index.ts";
import { createFlowState, inMemoryStores, runAction } from "../../../../../packages/engine/src/index.ts";
import { taskSettledEntry } from "../../../../../packages/orchestration/src/index.ts";
import { defineTaskCollection, getOrCreateTaskCollection, resolveResourceCollection } from "../../../../../packages/orchestration/src/tasks/index.ts";
import { taskBoard, taskLedgers, taskWorkerInputSchema, waitExternally } from "../../../../../packages/orchestration/src/task-board/index.ts";

const LEDGER = "orchestrator-items";
const FLOW = "orchestrator";
const ITEM_FLOW = "poc-work-item";
/** `into-internal` hands the task straight to a session at a reserved id, which the engine refuses. */
const INTO_INTERNAL = process.env.POC_CONTROL === "into-internal";
/** `no-fence` is the control: a write that checks nobody. Its stale write must land. */
const FENCED = process.env.POC_CONTROL !== "no-fence";

const ledger = defineTaskCollection({ id: LEDGER, scope: "user" });
const items = defineResourceCollection({
  pattern: "poc-items/*", scope: "org", flowIsolation: false, prefetchMode: "lazy",
  stateSchema: z.object({ holder: z.string().nullable().default(null), starts: z.number().default(0), notes: z.array(z.string()).default([]) }),
});
const resources = { items, [LEDGER]: ledger };
/** The small session that listens for the item, one per person: phase 1's. */
const listenerOf = (user: string, item: string) => `fsd-internal.poc-work-item-${user}-${item}`;

const turns: { session: string; item: string; attempt: number; steers: string[]; wrote: boolean }[] = [];
const gates = new Map<string, Promise<void>>();
const entered = new Map<string, () => void>();

const tasksOf = (ctx: any) => getOrCreateTaskCollection({ ctx, backing: "resource", collectionId: LEDGER, collection: resolveResourceCollection(ctx, LEDGER)! as never });
const open = (task: { status: string }) => !["done", "failed", "cancelled"].includes(task.status);

/** One orchestrator turn: note it on the item if this start still holds it, then wait. */
const run = handler({
  name: "poc-run", inputSchema: taskWorkerInputSchema, outputSchema: z.any(), resources,
  execute: async (task: any, ctx: any) => {
    const { item, start } = task.input;
    const board = await tasksOf(ctx);
    const row = board.get(task.taskId)!;
    const gate = gates.get(`${ctx.session.identity.userId}:${start}`);
    entered.get(`${ctx.session.identity.userId}:${start}`)?.();
    await gate;
    const ref = await ctx.resources.items.get(item);
    const wrote = await updateStateWith(ref as any, (state: any) =>
      FENCED && (state.holder !== ctx.session.identity.userId || state.starts !== start)
        ? { state, result: false }
        : { state: { ...state, notes: [...state.notes, `${ctx.session.identity.userId}#${start}`] }, result: true });
    turns.push({ session: ctx.session.identity.id, item, attempt: row.attempts, steers: [...(task.input.text ? [task.input.text] : []), ...(row.steers ?? []).map((steer: any) => steer.message)], wrote: wrote === true });
    const waited = await waitExternally(ctx, board, { prompt: `Waiting on ${item}.`, events: [{ event: "work-item", key: item }] });
    return { waited: waited.ok ? "waiting" : waited.reason };
  },
});

const board = taskBoard({
  name: "poc-orchestrator", boardId: LEDGER, mode: "delegation", collection: ledger,
  workers: {
    orchestrator: dispatcher({ name: "poc-dispatch", type: "task", flowKind: FLOW, action: "run", session: INTO_INTERNAL ? { by: (task: any) => ({ id: `fsd-internal.poc-orchestrator-${task.input.input.item}`, state: {} }) } : { key: (task: any) => `item:${task.input.item}` } } as never),
  },
});

/** What reaches the listening session: a start, something that happened, or a cancel. It files, steers or cancels the orchestrator's task, and drains. */
const wakeInput = z.object({ what: z.enum(["start", "event", "cancel"]), item: z.string(), text: z.string().default("") });
const wake = handler({
  name: "poc-wake", inputSchema: wakeInput, outputSchema: z.object({}), resources,
  execute: async ({ what, item, text }: any, ctx: any) => {
    const tasks = await tasksOf(ctx);
    const mine = tasks.list().find((task: any) => task.input?.item === item && open(task));
    if (what === "start" && mine === undefined) {
      const ref = await ctx.resources.items.getOrCreate(item, {});
      const start = await updateStateWith(ref as any, (state: any) => ({ state: { ...state, holder: ctx.session.identity.userId, starts: state.starts + 1 }, result: state.starts + 1 }));
      await tasks.createTask({ goal: `Run ${item}`, assignee: "orchestrator", input: { item, start } } as never);
    }
    if (what === "event" && mine === undefined) {
      // Still held, but its last task took all the messages a task can and ended: file the next, on the same start.
      const ref = await ctx.resources.items.get(item);
      const held = await readCommitted(ref as any, (state: any) => state);
      if (held.holder === ctx.session.identity.userId) await tasks.createTask({ goal: `Run ${item}`, assignee: "orchestrator", input: { item, start: held.starts, text } } as never);
    }
    if (what === "event" && mine !== undefined) await tasks.steer!(mine.id, { message: text, from: "service", by: "work-item" } as never);
    if (what === "cancel") {
      if (mine !== undefined) await tasks.cancel(mine.id, "stopped");
      await updateStateWith((await ctx.resources.items.get(item)) as any, (state: any) => ({ state: { ...state, holder: null }, result: true }));
    }
    return {};
  },
});
const heard = taskSettledEntry({ block: handler({ name: "poc-settled", inputSchema: z.unknown(), outputSchema: z.unknown(), execute: () => ({}) }) });
const workItem = defineFlow({
  kind: ITEM_FLOW,
  session: { stateSchema: z.object({ item: z.string().nullable().default(null) }) },
  request: { concurrency: "queue" },
  actions: {},
  internal: { actions: { onTaskSettled: heard, wake: { block: sequencer({ name: "poc-wake-turn", inputSchema: wakeInput }).step(wake).step(board.drain as never) } } },
} as never)({ id: ITEM_FLOW });
const orchestrator = defineFlow({
  kind: FLOW, actions: {}, resources,
  task: { actions: { run: { block: run, from: taskLedgers({ name: "poc-door", resolve: async (_id: string, ctx: any) => tasksOf(ctx) }) } } },
} as never)({ id: FLOW });

/** Any other flow: a conversation that starts, tells or cancels. */
const desk = defineFlow({
  kind: "desk",
  actions: {
    send: {
      block: handler({
        name: "poc-send", inputSchema: wakeInput, outputSchema: z.any(),
        execute: async (input: any, ctx: any) => {
          const sent = await dispatchThroughSeam(ctx, { type: "internal", action: "wake", flowKind: ITEM_FLOW, session: { id: listenerOf(ctx.session.identity.userId, input.item), state: { item: input.item } }, payload: input, from: "poc" } as never);
          if (!(sent as any).ok) throw new Error(JSON.stringify(sent));
          return {};
        },
      }),
    },
  },
} as never)({ id: "desk" });

delete process.env.FSDEV_DEFAULT_MODEL; // it calls no model
for (const level of ["debug", "info", "warn"] as const) console[level] = () => {}; // the engine narrates every block
const state = createFlowState({ flows: [workItem, orchestrator, desk] as never, stores: { default: { primary: inMemoryStores() } } } as never);
const runtime = await state.getRuntime();
let calls = 0;
const send = async (user: string, what: string, text = "", item = "fix-login") => {
  const done = await runAction({ orgId: DEFAULT_ORG_ID, flow: desk as never, actionName: "send", input: { what, item, text }, userId: user, sessionId: `desk-${user}-${calls++}`, stores: runtime.stores, runtimeConfig: { ...runtime.runtimeConfig } } as never);
  if ((done as any).error) throw (done as any).error;
};
const rows = async (user: string) => Object.values(await runtime.stores.resourceState.getByPrefix("user", `${user}:~org:${DEFAULT_ORG_ID}`, `${LEDGER}/`)).map((saved: any) => saved.state).sort((a: any, b: any) => a.createdAt - b.createdAt);
const item = async () => ((await runtime.stores.resourceState.get("org", DEFAULT_ORG_ID, "poc-items/fix-login")) as any)?.state;
const until = async (test: () => boolean | Promise<boolean>, label: string) => {
  for (let i = 0; i < 400; i++) { if (await test()) return; await new Promise((done) => setTimeout(done, 10)); }
  throw new Error(`timed out: ${label}. turns ${JSON.stringify(turns)} rows ${JSON.stringify(await rows("ann"))}`);
};
let failed = 0;
const check = (name: string, ok: boolean, saw: unknown) => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${JSON.stringify(saw)}`); };
const waiting = async (user: string) => (await rows(user)).some((row: any) => row.status === "waiting");

try {
  await send("ann", "start");
  await until(() => waiting("ann"), "the first turn waits");
  const [first] = await rows("ann");
  check("runs in a session of its own and waits with no lease", turns[0]!.session !== listenerOf("ann", "fix-login") && first.leaseUntil === undefined, { session: turns[0]?.session, status: first.status, lease: first.leaseUntil ?? null });

  await send("ann", "start");
  await new Promise((done) => setTimeout(done, 200));
  check("a second start from another conversation makes no second task", (await rows("ann")).length === 1 && turns.length === 1, { tasks: (await rows("ann")).length, turns: turns.length });

  await send("ann", "event", "its pull request merged");
  await until(() => turns.length === 2, "the event's turn");
  await until(() => waiting("ann"), "waits again");
  check("an event runs the same attempt in the same session, and reads it", turns[1]!.session === turns[0]!.session && turns[1]!.attempt === 1 && turns[1]!.steers.includes("its pull request merged"), turns[1]);

  await send("ann", "cancel");
  await until(async () => (await rows("ann"))[0].status === "cancelled", "cancelled");
  await send("ann", "event", "too late");
  await new Promise((done) => setTimeout(done, 200));
  check("a cancel ends the wait, and a later event runs nothing", turns.length === 2, { status: (await rows("ann"))[0].status, turns: turns.length });

  // Ann starts again; her turn is mid-work when Bob takes the item over.
  let release!: () => void;
  gates.set("ann:2", new Promise((done) => (release = done)));
  const reached = new Promise<void>((done) => entered.set("ann:2", done));
  await send("ann", "start");
  await reached;
  await send("bob", "start");
  await until(() => waiting("bob"), "bob's turn waits");
  release();
  await until(() => turns.length === 4, "ann's stale turn ends");
  const stale = turns.at(-1)!;
  check("starting again uses the same session", stale.session === turns[0]!.session, stale.session);
  check("another person gets a session of their own", turns.some((turn) => turn.session !== stale.session), [...new Set(turns.map((turn) => turn.session))]);
  check("a run whose start was taken over can't write", stale.wrote === false && !(await item()).notes.includes("ann#2"), { wrote: stale.wrote, item: await item() });

  // A task takes 20 messages in its life, and an item can hear far more.
  const before = turns.length;
  for (let n = 1; n <= 25; n++) {
    await send("bob", "event", `event ${n}`);
    await until(() => turns.length === before + n, `event ${n}`);
    await new Promise((done) => setTimeout(done, 60));
  }
  const last = turns.at(-1)!;
  const bobs = await rows("bob");
  check("25 events all run, past a task's limit of 20 messages", last.steers.includes("event 25") && last.session === turns.find((turn) => turn.session !== stale.session)!.session && last.wrote, { tasks: bobs.map((row: any) => `${row.status}, ${row.steers?.length ?? 0} messages`), sameSession: true, wrote: last.wrote });
} finally {
  await state.dispose();
}
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
