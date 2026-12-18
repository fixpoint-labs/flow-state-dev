/**
 * A session field marked `written: "turn"` is a choice the user makes again
 * on each turn (which coder runs their code changes, say): their `respond`
 * sends it beside the message as `fields`, and the server writes it on their
 * own conversation when the turn starts, before anything in the turn reads
 * the session. `setSessionFields` may write it again too. It is never carried
 * at a hand-over: a linked session reads the conversation's current value,
 * never a copy that goes stale. A `written: "open"` field keeps today's rule,
 * written once at open and carried.
 *
 * A send whose `fields` the door can't take (undeclared, open-only, or a value
 * that doesn't parse) is refused whole: neither the field nor the message is
 * stored.
 *
 * On the real engine and HTTP router, through the built-in coordinator door.
 */
import { describe, expect, it } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { defineFlow, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { mockGenerator } from "@flow-state-dev/testing";
import { z } from "zod";
import { COORDINATOR_FLOW, defineCoordinatorFlow, SET_SESSION_FIELDS_ACTION, workerConfigSchema } from "../src/index";
import { defineWorkerTaskBoard } from "../src/conversation-board/worker-task-board";
import { claimedTask } from "../src/conversation-board/held-task";
import { workerTaskEntry } from "../src/conversation-board/task-entry";
import type { WorkerManifest } from "../src/manifest";
import type { WorkerInstallation } from "../src/workers/installation";
import { doorFields, setSessionFieldsAction, type SessionFields } from "../src/workers/session-fields";
import { workerDoorOf } from "../src/worker-door";
import { defineAgentWorkerFlow } from "../src/agent-worker-flow";
import { AFTER_REPLY_CONCURRENCY } from "../src/conversation-board/task-settled";
import { createWorkforceClient } from "../src/workers/client";
import { bootProjectsHost } from "./projects-harness";

const doorInput = z.object({ message: z.string() });

/** One turn on the probe or a delegate: the session state it ran with. */
type Seen = { flow: string; goal?: string; sessionId: string; state: Record<string, unknown> };

const FIELDS: SessionFields = {
  repository: { schema: z.string().min(1), written: "open" },
  coder: { schema: z.object({ harness: z.string().min(1), model: z.string().optional() }).strict(), written: "turn" },
};

/** What holds a probe turn in flight: `entered` when a turn starts, which then waits for `gate`. */
type Hold = { gate?: Promise<void>; entered?: () => void };

/**
 * A worker flow whose door takes fields through `doorFields`, and whose turn keeps the state it ran
 * with. Its door and its `setSessionFields` are concurrent as the built-in coordinator's are: the
 * door's policy is read off a built coordinator, and `setSessionFields` is that coordinator's entry.
 */
function probeFlow(installation: WorkerInstallation, seen: Seen[], hold: Hold) {
  const builtIn = (defineCoordinatorFlow({ installation, routeModel: "typesafe-ai/jev" })({ id: "built-in" }) as unknown as {
    actions: Record<string, { concurrency?: unknown }>;
  }).actions;
  const turn = handler({
    name: "probe-turn",
    inputSchema: doorInput,
    execute: async (_input, rawCtx) => {
      const ctx = rawCtx as unknown as BlockContext;
      seen.push({ flow: "probe", sessionId: ctx.session.identity.id, state: { ...(ctx.session.state as object) } });
      hold.entered?.();
      await hold.gate;
      return "ran";
    },
  });
  const door = doorFields(doorInput.strict(), installation.sessionFields);
  return defineFlow({
    kind: "probe",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: {
      respond: {
        inputSchema: door.inputSchema,
        block: door.writing(turn),
        userMessage: (i: { message: string }) => i.message,
        concurrency: builtIn.respond!.concurrency,
      },
      [SET_SESSION_FIELDS_ACTION]: builtIn[SET_SESSION_FIELDS_ACTION],
    },
  } as never);
}

/** The delegates' flow: a turn keeps the state its task ran with. */
function takerFlow(installation: WorkerInstallation, seen: Seen[]) {
  const board = defineWorkerTaskBoard({ installation, flowKind: "taker" });
  const turn = handler({
    name: "taker-turn",
    inputSchema: doorInput,
    resources: { ...installation.resources, ...board.resources },
    execute: async (_input, rawCtx) => {
      const ctx = rawCtx as unknown as BlockContext;
      await installation.resolveWorker(rawCtx, "taker");
      const held = (await claimedTask(ctx))?.row;
      if (held === undefined || seen.some((run) => run.goal === held.goal)) return "idle";
      seen.push({ flow: "taker", goal: held.goal, sessionId: ctx.session.identity.id, state: { ...(ctx.session.state as object) } });
      return "done";
    },
  });
  const planned = board.planned(turn);
  return defineFlow({
    kind: "taker",
    configSchema: workerConfigSchema(),
    session: installation.session(board.sessionStateShape),
    resources: { ...installation.resources, ...board.resources },
    actions: {
      respond: { inputSchema: doorInput, block: planned, userMessage: (i: { message: string }) => i.message },
      [SET_SESSION_FIELDS_ACTION]: setSessionFieldsAction(installation.sessionFields),
      ...board.actions,
    },
    internal: { actions: board.entries({ onMessageReceived: planned, onTaskSettled: planned, steerTurn: planned }) },
    task: { actions: { onTaskReceived: workerTaskEntry({ name: "taker-task", turn: planned }) } },
  } as never);
}

const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared, body: "", skills: [] });

async function boot(hold: Hold = {}) {
  const seen: Seen[] = [];
  const judgment = mockGenerator({ script: [{ when: () => true, then: { text: "Noted." } }] });
  const h = await bootProjectsHost({
    standardWorkers: [
      worker("lead", { flow: COORDINATOR_FLOW, delegates: ["eng.taker"] }),
      worker("eng.taker", { flow: "taker", description: "Takes tasks." }),
      worker("prober", { flow: "probe" }),
    ],
    sessionFields: FIELDS,
    lab: () => ({}),
    flows: (installation) => ({
      taker: { flow: takerFlow(installation, seen), roles: ["contributor", "manager"] },
      probe: probeFlow(installation, seen, hold),
      [COORDINATOR_FLOW]: defineCoordinatorFlow({ installation, routeModel: "typesafe-ai/jev" }),
    }),
    models: { generators: { "coordinator-judgment": judgment } },
  });
  const settled = async () => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const all = await h.runtime.stores.request.list({});
      if (!all.some((request: { status: string }) => request.status === "in_progress")) return;
      if (Date.now() > deadline) throw new Error("a request never finished");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const stateOf = async (sessionId: string) => (await h.runtime.stores.session.get(sessionId))!.state as Record<string, unknown>;
  /** The user lines stored in `sessionId`, as text. */
  const userLines = async (sessionId: string) => {
    const requests = await h.runtime.stores.request.list({ sessionId, withItems: true });
    return requests
      .flatMap((request) => request.items ?? [])
      .filter((item) => item.type === "message" && (item as { role?: string }).role === "user")
      .map((item) => ((item as unknown as { content: Array<{ text?: string }> }).content[0]?.text ?? ""));
  };
  return { ...h, seen, settled, stateOf, userLines };
}

describe("a session field written on each turn", () => {
  it("is written from respond's `fields` when the turn starts, before the turn reads the session, and the stored line is what was typed", { timeout: 30_000 }, async () => {
    const h = await boot();
    const session = await h.openSession("alice", "probe", { workerId: "prober" });
    await h.ok("alice", "probe", session, "respond", { message: "fix the login bug", fields: { coder: { harness: "codex", model: "m-1" } } });
    expect(h.seen.at(-1)!.state.coder).toEqual({ harness: "codex", model: "m-1" });
    expect(await h.userLines(session)).toEqual(["fix the login bug"]);

    // The next turn may pick again; one with no `fields` keeps the last pick.
    await h.ok("alice", "probe", session, "respond", { message: "again", fields: { coder: { harness: "cursor" } } });
    expect(h.seen.at(-1)!.state.coder).toEqual({ harness: "cursor" });
    await h.ok("alice", "probe", session, "respond", { message: "and again" });
    expect(h.seen.at(-1)!.state.coder).toEqual({ harness: "cursor" });
  });

  it("is taken by the built-in coordinator door, and its inventory row says so", { timeout: 30_000 }, async () => {
    const h = await boot();
    const session = await h.openSession("alice", COORDINATOR_FLOW, { workerId: "lead" });
    await h.ok("alice", COORDINATOR_FLOW, session, "respond", { message: "hello", fields: { coder: { harness: "codex" } } });
    expect((await h.stateOf(session)).coder).toEqual({ harness: "codex" });
    const coordinator = defineCoordinatorFlow({ installation: h.installation, routeModel: "typesafe-ai/jev" })({ id: COORDINATOR_FLOW });
    expect(workerDoorOf(coordinator as never)).toMatchObject({ door: "respond", takesFields: true });
    // Both built-in flows' `setSessionFields` wait behind the conversation's turn, as the probe's does.
    const agent = defineAgentWorkerFlow({ installation: h.installation })({ id: "agent" });
    for (const flow of [coordinator, agent] as unknown as { actions: Record<string, { concurrency?: unknown }> }[]) {
      expect(flow.actions[SET_SESSION_FIELDS_ACTION]!.concurrency).toBe(AFTER_REPLY_CONCURRENCY);
    }
  });

  it("refuses a send whose fields name an open-only or undeclared field, or a value that doesn't parse: neither the field nor the line is stored", { timeout: 30_000 }, async () => {
    const h = await boot();
    const session = await h.openSession("alice", "probe", { workerId: "prober" });
    for (const fields of [{ repository: "repo-a" }, { branch: "main" }, { coder: { harness: "" } }, { coder: { harness: "codex", extra: 1 } }]) {
      const sent = await h.act("alice", "probe", session, "respond", { message: "sneaky", fields });
      expect(sent.settled).not.toBe("completed");
    }
    const state = await h.stateOf(session);
    expect(state.repository).toBeUndefined();
    expect(state.coder).toBeUndefined();
    expect(await h.userLines(session)).toEqual([]);
    expect(h.seen).toEqual([]);
  });

  it("may be written again by `setSessionFields`, while an open field stays write-once", { timeout: 30_000 }, async () => {
    const h = await boot();
    const session = await h.openSession("alice", "probe", { workerId: "prober" });
    await h.ok("alice", "probe", session, SET_SESSION_FIELDS_ACTION, { worker: "prober", fields: { repository: "repo-a", coder: { harness: "codex" } } });
    await h.ok("alice", "probe", session, SET_SESSION_FIELDS_ACTION, { fields: { coder: { harness: "cursor" } } });
    const again = await h.act("alice", "probe", session, SET_SESSION_FIELDS_ACTION, { fields: { repository: "repo-b" } });
    expect(JSON.stringify(again.error)).toContain("already has one");
    expect(await h.stateOf(session)).toMatchObject({ repository: "repo-a", coder: { harness: "cursor" } });
  });

  // A screen's own button (a re-run on another coder) writes the pick with no line sent, and never learns the session's flow.
  it("is written through the client's `setSessionFields`, on the flow the session runs on; a refusal rejects with its reason and writes nothing", { timeout: 30_000 }, async () => {
    const h = await boot();
    const session = await h.openSession("alice", "probe", { workerId: "prober" });
    const alice = createWorkforceClient(createClient({ userId: "alice", fetcher: h.fetcherFor("alice") }));
    expect(await alice.setSessionFields(session, { coder: { harness: "codex" } })).toEqual({ coder: { harness: "codex" } });
    expect((await h.stateOf(session)).coder).toEqual({ harness: "codex" });
    await expect(alice.setSessionFields(session, { coder: { harness: "" } })).rejects.toThrow(/Refused: "coder"/);
    expect((await h.stateOf(session)).coder).toEqual({ harness: "codex" });
  });

  it("is waited for by the client's `setSessionFields` for as long as the turn in front of it runs: it gives up on no clock", { timeout: 30_000 }, async () => {
    // The write is held until a turn in flight ends, and a caller that stopped waiting could not take it back:
    // a re-run that gave up at half a minute would report a failure, and the pick would still move later.
    const h = await boot();
    const session = await h.openSession("alice", "probe", { workerId: "prober" });
    const fsd = createClient({ userId: "alice", fetcher: h.fetcherFor("alice") });
    const waits: Array<number | undefined> = [];
    const watched = {
      ...fsd,
      flow: (name: string) => {
        const flow = fsd.flow(name);
        return {
          ...flow,
          send: async (...sent: Parameters<typeof flow.send>) => {
            const handle = await flow.send(...sent);
            return { ...handle, result: (options?: { timeoutMs?: number }) => (waits.push(options?.timeoutMs), handle.result(options)) };
          },
        };
      },
    } as typeof fsd;
    await createWorkforceClient(watched).setSessionFields(session, { coder: { harness: "codex" } });
    expect(waits).toEqual([undefined]);
  });

  it("is written by `setSessionFields` only once a turn in flight has settled: the running turn keeps the value it started with", { timeout: 30_000 }, async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let arrived!: () => void;
    const inTurn = new Promise<void>((resolve) => (arrived = resolve));
    const h = await boot({ gate, entered: () => arrived() });
    const session = await h.openSession("alice", "probe", { workerId: "prober" });
    const turn = h.act("alice", "probe", session, "respond", { message: "fix it", fields: { coder: { harness: "codex" } } });
    await inTurn;
    expect((await h.stateOf(session)).coder).toEqual({ harness: "codex" });

    const write = h.act("alice", "probe", session, SET_SESSION_FIELDS_ACTION, { fields: { coder: { harness: "cursor" } } });
    // Long enough for a write that doesn't wait to have landed many times over.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await h.stateOf(session)).coder).toEqual({ harness: "codex" });
    const writes = (await h.runtime.stores.request.list({ sessionId: session })).filter((request) => request.actionName === SET_SESSION_FIELDS_ACTION);
    expect(writes.map((request) => request.status)).not.toContain("completed");

    open();
    expect((await turn).settled).toBe("completed");
    expect(h.seen.at(-1)!.state.coder).toEqual({ harness: "codex" });
    expect((await write).settled).toBe("completed");
    expect((await h.stateOf(session)).coder).toEqual({ harness: "cursor" });
  });

  describe("a write sent while a turn runs, then a second turn", () => {
    /** Turn A held in flight, `setSessionFields({ coder: cursor })`, then turn B with `bFields`; the gate opens once B is sent. */
    async function sequence(bFields: Record<string, unknown> | undefined) {
      let open!: () => void;
      const gate = new Promise<void>((resolve) => (open = resolve));
      let entries = 0;
      const h = await boot({ gate, entered: () => (entries += 1) });
      const session = await h.openSession("alice", "probe", { workerId: "prober" });
      const a = h.act("alice", "probe", session, "respond", { message: "A", fields: { coder: { harness: "codex" } } });
      while (entries < 1) await new Promise((resolve) => setTimeout(resolve, 5));
      const write = h.act("alice", "probe", session, SET_SESSION_FIELDS_ACTION, { fields: { coder: { harness: "cursor" } } });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const b = h.act("alice", "probe", session, "respond", { message: "B", ...(bFields === undefined ? {} : { fields: bFields }) });
      await new Promise((resolve) => setTimeout(resolve, 300));
      const startedWhileAHeld = entries;
      open();
      await Promise.all([a, write, b]);
      await h.settled();
      const seenByB = h.seen.find((_run, index) => index === 1)?.state.coder;
      return { startedWhileAHeld, seenByB, stored: (await h.stateOf(session)).coder };
    }

    it("B's own pick wins: the older write never lands over it", { timeout: 30_000 }, async () => {
      const run = await sequence({ coder: { harness: "claude-code" } });
      expect(run.seenByB).toEqual({ harness: "claude-code" });
      expect(run.stored).toEqual({ harness: "claude-code" });
    });

    it("B with no pick of its own: the write lands, and is not undone", { timeout: 30_000 }, async () => {
      const run = await sequence(undefined);
      expect(run.stored).toEqual({ harness: "cursor" });
    });
  });

  it("is not carried at a hand-over, where the open field is; and a task's session refuses one", { timeout: 30_000 }, async () => {
    const h = await boot();
    const session = await h.openSession("alice", COORDINATOR_FLOW, { workerId: "lead" });
    await h.ok("alice", COORDINATOR_FLOW, session, SET_SESSION_FIELDS_ACTION, { worker: "lead", fields: { repository: "repo-a", coder: { harness: "codex" } } });
    await h.ok("alice", COORDINATOR_FLOW, session, "createTask_tasks", { goal: "look", assignee: "eng.taker" });
    await h.settled();
    const task = h.seen.find((run) => run.goal === "look")!;
    expect(task.state.repository).toBe("repo-a");
    expect(task.state).not.toHaveProperty("coder");

    const write = await h.act("alice", "taker", task.sessionId, SET_SESSION_FIELDS_ACTION, { fields: { coder: { harness: "cursor" } } });
    expect(JSON.stringify(write.error)).toContain("can't be set");
    expect(await h.stateOf(task.sessionId)).not.toHaveProperty("coder");
  });
});
