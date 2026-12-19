/**
 * The one workstream flow. Each session runs one workstream; the session holds where it is, and
 * after every turn publishes the same entry as the declared-type version (`../entries.ts`).
 *
 * A turn is a sequencer, not a handler calling blocks: a `begin` step applies what started the turn,
 * then a loop runs rounds until the workstream waits, asks or is done. One round is
 * prepare → act router (once per round) → judge router → apply. The routers pick the current
 * phase's `act` / `judge` block from the config, so a phase's work is any block at all.
 *
 * Actions: `open`, `event` ({ kind }), `answer` ({ verdict }), `step`, `finish` (refused unless the
 * turn ends the workstream).
 */
import { defineFlow, handler, router, sequencer } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import { entryKey, workstreamEntries, type WorkstreamEntry } from "../entries";
import { actOutputSchema, judgementSchema, phaseInputSchema, type Go, type Judgement, type PhaseInput, type Workstream } from "./define";

export const WORKSTREAM_KIT_FLOW = "workstream-kit";

const stateSchema = z.object({
  workstream: z.string().nullable().default(null),
  title: z.string().default(""),
  project: z.string().default(""),
  input: z.record(z.unknown()).default({}),
  phase: z.string().default(""),
  /** Whether the current phase's act has run this round. */
  acted: z.boolean().default(false),
  rounds: z.record(z.number()).default({}),
  history: z.array(z.string()).default([]),
  done: z.boolean().default(false),
  question: z.string().nullable().default(null),
  /** This turn only: a verdict to use instead of judging, why the phase runs, what was done. */
  given: z.string().nullable().default(null),
  reason: z.string().default(""),
  did: z.array(z.string()).default([]),
  stoppedBecause: z.string().default("")
});
type WsState = z.infer<typeof stateSchema>;

const roundSchema = z.object({ stopped: z.boolean() });
const viewSchema = z.object({
  workstream: z.string(),
  phase: z.string(),
  done: z.boolean(),
  history: z.array(z.string()),
  question: z.string().nullable(),
  stoppedBecause: z.string(),
  did: z.array(z.string()),
  refused: z.string().optional()
});
export type WorkstreamView = z.infer<typeof viewSchema>;

const read = (ctx: BlockContext) => ctx.session.state as unknown as WsState;
const write = (ctx: BlockContext, patch: Partial<WsState>) => ctx.session.patchState(patch as never);

/** Move to a phase for a new round of it. */
const enter = (s: WsState, phase: string, mark: string): Partial<WsState> => ({ phase, acted: false, history: [...s.history, mark] });

/**
 * Where `go` takes the workstream from `s`. A loop past its cap asks the person instead, unless the
 * move is the person's own answer.
 */
function apply(ws: Workstream, s: WsState, go: Go, reason: string, byPerson = false): Partial<WsState> & { stopped: boolean } {
  const at = ws.order.indexOf(s.phase);
  if (go === "done" || (go === "next" && at === ws.order.length - 1))
    return { done: true, history: [...s.history, "DONE"], stoppedBecause: "done", stopped: true };
  if (go === "next") return { ...enter(s, ws.order[at + 1]!, ws.order[at + 1]!), reason: "entered", stopped: false };
  const used = s.rounds[go.to] ?? 0;
  if (!byPerson && used > 0 && used >= (go.maxRounds ?? Infinity) + 1) {
    const question = `${go.to} has run ${used} times (cap ${go.maxRounds} loops): ${reason}`;
    return { question, stoppedBecause: `asks the person: ${question}`, stopped: true };
  }
  return { ...enter(s, go.to, used > 0 ? `<-${go.to}` : go.to), reason, stopped: false };
}

export function workstreamKitFlow(options: { workstreams: readonly Workstream[] }) {
  const byName = new Map(options.workstreams.map((w) => [w.name, w]));
  const current = (ctx: BlockContext) => {
    const ws = byName.get(read(ctx).workstream ?? "");
    if (!ws) throw new Error("no workstream here: open one first");
    return ws;
  };
  const resources = { entries: workstreamEntries };

  // Built-in routes: a phase with no act, a phase with no judge, and a verdict given from outside.
  const noAct = handler({ name: "ws-no-act", inputSchema: phaseInputSchema, outputSchema: actOutputSchema, execute: () => "" });
  const noJudge = handler({ name: "ws-no-judge", inputSchema: phaseInputSchema, outputSchema: judgementSchema, execute: () => ({ verdict: "next", reason: "acted" }) });
  const given = handler({
    name: "ws-given",
    inputSchema: phaseInputSchema,
    outputSchema: judgementSchema,
    execute: (_input, ctx) => ({ verdict: read(ctx).given!, reason: `the person said ${read(ctx).given}` })
  });

  const phases = options.workstreams.flatMap((w) => Object.values(w.phases));
  const acts = [...new Set(phases.flatMap((p) => (p.act ? [p.act] : [])))];
  const judges = [...new Set(phases.flatMap((p) => (p.judge ? [p.judge] : [])))];

  const actRouter = router({
    name: "ws-act",
    inputSchema: phaseInputSchema,
    outputSchema: actOutputSchema,
    routes: [noAct, ...acts] as never,
    execute: (input: PhaseInput) => (byName.get(input.workstream)!.phases[input.phase]!.act ?? noAct) as never
  });
  const judgeRouter = router({
    name: "ws-judge",
    inputSchema: phaseInputSchema,
    outputSchema: judgementSchema,
    routes: [given, noJudge, ...judges] as never,
    execute: (input: PhaseInput, ctx) =>
      (read(ctx as never).given !== null ? given : (byName.get(input.workstream)!.phases[input.phase]!.judge ?? noJudge)) as never
  });

  const prepare = handler({
    name: "ws-prepare",
    inputSchema: roundSchema,
    outputSchema: phaseInputSchema,
    execute: (_input, ctx) => {
      const s = read(ctx);
      const round = (s.rounds[s.phase] ?? 0) + (s.acted ? 0 : 1);
      return { workstream: s.workstream!, phase: s.phase, input: s.input, round, reason: s.reason };
    }
  });
  const recordAct = handler({
    name: "ws-record-act",
    inputSchema: actOutputSchema,
    outputSchema: actOutputSchema,
    execute: async (did, ctx) => {
      const s = read(ctx);
      const round = (s.rounds[s.phase] ?? 0) + 1;
      await write(ctx, {
        acted: true,
        rounds: { ...s.rounds, [s.phase]: round },
        did: did ? [...s.did, `${s.phase}#${round}: ${did}`] : s.did
      });
      return did;
    }
  });
  const follow = handler({
    name: "ws-follow-verdict",
    inputSchema: judgementSchema,
    outputSchema: roundSchema,
    execute: async (j: Judgement, ctx) => {
      const s = read(ctx);
      const ws = current(ctx);
      const byPerson = s.given !== null;
      await write(ctx, { given: null, question: null });
      if (j.verdict === "wait") {
        await write(ctx, { stoppedBecause: `${s.phase}: ${j.reason}` });
        return { stopped: true };
      }
      if (j.verdict === "ask") {
        await write(ctx, { question: j.reason, stoppedBecause: `asks the person: ${j.reason}` });
        return { stopped: true };
      }
      const go = j.verdict === "next" ? "next" : ws.phases[s.phase]!.verdicts?.[j.verdict];
      if (!go) throw new Error(`workstream "${ws.name}", phase "${s.phase}": no move for verdict "${j.verdict}"`);
      const { stopped, ...patch } = apply(ws, read(ctx), go, j.reason, byPerson);
      await write(ctx, patch);
      return { stopped };
    }
  });

  const oneRound = sequencer({ name: "ws-round", inputSchema: roundSchema })
    .step(prepare)
    .tapIf((_v: unknown, ctx: BlockContext) => !read(ctx).acted, sequencer({ name: "ws-act-once", inputSchema: phaseInputSchema }).step(actRouter).step(recordAct))
    .step(judgeRouter)
    .step(follow);
  const rounds = sequencer({ name: "ws-rounds", inputSchema: roundSchema }).doWhile((v: { stopped: boolean }) => !v.stopped, oneRound);

  const publish = handler({
    name: "ws-publish",
    inputSchema: roundSchema,
    outputSchema: viewSchema,
    resources,
    execute: async (_input, ctx) => {
      const s = read(ctx);
      const entry: WorkstreamEntry = {
        title: s.title,
        type: s.workstream!,
        phase: s.phase,
        done: s.done,
        history: s.history,
        ownerQuestion: s.question,
        sessionId: ctx.session.identity.id
      };
      const entries = (ctx.resources as unknown as { entries: ResourceCollectionRef<WorkstreamEntry> }).entries;
      await entries.upsert(entryKey(s.project, ctx.session.identity.userId!, ctx.session.identity.id), entry, entry);
      return { workstream: s.workstream!, phase: s.phase, done: s.done, history: s.history, question: s.question, stoppedBecause: s.stoppedBecause, did: s.did };
    }
  });

  /** An action: its `begin` handler starts the turn, then rounds run until it stops, then publish. */
  const action = <S extends z.ZodTypeAny>(name: string, inputSchema: S, begin: (input: z.infer<S>, ctx: BlockContext) => Promise<boolean>) => ({
    inputSchema,
    block: sequencer({ name: `ws-${name}`, inputSchema })
      .step(
        handler({
          name: `ws-begin-${name}`,
          inputSchema,
          outputSchema: roundSchema,
          execute: async (input, ctx) => {
            await write(ctx as never, { did: [], stoppedBecause: "" });
            return { stopped: await begin(input, ctx as never) };
          }
        })
      )
      .stepIf((v: { stopped: boolean }) => !v.stopped, rounds)
      .step(publish)
  });

  const openInput = z.object({ workstream: z.string(), title: z.string().min(1), project: z.string().min(1), input: z.record(z.unknown()) });
  const actions = {
    open: action("open", openInput, async (input, ctx) => {
      const ws = byName.get(input.workstream);
      if (!ws) throw new Error(`unknown workstream "${input.workstream}"`);
      if (read(ctx).workstream !== null) throw new Error("this session already runs a workstream");
      const first = ws.order[0]!;
      await write(ctx, { workstream: ws.name, title: input.title, project: input.project, input: input.input, phase: first, history: [first], reason: "entered" });
      return false;
    }),
    event: action("event", z.object({ kind: z.string() }), async (input, ctx) => {
      const go = current(ctx).on?.[input.kind];
      if (!go) {
        await write(ctx, { reason: input.kind });
        return false;
      }
      const { stopped, ...patch } = apply(current(ctx), read(ctx), go, input.kind);
      await write(ctx, patch);
      return stopped;
    }),
    answer: action("answer", z.object({ verdict: z.string() }), async (input, ctx) => {
      if (read(ctx).question === null) throw new Error("nothing is waiting on the person");
      await write(ctx, { given: input.verdict });
      return false;
    }),
    step: action("step", z.object({}), async () => false),
    finish: {
      inputSchema: z.object({}),
      block: sequencer({ name: "ws-finish", inputSchema: z.object({}) })
        .step(action("finish-turn", z.object({}), async () => false).block)
        .map((view: WorkstreamView) => (view.done ? view : { ...view, refused: `refused: ${view.stoppedBecause}` }))
    }
  };

  return defineFlow({ kind: WORKSTREAM_KIT_FLOW, session: { stateSchema }, resources, actions } as never);
}
