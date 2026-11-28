/**
 * A durable board reached in another session by naming it, through its own
 * capability: `ctx.cap.<name>.at({ session })` and
 * `ctx.cap.<name>.acrossSessions()`, on the real path (`runAction` →
 * `createExecutionContext` → the block).
 *
 * Why these matter: a board kept per session is only useful across sessions
 * when a block can name the session that holds the row it works. A worker
 * settles its task on the conversation that filed it, and a screen lists every
 * conversation's board, so the reach must read and write the named session's
 * rows (never the caller's own), and must answer a session of another owner
 * as one nobody holds, exactly as `ctx.resources.at` does.
 */
import { describe, expect, it } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { createFlowRegistry, defaultBodyUserIdPrincipalResolver, runAction } from "@flow-state-dev/engine";
import { createInMemoryBus, createInMemoryStores } from "@flow-state-dev/engine/host";
import { defineTaskCollection } from "../../src/tasks";
import { taskBoard } from "../../src/task-board";

const ORG = "acme";

const ledger = defineTaskCollection({ id: "work", scope: "session" });
const board = taskBoard({ name: "work", collection: ledger, workers: {}, boardId: "work" });

type Op = (ctx: any) => Promise<unknown>;
let op: Op = async () => null;

const run = handler({
  name: "run",
  inputSchema: z.object({}),
  outputSchema: z.object({ out: z.unknown() }),
  uses: [board.capability],
  execute: async (_input, ctx) => {
    try {
      return { out: { ok: await op(ctx) } };
    } catch (error) {
      return { out: { error: (error as Error).name } };
    }
  }
});

const launch = defineFlow({ kind: "launch", actions: { run } })();
const coder = defineFlow({ kind: "coder", actions: { run } })();

async function boot() {
  const registry = createFlowRegistry();
  registry.register(launch);
  registry.register(coder);
  const stores = { ...createInMemoryStores(), bus: createInMemoryBus() };
  const runtimeConfig = { requestHost: { flows: registry }, hostResolver: defaultBodyUserIdPrincipalResolver };
  /** Run `fn` as a block of `flow` in `userId`'s session `sessionId`, and return what it got back. */
  const inSession = async (flow: typeof launch, sessionId: string, fn: Op, userId = "alice") => {
    op = fn;
    const result = await runAction({
      flow,
      actionName: "run",
      input: {},
      sessionId,
      stores,
      runtimeConfig,
      userId,
      orgId: ORG,
      principalKind: "person",
      source: "http"
    });
    expect(result.error).toBeUndefined();
    return (result.output as { out: unknown }).out;
  };
  return { inSession, stores };
}

const goals = (tasks: Array<{ goal?: string }>) => tasks.map((task) => task.goal).sort();

describe("ctx.cap.<board>.at({ session })", () => {
  it("files, reads and settles a row on the named session's board, by another flow, and leaves the caller's own board alone", async () => {
    const env = await boot();
    await env.inSession(launch, "chat", async (ctx) => ctx.cap.work.createTask({ id: "t1", goal: "export the CSV" }));

    // coder, in a session of its own, reads the launch chat's row and completes it there.
    const read = await env.inSession(coder, "coder-1", async (ctx) => (await ctx.cap.work.at({ session: "chat" }).getTask("t1"))?.goal);
    expect(read).toEqual({ ok: "export the CSV" });
    const settled = await env.inSession(coder, "coder-1", async (ctx) => {
      const tasks = await ctx.cap.work.at({ session: "chat" }).tasks();
      const claimed = await tasks.claim("coder");
      return { claimed: claimed?.id, outcome: await tasks.complete("t1", { done: true }) };
    });
    expect(settled).toMatchObject({ ok: { claimed: "t1" } });

    // The launch chat's own read sees the settle; coder's own board holds nothing.
    const status = await env.inSession(launch, "chat", async (ctx) => (await ctx.cap.work.getTask("t1"))?.status);
    expect(status).toEqual({ ok: "completed" });
    const own = await env.inSession(coder, "coder-1", async (ctx) => (await ctx.cap.work.listTasks()).length);
    expect(own).toEqual({ ok: 0 });
  });

  it("tells the named session's board watchers about a row filed there from another session", async () => {
    const env = await boot();
    await env.inSession(launch, "chat", async (ctx) => ctx.cap.work.createTask({ id: "t1", goal: "export the CSV" }));
    // What a view of the launch chat's board watches: its ledger's scope topic, narrowed to the board.
    const heard: Array<{ kind: string; ids?: readonly string[] }> = [];
    env.stores.bus.subscribe({ scope: "session", id: "chat", tenantId: "", resource: "work" }, (notice) => heard.push(notice));

    await env.inSession(coder, "coder-1", async (ctx) => ctx.cap.work.at({ session: "chat" }).createTask({ id: "t2", goal: "a sub-task" }));

    expect(heard.filter((notice) => notice.kind === "board" && notice.ids?.includes("t2"))).toHaveLength(1);
  });

  it("answers another user's session as one nobody holds, and writes nothing there", async () => {
    const env = await boot();
    await env.inSession(launch, "bobs-chat", async (ctx) => ctx.cap.work.createTask({ id: "t1", goal: "bob's" }), "bob");

    const theirs = await env.inSession(coder, "coder-1", async (ctx) => ctx.cap.work.at({ session: "bobs-chat" }).listTasks());
    const nobody = await env.inSession(coder, "coder-1", async (ctx) => ctx.cap.work.at({ session: "no-such" }).listTasks());
    expect(theirs).toEqual({ error: "SessionNotFoundError" });
    expect(theirs).toEqual(nobody);

    const written = await env.inSession(coder, "coder-1", async (ctx) => ctx.cap.work.at({ session: "bobs-chat" }).createTask({ goal: "planted" }));
    expect(written).toEqual({ error: "SessionNotFoundError" });
    const bobs = await env.inSession(launch, "bobs-chat", async (ctx) => goals(await ctx.cap.work.listTasks()), "bob");
    expect(bobs).toEqual({ ok: ["bob's"] });
  });
});

describe("ctx.cap.<board>.acrossSessions()", () => {
  it("lists every session's rows of the owner, each with its session, and none of another owner's", async () => {
    const env = await boot();
    await env.inSession(launch, "chat-1", async (ctx) => ctx.cap.work.createTask({ id: "a", goal: "first" }));
    await env.inSession(coder, "chat-2", async (ctx) => ctx.cap.work.createTask({ id: "b", goal: "second" }));
    await env.inSession(launch, "bobs-chat", async (ctx) => ctx.cap.work.createTask({ id: "c", goal: "bob's" }), "bob");

    const listed = await env.inSession(launch, "chat-1", async (ctx) => {
      const page = await ctx.cap.work.acrossSessions().list();
      return page.entries.map((entry: { session: string; task: { id: string } }) => `${entry.session}:${entry.task.id}`).sort();
    });
    expect(listed).toEqual({ ok: ["chat-1:a", "chat-2:b"] });
  });

  it("reads one session's board by naming it, alone or with a task id, and answers a session it can't reach as an empty board", async () => {
    // A screen of one conversation's tasks reads that conversation alone.
    const env = await boot();
    await env.inSession(launch, "chat-1", async (ctx) => ctx.cap.work.createTasks([{ id: "a", goal: "first" }, { id: "b", goal: "second" }]));
    await env.inSession(launch, "chat-2", async (ctx) => ctx.cap.work.createTask({ id: "a", goal: "elsewhere" }));
    await env.inSession(launch, "bobs-chat", async (ctx) => ctx.cap.work.createTask({ id: "a", goal: "bob's" }), "bob");

    const read = await env.inSession(coder, "coder-1", async (ctx) => {
      const across = ctx.cap.work.acrossSessions();
      const goals = (page: { entries: Array<{ session: string; task: { goal: string } }> }) => page.entries.map((e) => `${e.session}:${e.task.goal}`);
      return {
        chat1: goals(await across.list({ where: { session: "chat-1" } })),
        chat2a: goals(await across.list({ where: { session: "chat-2", taskId: "a" } })),
        bobs: goals(await across.list({ where: { session: "bobs-chat" } })),
      };
    });
    expect(read).toEqual({ ok: { chat1: ["chat-1:first", "chat-1:second"], chat2a: ["chat-2:elsewhere"], bobs: [] } });
  });

  it("finds one task by its id, in whichever session holds it", async () => {
    const env = await boot();
    await env.inSession(launch, "chat-1", async (ctx) => ctx.cap.work.createTask({ id: "a", goal: "first" }));
    await env.inSession(launch, "chat-2", async (ctx) => ctx.cap.work.createTask({ id: "b", goal: "second" }));

    const found = await env.inSession(coder, "coder-1", async (ctx) => {
      const page = await ctx.cap.work.acrossSessions().list({ where: { taskId: "b" } });
      return page.entries.map((entry: { session: string; task: { goal: string } }) => [entry.session, entry.task.goal]);
    });
    expect(found).toEqual({ ok: [["chat-2", "second"]] });
  });
});

describe("which boards reach", () => {
  it("a board shared to a lineage has one board for the lineage, so its accessor offers no reach", () => {
    // Its rows are kept per lineage, which a read across sessions refuses and
    // a named session's board doesn't hold: offering the reach would fail at runtime.
    const shared = taskBoard({
      name: "shared",
      collection: defineTaskCollection({ id: "shared", scope: "session", sharedToLineage: true }),
      workers: {},
    });
    const accessor = shared.capability.fns!({} as never) as Record<string, unknown>;
    expect(accessor.at).toBeUndefined();
    expect(accessor.acrossSessions).toBeUndefined();
    expect(accessor.task).toBeUndefined();
  });

  it("refuses a ledger declared with partitionBy, by name: boards kept per conversation are session-scoped", () => {
    expect(() => defineTaskCollection({ id: "old", scope: "user", partitionBy: () => "p" } as never)).toThrow(
      /partitionBy is gone.*scope: "session"/
    );
  });
});
