/**
 * The one workstream flow: B with declared types. Each session is one workstream of any declared
 * type. The session decides (phase, history, owner answers and its task board live in session
 * state, private to the owner), and at the end of every turn it publishes its entry
 * (`entries.ts`) for the project to read.
 *
 * Actions, each one turn:
 * - `open`: start a workstream of a type, in a project, optionally as the child of another
 *   workstream's task. Files the first phase's work.
 * - `event`: an outside event (`new-review-comment`, `checks-failed`, ...). Applies the type's
 *   back-move, if any, and files the reopened phase's work.
 * - `answer`: the owner answers the question an `owner` gate asked.
 * - `runBoard`: the agent works the board: claims each plain task and performs it through the app's
 *   `perform`. A real app runs a worker here; the lab passes a function.
 * - `linkChild`: the parent learns the entry of the child workstream one of its tasks opened.
 * - `step`: re-check the gates (what a wake does after a child moves).
 * - `finish`: the agent says the workstream is done. Refused unless every done gate passes.
 *
 * Every action ends with the same turn: back-moves, then gates until one holds, then publish.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { getOrCreateTaskCollection } from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import type { Gate, GateContext, Work, WorkstreamType } from "./define-type";
import { entryKey, workstreamEntries, type WorkstreamEntry } from "./entries";

export const WORKSTREAM_FLOW = "workstream";
const BOARD = "work";
const CHILD = "child";

const childLinkSchema = z.object({ taskId: z.string(), entry: z.record(z.string()) });

const workstreamStateSchema = z.object({
  type: z.string().nullable().default(null),
  title: z.string().default(""),
  project: z.string().default(""),
  input: z.unknown(),
  phase: z.string().default(""),
  history: z.array(z.string()).default([]),
  done: z.boolean().default(false),
  ownerQuestion: z.string().nullable().default(null),
  answers: z.record(z.boolean()).default({}),
  children: z.array(childLinkSchema).default([]),
  /** The workstream's own task board, held in session state by the orchestration package. */
  tasks: z.record(z.unknown()).default({})
});
type WsState = z.infer<typeof workstreamStateSchema>;

/** What a turn answers: where the workstream stands, and why it stopped there. */
const viewSchema = z.object({
  type: z.string(),
  phase: z.string(),
  done: z.boolean(),
  history: z.array(z.string()),
  ownerQuestion: z.string().nullable(),
  stoppedBecause: z.string(),
  refused: z.string().optional(),
  did: z.array(z.string()).optional()
});
type View = z.infer<typeof viewSchema>;

export interface WorkstreamFlowOptions<TServices> {
  types: readonly WorkstreamType<any, NoInfer<TServices>>[];
  services: TServices;
  /** Performs one plain task: the stand-in for the agent that works the board. Returns what it did. */
  perform: (action: { kind: string; [key: string]: unknown }, services: NoInfer<TServices>, input: unknown) => Promise<string> | string;
}

/** Build the workstream flow for a set of declared types. */
export function workstreamFlow<TServices>(options: WorkstreamFlowOptions<TServices>) {
  const types = new Map(options.types.map((t) => [t.type, t]));
  const entriesOf = (ctx: BlockContext) => (ctx.resources as unknown as { entries: ResourceCollectionRef<WorkstreamEntry> }).entries;
  const board = (ctx: BlockContext) =>
    getOrCreateTaskCollection({ ctx, backing: "state", state: ctx.session as never, collectionId: BOARD });
  const state = (ctx: BlockContext) => ctx.session.state as unknown as WsState;

  async function gateContext(ctx: BlockContext, s: WsState, reason: string): Promise<GateContext<unknown, TServices>> {
    const children = [];
    for (const link of s.children) {
      const ref = await entriesOf(ctx).getOptional(link.entry);
      if (ref) children.push({ type: ref.state.type, title: ref.state.title, phase: ref.state.phase, done: ref.state.done });
    }
    return { input: s.input, services: options.services, children, reason };
  }

  async function runGate(gate: Gate<unknown, TServices>, gctx: GateContext<unknown, TServices>, s: WsState) {
    if ("owner" in gate) {
      const answer = s.answers[gate.owner];
      return answer === undefined ? { ownerQuestion: gate.owner } : { pass: answer, why: `owner ${answer ? "confirmed" : "declined"}: ${gate.owner}` };
    }
    return "check" in gate ? gate.check(gctx) : gate.judge(gctx);
  }

  /** Every done gate; a failing check answers before anyone is asked. */
  async function doneCheck(decl: WorkstreamType<unknown, TServices>, gctx: GateContext<unknown, TServices>, s: WsState) {
    const results = [];
    for (const g of decl.done) results.push(await runGate(g, gctx, s));
    const fail = results.find((r) => "pass" in r && !r.pass);
    if (fail) return fail;
    return results.find((r) => "ownerQuestion" in r) ?? { pass: true, why: results.map((r) => ("why" in r ? r.why : "")).join("; ") };
  }

  async function fileWork(ctx: BlockContext, work: Work[]) {
    if (work.length === 0) return;
    const tasks = await board(ctx);
    for (const w of work) {
      if ("child" in w) await tasks.createTask({ goal: w.goal, assignee: CHILD, input: w.child });
      else await tasks.createTask({ goal: w.goal, assignee: "agent", input: w.action });
    }
  }

  async function workFor(ctx: BlockContext, decl: WorkstreamType<unknown, TServices>, phase: string, s: WsState, reason: string) {
    const p = decl.phases.find((x) => x.name === phase);
    if (!p?.todo) return;
    await fileWork(ctx, await p.todo(await gateContext(ctx, s, reason)));
  }

  async function publish(ctx: BlockContext, s: WsState) {
    const userId = ctx.session.identity.userId!;
    const entry: WorkstreamEntry = {
      title: s.title,
      type: s.type!,
      phase: s.phase,
      done: s.done,
      history: s.history,
      ownerQuestion: s.ownerQuestion,
      sessionId: ctx.session.identity.id
    };
    await entriesOf(ctx).upsert(entryKey(s.project, userId, ctx.session.identity.id), entry, entry);
  }

  /** One turn: back-moves for `events`, then gates until one holds, then publish. */
  async function turn(ctx: BlockContext, events: readonly string[]): Promise<View> {
    const s: WsState = { ...state(ctx) };
    const decl = types.get(s.type ?? "");
    if (!decl) throw new Error(`no workstream here: open one first`);
    for (const ev of events) {
      if (s.done) break;
      const rule = decl.back.find((b) => b.on === ev);
      const at = decl.phases.findIndex((p) => p.name === s.phase);
      const to = rule ? decl.phases.findIndex((p) => p.name === rule.to) : -1;
      if (to < 0 || to > at) continue;
      s.phase = rule!.to;
      s.history = [...s.history, `<-${rule!.to}`];
      await workFor(ctx, decl, s.phase, s, ev);
    }
    let stoppedBecause = "done";
    for (let i = 0; i < 50 && !s.done; i++) {
      const idx = decl.phases.findIndex((p) => p.name === s.phase);
      const gctx = await gateContext(ctx, s, "entered");
      const r = await runGate(decl.phases[idx]!.gate, gctx, s);
      if ("ownerQuestion" in r) {
        s.ownerQuestion = r.ownerQuestion;
        stoppedBecause = `asks the owner: ${r.ownerQuestion}`;
        break;
      }
      if (!r.pass) {
        s.ownerQuestion = null;
        stoppedBecause = `${s.phase}: ${r.why}`;
        break;
      }
      s.ownerQuestion = null;
      const next = decl.phases[idx + 1];
      if (!next) {
        const d = await doneCheck(decl, gctx, s);
        if ("ownerQuestion" in d) {
          s.ownerQuestion = d.ownerQuestion;
          stoppedBecause = `asks the owner: ${d.ownerQuestion}`;
          break;
        }
        if (!d.pass) {
          stoppedBecause = `done check: ${d.why}`;
          break;
        }
        s.done = true;
        s.history = [...s.history, "DONE"];
        break;
      }
      s.phase = next.name;
      s.history = [...s.history, next.name];
      await workFor(ctx, decl, next.name, s, "entered");
    }
    const { tasks: _tasks, ...mine } = s;
    await ctx.session.patchState(mine as never);
    await publish(ctx, s);
    return { type: s.type!, phase: s.phase, done: s.done, history: s.history, ownerQuestion: s.ownerQuestion, stoppedBecause };
  }

  const resources = { entries: workstreamEntries };
  const step = (name: string, inputSchema: z.ZodTypeAny, before: (input: any, ctx: BlockContext) => Promise<{ events?: string[]; refused?: string; did?: string[] } | void>) =>
    handler({
      name: `workstream-${name}`,
      inputSchema,
      outputSchema: viewSchema,
      resources,
      execute: async (input, ctx) => {
        const pre = (await before(input, ctx as never)) ?? {};
        const view = await turn(ctx as never, pre.events ?? []);
        return { ...view, ...(pre.refused ? { refused: pre.refused } : {}), ...(pre.did ? { did: pre.did } : {}) };
      }
    });

  const openInput = z.object({
    type: z.string(),
    title: z.string().min(1),
    project: z.string().min(1),
    input: z.unknown()
  });

  const actions = {
    open: {
      inputSchema: openInput,
      block: step("open", openInput, async (input: z.infer<typeof openInput>, ctx) => {
        const decl = types.get(input.type);
        if (!decl) throw new Error(`unknown workstream type "${input.type}"`);
        if (state(ctx).type !== null) throw new Error("this session already runs a workstream");
        const first = decl.phases[0]!.name;
        const s = { ...state(ctx), type: input.type, title: input.title, project: input.project, input: input.input, phase: first, history: [first] };
        await ctx.session.patchState({ type: s.type, title: s.title, project: s.project, input: s.input, phase: s.phase, history: s.history } as never);
        await workFor(ctx, decl, first, s, "entered");
      })
    },
    event: {
      inputSchema: z.object({ kind: z.string() }),
      block: step("event", z.object({ kind: z.string() }), async (input: { kind: string }) => ({ events: [input.kind] }))
    },
    answer: {
      inputSchema: z.object({ question: z.string(), yes: z.boolean() }),
      block: step("answer", z.object({ question: z.string(), yes: z.boolean() }), async (input: { question: string; yes: boolean }, ctx) => {
        await ctx.session.patchState({ answers: { ...state(ctx).answers, [input.question]: input.yes } } as never);
      })
    },
    runBoard: {
      inputSchema: z.object({}),
      block: step("runBoard", z.object({}), async (_input, ctx) => {
        const tasks = await board(ctx);
        const did: string[] = [];
        for (;;) {
          const t = await tasks.claim("agent", { eligibility: (task) => task.assignee === "agent" });
          if (!t) break;
          const what = await options.perform(t.input as never, options.services, state(ctx).input);
          await tasks.complete(t.id, { did: what } as never);
          did.push(`${t.goal}: ${what}`);
        }
        return { did };
      })
    },
    linkChild: {
      inputSchema: childLinkSchema,
      block: step("link-child", childLinkSchema, async (input: z.infer<typeof childLinkSchema>, ctx) => {
        await ctx.session.patchState({ children: [...state(ctx).children, input] } as never);
      })
    },
    step: {
      inputSchema: z.object({}),
      block: step("step", z.object({}), async () => {})
    },
    finish: {
      inputSchema: z.object({}),
      block: step("finish", z.object({}), async (_input, ctx) => {
        const s = state(ctx);
        const decl = types.get(s.type ?? "")!;
        const d = await doneCheck(decl, await gateContext(ctx, s, "finish"), s);
        if ("ownerQuestion" in d) return { refused: `refused: waits on the owner (${d.ownerQuestion})` };
        return d.pass ? {} : { refused: `refused: ${d.why}` };
      })
    }
  };

  return defineFlow({
    kind: WORKSTREAM_FLOW,
    session: { stateSchema: workstreamStateSchema },
    resources,
    actions
  } as never);
}

/** The tasks on a workstream's board that open a child workstream, not yet linked. For the host that opens them. */
export function childTasks(sessionState: WsState): { taskId: string; type: string; title: string; input: unknown }[] {
  const linked = new Set(sessionState.children.map((c) => c.taskId));
  return Object.values(sessionState.tasks as Record<string, { id: string; assignee?: string; input?: { type: string; title: string; input: unknown } }>)
    .filter((t) => t.assignee === CHILD && !linked.has(t.id))
    .map((t) => ({ taskId: t.id, type: t.input!.type, title: t.input!.title, input: t.input!.input }));
}
