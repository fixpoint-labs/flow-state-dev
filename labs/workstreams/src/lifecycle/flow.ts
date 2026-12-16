/**
 * The one lifecycle flow. Each session runs one lifecycle; the session holds where it is (phase,
 * rounds, history, the open question) and publishes the same entry as the declared-type version
 * (`../entries.ts`) after every turn, so the project reads progress the same way.
 *
 * Actions, each one turn:
 * - `open`: start a lifecycle with its input; runs until a judge waits, asks or the lifecycle ends.
 * - `event`: an outside event, mapped by the lifecycle's `on`.
 * - `answer`: the person answers the open question with a verdict; it is the current phase's
 *   verdict for this turn.
 * - `step`: judge again (what a wake does after the outside world or a child moves).
 * - `linkChild`: the host tells a parent the entry of a child it opened.
 * - `finish`: an agent says it's done. Judged like any step; refused unless that ends the lifecycle.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import { entryKey, workstreamEntries, type WorkstreamEntry } from "../entries";
import type { Lifecycle, PhaseContext, Spawn, Step } from "./define";

export const LIFECYCLE_FLOW = "lifecycle";

const spawnSchema = z.object({ id: z.string(), lifecycle: z.string(), title: z.string(), input: z.unknown() });
const linkSchema = z.object({ spawnId: z.string(), entry: z.record(z.string()) });

const stateSchema = z.object({
  lifecycle: z.string().nullable().default(null),
  title: z.string().default(""),
  project: z.string().default(""),
  input: z.unknown(),
  phase: z.string().default(""),
  /** Whether the current phase's work has run in this round. */
  worked: z.boolean().default(false),
  rounds: z.record(z.number()).default({}),
  history: z.array(z.string()).default([]),
  done: z.boolean().default(false),
  question: z.string().nullable().default(null),
  spawns: z.array(spawnSchema).default([]),
  children: z.array(linkSchema).default([])
});
type LcState = z.infer<typeof stateSchema>;

const viewSchema = z.object({
  lifecycle: z.string(),
  phase: z.string(),
  done: z.boolean(),
  history: z.array(z.string()),
  question: z.string().nullable(),
  stoppedBecause: z.string(),
  did: z.array(z.string()),
  refused: z.string().optional()
});
type View = z.infer<typeof viewSchema>;

export function lifecycleFlow<TServices>(options: { lifecycles: readonly Lifecycle<any, NoInfer<TServices>>[]; services: TServices }) {
  const byName = new Map(options.lifecycles.map((l) => [l.name, l]));
  const entriesOf = (ctx: BlockContext) => (ctx.resources as unknown as { entries: ResourceCollectionRef<WorkstreamEntry> }).entries;

  async function phaseContext(ctx: BlockContext, s: LcState, reason: string): Promise<PhaseContext<unknown, TServices>> {
    const children = [];
    for (const link of s.children) {
      const ref = await entriesOf(ctx).getOptional(link.entry);
      if (ref) children.push({ lifecycle: ref.state.type, title: ref.state.title, phase: ref.state.phase, done: ref.state.done });
    }
    return { input: s.input, services: options.services, round: (s.rounds[s.phase] ?? 0) + 1, reason, children };
  }

  /** Move to `phase` for a new round of it. */
  function enter(s: LcState, phaseName: string, mark: string) {
    s.phase = phaseName;
    s.worked = false;
    s.history = [...s.history, mark];
  }

  /**
   * One turn: apply `first` (an event's step, or the person's verdict), then loop: run the phase's
   * work once per round, judge it, follow the verdict, until a judge waits or asks or it's done.
   */
  async function turn(ctx: BlockContext, first: { step?: Step; verdict?: string; reason: string }): Promise<View> {
    const s: LcState = structuredClone(state(ctx));
    const lc = byName.get(s.lifecycle ?? "");
    if (!lc) throw new Error("no lifecycle here: open one first");
    const did: string[] = [];
    let stoppedBecause = "done";
    let pending: { step?: Step; verdict?: string; reason: string } | undefined = first.step || first.verdict ? first : undefined;
    // The reason a phase was entered, for its work: the verdict or event that sent it back.
    let carry = first.reason;

    for (let i = 0; i < 50 && !s.done; i++) {
      const idx = lc.phases.findIndex((p) => p.name === s.phase);
      const p = lc.phases[idx]!;
      let step: Step | undefined = pending?.step;
      let reason = pending?.reason ?? carry;
      carry = "entered";
      let verdict = pending?.verdict;
      pending = undefined;

      if (!step) {
        if (!s.worked) {
          const pctx = await phaseContext(ctx, s, reason);
          if (p.work) did.push(`${p.name}#${pctx.round}: ${await p.work(pctx)}`);
          for (const sp of p.spawn?.(pctx) ?? []) s.spawns.push({ id: `${p.name}-${s.spawns.length + 1}`, ...(sp as Spawn) });
          s.rounds = { ...s.rounds, [p.name]: pctx.round };
          s.worked = true;
        }
        if (verdict === undefined) {
          if (!p.judge) verdict = "next";
          else {
            const j = await p.judge(await phaseContext(ctx, s, reason));
            verdict = j.verdict;
            reason = j.reason;
          }
        }
        if (verdict === "wait") {
          s.question = null;
          stoppedBecause = `${p.name}: ${reason}`;
          break;
        }
        if (verdict === "ask") step = { to: "ask", question: reason };
        else step = verdict === "next" ? { to: "next" } : p.verdicts?.[verdict];
        if (!step) throw new Error(`lifecycle "${lc.name}", phase "${p.name}": no step for verdict "${verdict}"`);
      }

      s.question = null;
      if (step.to === "ask") {
        s.question = step.question;
        stoppedBecause = `asks the person: ${step.question}`;
        break;
      }
      if (step.to === "done" || (step.to === "next" && idx === lc.phases.length - 1)) {
        s.done = true;
        s.history = [...s.history, "DONE"];
        break;
      }
      if (step.to === "next") {
        enter(s, lc.phases[idx + 1]!.name, lc.phases[idx + 1]!.name);
        carry = "entered";
        continue;
      }
      // back: only ever to this phase or an earlier one. Within the cap, go round again; past it,
      // the person decides.
      if (lc.phases.findIndex((x) => x.name === step.phase) > idx) {
        stoppedBecause = `${p.name}: ${reason} (not past ${step.phase} yet)`;
        break;
      }
      const used = s.rounds[step.phase] ?? 0;
      if (used >= step.maxRounds + 1) {
        s.question = `${step.phase} has run ${used} times (cap ${step.maxRounds} loops): ${reason}`;
        stoppedBecause = `asks the person: ${s.question}`;
        break;
      }
      enter(s, step.phase, `<-${step.phase}`);
      carry = reason;
    }

    await ctx.session.patchState(s as never);
    const userId = ctx.session.identity.userId!;
    const entry: WorkstreamEntry = {
      title: s.title,
      type: s.lifecycle!,
      phase: s.phase,
      done: s.done,
      history: s.history,
      ownerQuestion: s.question,
      sessionId: ctx.session.identity.id
    };
    await entriesOf(ctx).upsert(entryKey(s.project, userId, ctx.session.identity.id), entry, entry);
    return { lifecycle: s.lifecycle!, phase: s.phase, done: s.done, history: s.history, question: s.question, stoppedBecause, did };
  }

  const state = (ctx: BlockContext) => ctx.session.state as unknown as LcState;
  const resources = { entries: workstreamEntries };
  const act = (name: string, inputSchema: z.ZodTypeAny, run: (input: any, ctx: BlockContext) => Promise<View>) => ({
    inputSchema,
    block: handler({ name: `lifecycle-${name}`, inputSchema, outputSchema: viewSchema, resources, execute: (input, ctx) => run(input, ctx as never) })
  });

  const openInput = z.object({ lifecycle: z.string(), title: z.string().min(1), project: z.string().min(1), input: z.unknown() });
  const actions = {
    open: act("open", openInput, async (input: z.infer<typeof openInput>, ctx) => {
      const lc = byName.get(input.lifecycle);
      if (!lc) throw new Error(`unknown lifecycle "${input.lifecycle}"`);
      if (state(ctx).lifecycle !== null) throw new Error("this session already runs a lifecycle");
      const first = lc.phases[0]!.name;
      await ctx.session.patchState({ lifecycle: lc.name, title: input.title, project: input.project, input: input.input, phase: first, history: [first] } as never);
      return turn(ctx, { reason: "entered" });
    }),
    event: act("event", z.object({ kind: z.string() }), async (input: { kind: string }, ctx) => {
      const step = byName.get(state(ctx).lifecycle ?? "")?.on[input.kind];
      return turn(ctx, step ? { step, reason: input.kind } : { reason: input.kind });
    }),
    answer: act("answer", z.object({ verdict: z.string() }), async (input: { verdict: string }, ctx) => {
      if (state(ctx).question === null) throw new Error("nothing is waiting on the person");
      return turn(ctx, { verdict: input.verdict, reason: `the person said ${input.verdict}` });
    }),
    step: act("step", z.object({}), async (_input, ctx) => turn(ctx, { reason: "step" })),
    linkChild: act("link-child", linkSchema, async (input: z.infer<typeof linkSchema>, ctx) => {
      await ctx.session.patchState({ children: [...state(ctx).children, input] } as never);
      return turn(ctx, { reason: "child opened" });
    }),
    finish: act("finish", z.object({}), async (_input, ctx) => {
      const view = await turn(ctx, { reason: "an agent says done" });
      return view.done ? view : { ...view, refused: `refused: ${view.stoppedBecause}` };
    })
  };

  return defineFlow({ kind: LIFECYCLE_FLOW, session: { stateSchema }, resources, actions } as never);
}

/** Children a lifecycle asked for that the host hasn't opened yet. */
export function unopenedSpawns(sessionState: LcState): z.infer<typeof spawnSchema>[] {
  const linked = new Set(sessionState.children.map((c) => c.spawnId));
  return sessionState.spawns.filter((sp) => !linked.has(sp.id));
}
