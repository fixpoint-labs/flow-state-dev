/**
 * A worker's steps for itself are tasks for `"self"` on its board (FIX-3302
 * D2): stored under the worker's own id, started by the board's pass once
 * their deps end (a delegate's task among them), each in a session of its
 * own through the flow's task entry. The last open step's ending wakes the
 * filer to answer with them; a turn so woken files more for itself at most
 * `MAX_ANSWERS_AGAIN` times in a row.
 *
 * The flow here is an app's own worker flow carrying the filing factory, whose
 * turn runs no model: it files what the test's controls say through the ref
 * the model's task tools read (`turnResolver`). Every turn is recorded; what a
 * test asserts about the board is read back from the store.
 */
import { describe, expect, it } from "vitest";
import { handler, defineFlow } from "@flow-state-dev/core";
import { type BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { MAX_ANSWERS_AGAIN, workerConfigSchema, type WorkerManifest } from "../src";
import { defineWorkerTaskBoard } from "../src/conversation-board/worker-task-board";
import { workerTaskEntry } from "../src/conversation-board/task-entry";
import { claimedTask } from "../src/conversation-board/held-task";
import { REPLY_CONCURRENCY } from "../src/conversation-board/task-settled";
import type { WorkerInstallation } from "../src/workers/installation";
import { ORG, boardWorkers, bootBoardHost, messageOf } from "./conversation-board-harness";

/** A row a turn files: for the worker itself unless it names an assignee. */
type Filing = { id: string; goal: string; deps?: string[]; assignee?: string; session?: "new" | "ongoing"; held?: boolean };

type Controls = {
  /** What a conversation turn of each worker files. */
  plans: Record<string, Filing[]>;
  /** What a task turn files, by the goal of the task it holds, on its first run. */
  underTask: Record<string, Filing[]>;
  /** Workers whose every woken turn files one more step for itself. */
  answerFiles: Set<string>;
  /** The code of each refused write. */
  rules: string[];
  turns: Array<{ worker: string; sessionId: string; kind: "turn" | "task" | "woken"; message: string; held?: string }>;
  /** What a conversation turn waits on after it files, before it answers. */
  pause?: Promise<void>;
  /** `false` hears a filed task's ending as a line, as a coordinator's fixed routing does (`endingWakes`). */
  endingsWake?: boolean;
};

const doorInput = z.object({ message: z.string() });

function stepperFlow(installation: WorkerInstallation, controls: Controls) {
  const board = defineWorkerTaskBoard({ installation, flowKind: "stepper" });
  const ran = new Set<string>();
  const turn = handler({
    name: "stepper-turn",
    inputSchema: doorInput,
    outputSchema: z.unknown(),
    resources: { ...installation.resources, ...board.resources },
    execute: async (input, rawCtx) => {
      const ctx = rawCtx as unknown as BlockContext;
      const worker = String((ctx.session.state as Record<string, unknown>).workerId);
      const held = (await claimedTask(ctx))?.row;
      const woken = input.message.startsWith('Task "');
      const kind = held !== undefined ? "task" : woken ? "woken" : "turn";
      controls.turns.push({ worker, sessionId: ctx.session.identity.id, kind, message: input.message, ...(held ? { held: held.id } : {}) });
      const ref = await board.board.turnResolver(ctx as never);
      const refused = async (write: () => Promise<unknown>) => {
        try {
          await write();
        } catch (error) {
          controls.rules.push((error as { code?: string }).code ?? String(error));
        }
      };
      const asInit = (filing: Filing) => ({
        id: filing.id,
        goal: filing.goal,
        assignee: filing.assignee ?? "self",
        ...(filing.deps ? { deps: filing.deps } : {}),
        ...(filing.session ? { session: filing.session } : {}),
        ...(filing.held ? { held: true } : {})
      });
      if (held !== undefined) {
        if (ran.has(held.id)) return `${held.goal}: answered`;
        ran.add(held.id);
        for (const filing of controls.underTask[held.goal] ?? []) await refused(() => ref!.createTask(asInit(filing)));
        return `${held.goal}#done`;
      }
      if (woken) {
        if (controls.answerFiles.has(worker)) {
          const n = controls.turns.filter((t) => t.kind === "woken").length;
          await refused(() => ref!.createTask({ id: `again-${n}`, goal: `one more step ${n}`, assignee: "self" }));
        }
        return `answered: ${input.message}`;
      }
      for (const filing of controls.plans[worker] ?? []) await refused(() => ref!.createTask(asInit(filing)));
      await controls.pause;
      return `${worker} planned`;
    }
  });
  const planned = board.planned(turn);
  const resolveWorker = handler({
    name: "stepper-resolve-worker",
    inputSchema: z.unknown(),
    outputSchema: z.object({ worker: z.string() }),
    resources: { ...installation.resources },
    execute: async (_input, ctx) => ({ worker: (await installation.resolveWorker(ctx, "stepper")).id })
  });
  return defineFlow({
    kind: "stepper",
    configSchema: workerConfigSchema(),
    session: { ...installation.session(board.sessionStateShape), serverOwned: [...board.serverOwned] },
    resources: { ...installation.resources, ...board.resources },
    request: { hooks: { requestStarted: [resolveWorker] } },
    actions: {
      // A reply holds the conversation: an ending's notice waits for it, as in the shipped flows.
      respond: { inputSchema: doorInput.strict(), block: planned, userMessage: (input: { message: string }) => input.message, concurrency: REPLY_CONCURRENCY },
      ...board.actions
    },
    views: board.views,
    internal: { actions: board.entries({ onMessageReceived: planned, onTaskSettled: planned, steerTurn: planned, endingWakes: () => controls.endingsWake !== false }) },
    task: { actions: { onTaskReceived: workerTaskEntry({ name: "stepper-task", turn: planned }) } }
  } as never);
}

const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared, body: "", skills: [] });

function host(holds?: ReadonlyMap<string, Promise<void>>) {
  const controls: Controls = { plans: {}, underTask: {}, answerFiles: new Set(), rules: [], turns: [] };
  const h = bootBoardHost({
    standard: [
      ...boardWorkers(),
      worker("writer", { flow: "stepper" }),
      worker("editor", { flow: "stepper", delegates: ["writer", "eng.tasker"] })
    ],
    flows: (installation) => ({ stepper: { flow: stepperFlow(installation, controls), roles: ["contributor", "manager"] } }),
    ...(holds ? { holds } : {})
  });
  const open = async (userId: string, workerId: string): Promise<string> => {
    const created = await h.create(userId, "stepper", { state: { workerId } });
    if (created.status >= 300) throw new Error(`creating ${workerId}'s session failed: ${JSON.stringify(created.body)}`);
    return created.body.session!.id;
  };
  const say = async (session: string, message: string) => {
    const result = await h.act("alice", session, "respond", { message }, "stepper");
    expect(result.error, messageOf(result.error)).toBeUndefined();
    return result;
  };
  const byId = async (id: string) => (await h.rows("alice")).find((row) => row.id === id);
  return Object.assign(h, { controls, open, say, byId });
}

describe("a worker files steps for itself on its board", () => {
  it("stores each under its id; a step depending on a delegate's task starts after it; only the last step's ending wakes the filer", async () => {
    let release!: () => void;
    const h = host(new Map([["research", new Promise<void>((resolve) => (release = resolve))]]));
    h.controls.plans.editor = [
      { id: "d-research", goal: "[hold:research] Find the facts", assignee: "eng.tasker" },
      { id: "s-outline", goal: "Outline the post" },
      { id: "s-draft", goal: "Draft the post", deps: ["s-outline", "d-research"] }
    ];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "write the post");
      // The outline runs; the draft waits on the delegate's research.
      for (let i = 0; i < 200 && (await h.byId("s-outline"))?.status !== "done"; i++) await new Promise((r) => setTimeout(r, 20));
      expect((await h.byId("s-outline"))?.status).toBe("done");
      expect((await h.byId("s-draft"))?.status).toBe("queued");
      release();
      await h.settled();

      const outline = (await h.byId("s-outline"))!;
      const draft = (await h.byId("s-draft"))!;
      const research = (await h.byId("d-research"))!;
      expect([outline, draft].map((row) => [row.assignee, row.status, row.attempts])).toEqual([
        ["editor", "done", 1],
        ["editor", "done", 1]
      ]);
      expect(research.status).toBe("done");
      expect(draft.startedAt!).toBeGreaterThanOrEqual(research.completedAt!);
      // Each in a session of its own, none the conversation's.
      expect(new Set([outline.run?.sessionId, draft.run?.sessionId, talk]).size).toBe(3);
      // The outline's ending is a line; the draft's, the last step, wakes the turn once.
      const woken = h.controls.turns.filter((turn) => turn.kind === "woken" && turn.sessionId === talk);
      expect(woken.filter((turn) => turn.message.includes("(s-outline)"))).toEqual([]);
      expect(woken.filter((turn) => turn.message.includes("(s-draft)"))).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 30_000);

  // A coordinator under fixed routing hears a filed task's ending as a line, but a turn that
  // filed steps for itself still answers with them: the steps' wake is not the routing's.
  it("the last step's ending wakes the filer even where its filed tasks' endings are lines", async () => {
    let release!: () => void;
    const h = host(new Map([["research", new Promise<void>((resolve) => (release = resolve))]]));
    h.controls.endingsWake = false;
    h.controls.plans.editor = [
      { id: "d-research", goal: "[hold:research] Find the facts", assignee: "eng.tasker" },
      { id: "s-outline", goal: "Outline the post" }
    ];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "write the post");
      const woken = () => h.controls.turns.filter((turn) => turn.kind === "woken" && turn.sessionId === talk);
      const wokenBy = (id: string) => woken().filter((turn) => turn.message.includes(`(${id})`));
      // The delegate's research is still held: the outline is the turn's last open step.
      for (let i = 0; i < 250 && wokenBy("s-outline").length === 0; i++) await new Promise((r) => setTimeout(r, 20));
      expect((await h.byId("s-outline"))?.status).toBe("done");
      expect(wokenBy("s-outline")).toHaveLength(1);
      // The delegate's task ends later: a line, no turn.
      release();
      await h.settled();
      expect((await h.byId("d-research"))?.status).toBe("done");
      expect(wokenBy("d-research")).toEqual([]);
    } finally {
      release();
      await h.dispose();
    }
  }, 30_000);

  // A step starts in a fresh session: the only way it learns what the step it waited on found is its brief.
  it("a step's turn reads the result of each step it depends on", async () => {
    const h = host();
    h.controls.plans.editor = [
      { id: "s-find", goal: "Find the launch code word" },
      { id: "s-use", goal: "Write the announcement", deps: ["s-find"] }
    ];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "announce it");
      await h.settled();
      const found = (await h.byId("s-find"))!;
      // What the first step answered: a fact no other turn says.
      expect(found.output).toBe("Find the launch code word#done");
      const used = h.controls.turns.find((turn) => turn.kind === "task" && turn.held === "s-use");
      expect(used?.message).toContain("Find the launch code word#done");
    } finally {
      await h.dispose();
    }
  }, 30_000);

  // Both end while the reply that filed them still runs, so both notices wait for it and are
  // handled one after the other with both steps already ended: one filing round, one wake.
  it("two steps that end together wake the filer once", async () => {
    const h = host();
    let resume!: () => void;
    h.controls.pause = new Promise<void>((resolve) => (resume = resolve));
    h.controls.plans.editor = [
      { id: "s-one", goal: "First half" },
      { id: "s-two", goal: "Second half" }
    ];
    try {
      const talk = await h.open("alice", "editor");
      const said = h.say(talk, "split it");
      const ended = async () => (await h.byId("s-one"))?.status === "done" && (await h.byId("s-two"))?.status === "done";
      for (let i = 0; i < 300 && !(await ended()); i++) await new Promise((r) => setTimeout(r, 20));
      expect(await ended()).toBe(true);
      resume();
      await said;
      await h.settled();
      const woken = h.controls.turns.filter((turn) => turn.kind === "woken" && turn.sessionId === talk);
      expect(woken).toHaveLength(1);
    } finally {
      resume();
      await h.dispose();
    }
  }, 30_000);

  it("a task turn's steps are its children: the task waits on them, ends after the last, and `under` reads the tree", async () => {
    const h = host();
    h.controls.plans.editor = [{ id: "t-post", goal: "Write the post", assignee: "writer" }];
    h.controls.underTask["Write the post"] = [{ id: "s-one", goal: "Step one" }];
    h.controls.underTask["Step one"] = [{ id: "s-two", goal: "Step two" }];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "go");
      await h.settled(20_000);

      const [post, one, two] = await Promise.all(["t-post", "s-one", "s-two"].map(h.byId));
      expect([post, one, two].map((row) => [row?.id, row?.assignee, row?.parent, row?.status])).toEqual([
        ["t-post", "writer", undefined, "done"],
        ["s-one", "writer", "t-post", "done"],
        ["s-two", "writer", "s-one", "done"]
      ]);
      // A parent ends after its children.
      expect(post!.completedAt!).toBeGreaterThanOrEqual(one!.completedAt!);
      expect(one!.completedAt!).toBeGreaterThanOrEqual(two!.completedAt!);
      // Each step claimed once.
      expect([one!.attempts, two!.attempts]).toEqual([1, 1]);
      const listed = await h.act("alice", talk, "listTasks_tasks", { under: "t-post" }, "stepper");
      expect(listed.error, messageOf(listed.error)).toBeUndefined();
      const ids = (listed.output as { tasks: Array<{ id: string }> }).tasks.map((task) => task.id).sort();
      expect(ids).toEqual(["s-one", "s-two"]);
    } finally {
      await h.dispose();
    }
  }, 30_000);
});

describe("a worker with no delegate reaches the steps it filed", () => {
  // Reaching a board's rows is not filing on it: a worker with no delegate files only its own steps,
  // and its app still lists them, releases a held one and cancels one.
  it("its app lists its steps, releases a held one and cancels one; a filing for a delegate is refused", async () => {
    const h = host();
    h.controls.plans.writer = [
      { id: "s-later", goal: "Polish it later", held: true },
      { id: "s-maybe", goal: "Maybe a sidebar", held: true }
    ];
    try {
      const talk = await h.open("alice", "writer");
      await h.say(talk, "plan the piece");
      await h.settled();
      expect((await h.byId("s-later"))?.status).toBe("waiting");

      const listed = await h.act("alice", talk, "listTasks_tasks", {}, "stepper");
      expect(listed.error, messageOf(listed.error)).toBeUndefined();
      expect(((listed.output as { tasks?: Array<{ id: string }> }).tasks ?? []).map((row) => row.id).sort()).toEqual(["s-later", "s-maybe"]);

      const released = await h.act("alice", talk, "updateTask_tasks", { id: "s-later", status: "queued" }, "stepper");
      expect(released.output, JSON.stringify(released.output)).toMatchObject({ ok: true });
      const cancelled = await h.act("alice", talk, "updateTask_tasks", { id: "s-maybe", status: "cancelled" }, "stepper");
      expect(cancelled.output, JSON.stringify(cancelled.output)).toMatchObject({ ok: true });
      await h.settled();
      expect((await h.byId("s-later"))?.status).toBe("done");
      expect((await h.byId("s-maybe"))?.status).toBe("cancelled");

      // Its roster is empty: a filing for a delegate names no one it holds, and stores nothing.
      const filed = await h.act("alice", talk, "createTask_tasks", { goal: "Fact-check it", assignee: "eng.tasker" }, "stepper");
      expect(String((filed.output as { error?: string }).error)).toMatch(/^unknown_assignee/);
      expect((await h.rows("alice")).map((row) => row.id).sort()).toEqual(["s-later", "s-maybe"]);
    } finally {
      await h.dispose();
    }
  }, 30_000);
});

describe("a task's tree is its owner's only", () => {
  // `under` and the cancel's cascade read the `parent` index across sessions: only the caller's own,
  // never a row of another user, org or tenant that happens to name the same parent id.
  it("lists and cancels the rows under a task in the owner's sessions, and leaves another user's, org's and tenant's alone", async () => {
    const h = host();
    h.controls.plans.editor = [{ id: "t-top", goal: "Top goal", assignee: "writer" }];
    h.controls.underTask["Top goal"] = [{ id: "c-alice", goal: "Alice's piece", held: true }];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "go");
      await h.settled();
      const child = (await h.rows("alice")).find((row) => row.id === "c-alice")!;
      expect(child.parent).toBe("t-top");

      // The same parent id on boards of sessions the caller can't name, and one on another session of its own.
      const runtime = await h.state.getRuntime();
      const home = (await runtime.stores.session.get(child.partition))!;
      const seed = async (sessionId: string, owner: { userId: string; orgId: string; tenantId?: string }, id: string) => {
        const { tenantId: _tenant, ...record } = home;
        await runtime.stores.session.set(sessionId, { ...record, id: sessionId, ...owner } as never, "absent" as never);
        const { partition: _partition, ...row } = child;
        await runtime.stores.resourceState.set("session", sessionId, `tasks/${id}`, { ...row, id } as never, "absent" as never);
      };
      await seed("s-bob", { userId: "bob", orgId: ORG }, "c-bob");
      await seed("s-other-org", { userId: "alice", orgId: "globex" }, "c-other-org");
      await seed("s-other-tenant", { userId: "alice", orgId: ORG, tenantId: "t-2" }, "c-other-tenant");
      await seed("s-own", { userId: "alice", orgId: ORG }, "c-own");

      const listed = await h.act("alice", talk, "listTasks_tasks", { under: "t-top" }, "stepper");
      expect(listed.error, messageOf(listed.error)).toBeUndefined();
      expect((listed.output as { tasks: Array<{ id: string }> }).tasks.map((task) => task.id).sort()).toEqual(["c-alice", "c-own"]);

      const cancelled = await h.act("alice", talk, "updateTask_tasks", { id: "t-top", status: "cancelled" }, "stepper");
      expect(cancelled.output, JSON.stringify(cancelled.output)).toMatchObject({ ok: true });
      await h.settled();
      const statusIn = async (sessionId: string, id: string) =>
        ((await runtime.stores.resourceState.get("session", sessionId, `tasks/${id}`))?.state as { status?: string } | undefined)?.status;
      expect(await statusIn(child.partition, "c-alice")).toBe("cancelled");
      expect(await statusIn("s-own", "c-own")).toBe("cancelled");
      expect([await statusIn("s-bob", "c-bob"), await statusIn("s-other-org", "c-other-org"), await statusIn("s-other-tenant", "c-other-tenant")]).toEqual([
        child.status,
        child.status,
        child.status
      ]);
    } finally {
      await h.dispose();
    }
  }, 30_000);
});

describe("an edit of a step's input", () => {
  // A step's worker is the session's own, on this flow: the edit checks the input as its filing did.
  it("is checked against the worker itself, as the step's filing was, on a board with delegates", async () => {
    const h = host();
    h.controls.plans.editor = [{ id: "s-held", goal: "Tighten the intro", held: true }];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "plan the edit");
      await h.settled();
      expect((await h.byId("s-held"))?.status).toBe("waiting");
      const edited = await h.act("alice", talk, "updateTask_tasks", { id: "s-held", input: { words: 120 } }, "stepper");
      expect(edited.output, JSON.stringify(edited.output)).toMatchObject({ ok: true });
      expect((await h.byId("s-held"))?.input).toEqual({ words: 120 });
    } finally {
      await h.dispose();
    }
  }, 30_000);
});

describe("what files a step for itself, and how often", () => {
  it(`a turn its own steps woke files more at most ${MAX_ANSWERS_AGAIN} times in a row, then is refused`, async () => {
    const h = host();
    h.controls.plans.editor = [{ id: "s-first", goal: "First step" }];
    h.controls.answerFiles.add("editor");
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "go");
      await h.settled(20_000);
      const steps = (await h.rows("alice")).filter((row) => row.assignee === "editor");
      expect(steps).toHaveLength(1 + MAX_ANSWERS_AGAIN);
      expect(steps.every((row) => row.status === "done")).toBe(true);
      expect(h.controls.rules).toEqual(["self_step_limit"]);
    } finally {
      await h.dispose();
    }
  }, 30_000);

  it("a public action can't file for the worker itself, by \"self\" or by its id; nor can a turn file one in an ongoing session", async () => {
    const h = host();
    h.controls.plans.editor = [{ id: "s-ongoing", goal: "Ongoing step", session: "ongoing" }];
    try {
      const talk = await h.open("alice", "editor");
      for (const assignee of ["self", "editor"]) {
        const filed = await h.act("alice", talk, "createTask_tasks", { goal: "From outside", assignee }, "stepper");
        // Not on the actions' roster: the worker is no delegate of its own.
        expect(filed.output).toMatchObject({ ok: false, error: expect.stringMatching(/^unknown_assignee/) });
      }
      await h.say(talk, "go");
      await h.settled();
      expect(h.controls.rules).toEqual(["step_session_ongoing"]);
      expect(await h.rows("alice")).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  // A task waits only on what its own turns file, on its own session's board: a child filed
  // under it on the board it sits on would end where it never looks, and leave it running.
  it("a filing can't name a task on its own board as its parent", async () => {
    const h = host();
    try {
      const talk = await h.open("alice", "editor");
      const file = async (input: Record<string, unknown>) => (await h.act("alice", talk, "createTask_tasks", { assignee: "eng.tasker", held: true, ...input }, "stepper")).output as { ok: boolean; taskId?: string; error?: string };
      const parent = await file({ goal: "The parent" });
      expect(parent).toMatchObject({ ok: true });
      const child = await file({ goal: "A piece of it", parent: parent.taskId });
      expect(child).toMatchObject({ ok: false, error: expect.stringMatching(/^parent_files_its_own/) });
      expect((await h.rows("alice")).map((row) => row.id)).toEqual([parent.taskId]);
    } finally {
      await h.dispose();
    }
  });

  it("a step isn't moved to a delegate, and a delegate's task isn't moved to the worker itself", async () => {
    let release!: () => void;
    const h = host(new Map([["wait", new Promise<void>((resolve) => (release = resolve))]]));
    h.controls.plans.editor = [
      { id: "d-wait", goal: "[hold:wait] Hold on", assignee: "eng.tasker" },
      { id: "s-later", goal: "Later step", deps: ["d-wait"] },
      { id: "d-next", goal: "Next", assignee: "eng.tasker", deps: ["d-wait"] }
    ];
    try {
      const talk = await h.open("alice", "editor");
      await h.say(talk, "go");
      const move = async (id: string, assignee: string) => (await h.act("alice", talk, "updateTask_tasks", { id, assignee }, "stepper")).output;
      const moves = [await move("s-later", "writer"), await move("d-next", "self"), await move("d-next", "editor")];
      release();
      await h.settled();
      expect(moves).toEqual([
        expect.objectContaining({ ok: false, error: expect.stringMatching(/^step_and_task_filed_apart/) }),
        // The actions' roster has no "self", nor the worker: it is no delegate of its own.
        expect.objectContaining({ ok: false, error: expect.stringMatching(/^unknown_assignee/) }),
        expect.objectContaining({ ok: false, error: expect.stringMatching(/^unknown_assignee/) })
      ]);
      expect([(await h.byId("s-later"))?.assignee, (await h.byId("d-next"))?.assignee]).toEqual(["editor", "eng.tasker"]);
    } finally {
      release();
      await h.dispose();
    }
  }, 20_000);
});
