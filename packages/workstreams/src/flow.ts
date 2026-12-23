/**
 * The one workstream flow. Each session runs one workstream: its state is where the workstream
 * stands, and the progress entry (`./progress`) is the copy others read.
 *
 * A turn is a sequencer, never a handler calling blocks: the action's first step says what
 * started the turn, then rounds run until the workstream waits, asks or is done, then the entry
 * is published. One round is prepare → the act router (once per round of a milestone) → the judge
 * router → record the verdict → apply it. The routers pick the current milestone's `act` and
 * `judge` from the config, by the round's input alone, so a milestone's work is any block.
 *
 * Done is a verdict, never a write: only a judge's `done`, `next` from the last milestone, or the
 * person's answer ends a workstream done. `end` ends it not done, with a reason, and an ended or
 * done workstream takes no event, step or end. `finish` runs a turn and is refused unless that
 * turn ends it.
 *
 * Asking the person, for a judge's `ask` or a move past its `maxRounds`, is the stop `askUser`
 * makes with no task: `ctx.suspendForUser({ kind: "input" })`, published first so the entry
 * shows the question while it waits. Its answer is the verdict, and may pass the cap. An event
 * that arrives while it waits is kept, and judged after the answer.
 *
 * Every move but the person's answer passes the round count in `apply`, the one place a cap is
 * read.
 */
import { defineFlow, handler, router, sequencer, SuspensionTimeoutError } from "@flow-state-dev/core";
import { deepEqual } from "@flow-state-dev/core/helpers";
import { requestHostOf } from "@flow-state-dev/core/internal";
import type { BlockContext, BlockDefinition, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import {
  actOutputSchema,
  judgementSchema,
  milestoneInputSchema,
  type DefinedWorkstream,
  type Judgement,
  type MilestoneInput,
  type VerdictMove,
  type WorkstreamQuestion,
} from "./define";
import {
  PROGRESS_HISTORY_KEPT,
  progressKey,
  workstreamProgress,
  workstreamStatusSchema,
  type WorkstreamProgress,
} from "./progress";

/** The workstream flow's kind. */
export const WORKSTREAM_FLOW = "workstream";

/** The action a keyed dispatch opens a workstream with (`openWorkstream`). */
export const OPEN_ACTION = "open";

/** What started an `event` turn: a kind and its data, as the current milestone's judge reads it. */
export const workstreamEventSchema = z.object({
  kind: z.string().min(1),
  data: z.record(z.unknown()).optional(),
});
export type WorkstreamEvent = z.infer<typeof workstreamEventSchema>;

/** What `open` takes: the workstream to run, its title, and the input its blocks read. */
const openInputSchema = z.object({
  workstream: z.string().min(1),
  title: z.string().min(1),
  input: z.record(z.unknown()),
});
export type OpenInput = z.infer<typeof openInputSchema>;

const stateSchema = z.object({
  workstream: z.string().nullable().default(null),
  key: z.string().default(""),
  title: z.string().default(""),
  input: z.record(z.unknown()).default({}),
  /** The mark the opening turn writes, and takes back if it fails: a repeat open reads it and runs nothing. */
  opened: z.boolean().default(false),
  status: workstreamStatusSchema.default("open"),
  milestone: z.string().default(""),
  /** Whether the current milestone's act has run this round. */
  acted: z.boolean().default(false),
  /** The line that act returned, which this round's judge reads. */
  did: z.string().nullable().default(null),
  /** How many rounds each milestone has run: what a move's `maxRounds` is checked against. */
  rounds: z.record(z.number()).default({}),
  history: z.array(z.string()).default([]),
  question: z.string().nullable().default(null),
  /** The event the next judge reads, or null. */
  event: workstreamEventSchema.nullable().default(null),
  /** Events that arrived while it waited on the person, judged after the answer. */
  pending: z.array(workstreamEventSchema).default([]),
  /** Why the current milestone runs: `"entered"`, the verdict that sent it there, or an event. */
  reason: z.string().default(""),
  endedBecause: z.string().nullable().default(null),
  /** This turn only: why it stopped, and why the action was refused. */
  stoppedBecause: z.string().default(""),
  refused: z.string().nullable().default(null),
});
type State = z.infer<typeof stateSchema>;

/** The session-state fields a keyed dispatch's open gives a new workstream session. */
export type WorkstreamBirthState = Pick<State, "workstream" | "key" | "title" | "input" | "status">;

const SERVER_OWNED = Object.keys(stateSchema.shape);

const roundSchema = z.object({ stopped: z.boolean() });
const preparedSchema = milestoneInputSchema.extend({ act: z.boolean() });

/** What every action returns: where the workstream stands after the turn. */
export const workstreamViewSchema = z.object({
  workstream: z.string(),
  milestone: z.string(),
  status: workstreamStatusSchema,
  question: z.string().nullable(),
  endedBecause: z.string().nullable(),
  stoppedBecause: z.string(),
  /** Set when the action did nothing it was asked to: why. */
  refused: z.string().optional(),
});
export type WorkstreamView = z.infer<typeof workstreamViewSchema>;

/** What the person answers a question with: one of the milestone's answers, and a note beside it. */
const answerSchema = z.object({ verdict: z.string(), note: z.string().max(2000).optional() });

const read = (ctx: BlockContext) => ctx.session.state as unknown as State;
const write = (ctx: BlockContext, patch: Partial<State>) => ctx.session.patchState(patch as never);
const progressOf = (ctx: BlockContext) =>
  (ctx.resources as unknown as { progress: ResourceCollectionRef<WorkstreamProgress> }).progress;

/** How long a cancel keeps trying while the stopped request is busy. */
const CANCEL_RETRY_MS = [50, 100, 250, 500, 1_000];

/**
 * Cancel this session's stop for the person, so it leaves the Inbox: it resumes cancelled, and its
 * turn moves nothing once the workstream ended. Best effort: a host that can't cancel a stop leaves
 * it, and its answer then moves nothing either.
 */
async function cancelQuestion(ctx: BlockContext): Promise<void> {
  const host = requestHostOf(ctx);
  const page = await host?.sessions?.userSuspensions({ flowKinds: [WORKSTREAM_FLOW] });
  for (const stop of page?.suspensions ?? []) {
    if (stop.sessionId !== ctx.session.identity.id || host?.resumeWait === undefined) continue;
    for (const wait of [0, ...CANCEL_RETRY_MS]) {
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const result = await host.resumeWait({ suspension: { requestId: stop.requestId, suspensionId: stop.suspensionId }, outcome: { cancelled: true } });
      if (result.ok || result.refused !== "busy") break;
    }
  }
}

/**
 * Write the entry from the session's state. Only the owner's session can; the engine refuses anyone else.
 * An entry the turn left unchanged isn't written, so its `updatedAt` stays the time of its last change.
 */
async function publish(ctx: BlockContext): Promise<void> {
  const s = read(ctx);
  const userId = ctx.session.identity.userId;
  if (userId === undefined) throw new Error("a workstream runs as a user, and this session has none");
  const key = progressKey(userId, ctx.session.identity.id);
  const progress: Omit<WorkstreamProgress, "updatedAt"> = {
    workstream: s.workstream!,
    key: s.key,
    title: s.title,
    milestone: s.milestone,
    status: s.status,
    history: s.history,
    question: s.question,
    endedBecause: s.endedBecause,
  };
  const was = (await progressOf(ctx).getOptional(key))?.state;
  if (was !== undefined) {
    const { updatedAt: _, ...unchanged } = was;
    if (deepEqual(unchanged, progress)) return;
  }
  const entry: WorkstreamProgress = { ...progress, updatedAt: new Date().toISOString() };
  await progressOf(ctx).upsert(key, entry, entry);
}

/** The history with `lines` appended, keeping the most recent {@link PROGRESS_HISTORY_KEPT}, as the entry does. */
function logged(s: State, ...lines: string[]): string[] {
  return [...s.history, ...lines].slice(-PROGRESS_HISTORY_KEPT);
}

/** The moves into `to` for a new round of it. */
function enter(s: State, to: string, reason: string, line: string): Partial<State> {
  return { milestone: to, acted: false, did: null, rounds: { ...s.rounds, [to]: (s.rounds[to] ?? 0) + 1 }, reason, history: logged(s, line) };
}

/** Options for {@link workstreamFlow}. */
export interface WorkstreamFlowOptions {
  readonly workstreams: readonly DefinedWorkstream[];
  /**
   * Builds the flow's `onMessageReceived` internal entry from its event turn, for an app whose
   * messages are delivered to a session's `onMessageReceived` (Workforce's subscriptions). The
   * turn takes a {@link WorkstreamEvent}; the builder maps a message onto one. Absent, the flow
   * has no such entry.
   */
  readonly onMessageReceived?: (eventTurn: BlockDefinition<any, any>) => BlockDefinition<any, any> | { block: BlockDefinition<any, any> };
}

/** Build the workstream flow for `workstreams`. One flow runs every workstream an app installs. */
export function workstreamFlow(options: WorkstreamFlowOptions) {
  const byName = new Map<string, DefinedWorkstream>();
  for (const ws of options.workstreams) {
    if (byName.has(ws.name)) throw new Error(`workstreams: two workstreams are named "${ws.name}"`);
    byName.set(ws.name, ws);
  }
  const configOf = (name: string | null) => {
    const ws = byName.get(name ?? "");
    if (!ws) throw new Error(name === null ? "no workstream runs in this session" : `unknown workstream "${name}"`);
    return ws;
  };
  const resources = { progress: workstreamProgress };

  // Built-in branches: a milestone with no act, and one with no judge, which moves on once acted.
  const noAct = handler({ name: "workstream-no-act", inputSchema: milestoneInputSchema, outputSchema: actOutputSchema, execute: () => "" });
  const noJudge = handler({
    name: "workstream-no-judge",
    inputSchema: milestoneInputSchema,
    outputSchema: judgementSchema,
    execute: () => ({ verdict: "next", reason: "its work is done" }),
  });
  const milestones = options.workstreams.flatMap((ws) => Object.values(ws.milestones));
  const acts = [...new Set(milestones.flatMap((m) => (m.act ? [m.act] : [])))];
  const judges = [...new Set(milestones.flatMap((m) => (m.judge ? [m.judge] : [])))];
  const milestoneOf = (input: MilestoneInput) => byName.get(input.workstream)!.milestones[input.milestone]!;

  // Each router chooses by its input alone, so a resume re-runs the same choice.
  const actRouter = router({
    name: "workstream-act",
    inputSchema: milestoneInputSchema,
    outputSchema: actOutputSchema,
    routes: [noAct, ...acts] as never,
    execute: (input: MilestoneInput) => (milestoneOf(input).act ?? noAct) as never,
  });
  const judgeRouter = router({
    name: "workstream-judge",
    inputSchema: milestoneInputSchema,
    outputSchema: judgementSchema,
    routes: [noJudge, ...judges] as never,
    execute: (input: MilestoneInput) => (milestoneOf(input).judge ?? noJudge) as never,
  });

  const prepare = handler({
    name: "workstream-prepare",
    inputSchema: roundSchema,
    outputSchema: preparedSchema,
    execute: async (_input, ctx) => {
      let s = read(ctx);
      // An event kept while it waited on the person is judged now, one per round.
      if (s.event === null && s.pending.length > 0) {
        const [next, ...rest] = s.pending;
        await write(ctx, { event: next!, pending: rest, reason: `event ${next!.kind}` });
        s = read(ctx);
      }
      const ws = configOf(s.workstream);
      return {
        workstream: ws.name,
        milestone: s.milestone,
        input: s.input,
        round: s.rounds[s.milestone] ?? 1,
        reason: s.reason,
        event: s.event === null ? null : { ...s.event },
        did: s.did,
        act: !s.acted && ws.milestones[s.milestone]!.act !== undefined,
      };
    },
  });
  // State-only, so tapped: the act's line and the verdict pass on unchanged.
  const recordAct = handler({
    name: "workstream-record-act",
    inputSchema: actOutputSchema,
    execute: async (did, ctx) => {
      const s = read(ctx);
      const line = did.length > 0 ? [`${s.milestone} #${s.rounds[s.milestone] ?? 1}: ${did}`] : [];
      await write(ctx, { acted: true, did, history: logged(s, ...line) });
    },
  });
  // Its own step, so a resume of the question that may follow doesn't write the verdict twice.
  const recordVerdict = handler({
    name: "workstream-record-verdict",
    inputSchema: judgementSchema,
    execute: async (j: Judgement, ctx) => {
      const s = read(ctx);
      await write(ctx, { acted: true, event: null, history: logged(s, `${s.milestone}: ${j.verdict} (${j.reason})`) });
    },
  });

  /** Where `verdict` goes from the current milestone; `next` is always a move. */
  const moveOf = (ws: DefinedWorkstream, milestone: string, verdict: string): VerdictMove | undefined => {
    const verdicts = ws.milestones[milestone]!.verdicts ?? {};
    return Object.hasOwn(verdicts, verdict) ? verdicts[verdict] : verdict === "next" ? "next" : undefined;
  };

  /** Stop for the person, published first. Answers their verdict and note, or null when nobody answered. */
  async function questionForPerson(
    ctx: BlockContext,
    ws: DefinedWorkstream,
    prompt: string,
    cap?: WorkstreamQuestion["cap"],
  ): Promise<{ verdict: string; note: string | null } | null> {
    const s = read(ctx);
    const milestone = ws.milestones[s.milestone]!;
    const answers = [...new Set(milestone.answers ?? [...Object.keys(milestone.verdicts ?? {}), "next"])] as [string, ...string[]];
    const question: WorkstreamQuestion = { workstream: ws.name, milestone: s.milestone, input: s.input, prompt, answers, ...(cap === undefined ? {} : { cap }) };
    await write(ctx, { question: prompt, stoppedBecause: `asks the person: ${prompt}` });
    await publish(ctx);
    await ws.onQuestion?.(ctx, question);
    try {
      // The stop's resumeSchema checks the answer is one of `answers` before the turn resumes.
      const asked = await ctx.suspendForUser<{ verdict: string }>({
        kind: "input",
        title: `${s.title}: ${s.milestone}`,
        prompt,
        resumeSchema: answerSchema.extend({ verdict: z.enum(answers) }),
        data: { workstream: ws.name, milestone: s.milestone, verdicts: answers },
      });
      await write(ctx, { question: null });
      if (asked.cancelled) {
        await write(ctx, { stoppedBecause: "the question was cancelled unanswered" });
        return null;
      }
      const { verdict, note } = answerSchema.parse(asked.answer);
      const said = note === undefined || note.trim().length === 0 ? null : note.trim();
      await write(ctx, { history: logged(read(ctx), `asked: ${prompt}`, `the person answered: ${verdict}${said === null ? "" : ` (${said})`}`) });
      await ws.onAnswer?.(ctx, { ...question, verdict, note: said });
      return { verdict, note: said };
    } catch (error) {
      if (!(error instanceof SuspensionTimeoutError)) throw error;
      await write(ctx, { question: null, stoppedBecause: "the question passed its deadline unanswered" });
      return null;
    }
  }

  /** End it not done, with `reason`. */
  const endNow = async (ctx: BlockContext, reason: string) => {
    const s = read(ctx);
    await write(ctx, { status: "ended", endedBecause: reason, question: null, history: logged(s, `ended: ${reason}`), stoppedBecause: `ended: ${reason}` });
  };

  const apply = handler({
    name: "workstream-apply",
    inputSchema: judgementSchema,
    outputSchema: roundSchema,
    resources,
    execute: async (j: Judgement, ctx) => {
      // Ended while it waited on the person: the answer moves nothing.
      if (read(ctx).status !== "open") return { stopped: true };
      const ws = configOf(read(ctx).workstream);
      let verdict = j.verdict;
      let byPerson = false;
      let note: string | null = null;
      if (verdict === "wait") {
        if (read(ctx).pending.length > 0) return { stopped: false };
        await write(ctx, { stoppedBecause: `${read(ctx).milestone} waits: ${j.reason}` });
        return { stopped: true };
      }
      if (verdict === "ask") {
        const answer = await questionForPerson(ctx, ws, j.reason);
        if (answer === null || read(ctx).status !== "open") return { stopped: true };
        ({ verdict, note } = answer);
        byPerson = true;
      }
      for (;;) {
        const s = read(ctx);
        const go = moveOf(ws, s.milestone, verdict);
        if (go === undefined) throw new Error(`workstream "${ws.name}", milestone "${s.milestone}": no move for verdict "${verdict}"`);
        const at = ws.order.indexOf(s.milestone);
        if (go === "end") {
          await endNow(ctx, byPerson ? (note ?? `the person answered ${verdict}`) : j.reason);
          return { stopped: true };
        }
        if (go === "done" || (go === "next" && at === ws.order.length - 1)) {
          await write(ctx, { status: "done", history: logged(s, "done"), stoppedBecause: "done" });
          return { stopped: true };
        }
        if (go === "next") {
          const to = ws.order[at + 1]!;
          await write(ctx, enter(s, to, "entered", `entered ${to}`));
          return { stopped: false };
        }
        const ran = s.rounds[go.to] ?? 0;
        if (!byPerson && go.maxRounds !== undefined && ran >= go.maxRounds) {
          const answer = await questionForPerson(
            ctx,
            ws,
            `"${go.to}" has run ${ran} of its ${go.maxRounds} rounds, and the judge of "${s.milestone}" said ${verdict}: ${j.reason}. What now?`,
            { to: go.to, maxRounds: go.maxRounds },
          );
          if (answer === null || read(ctx).status !== "open") return { stopped: true };
          ({ verdict, note } = answer);
          byPerson = true;
          continue;
        }
        await write(ctx, enter(s, go.to, verdict, ran > 0 ? `back to ${go.to}` : `entered ${go.to}`));
        return { stopped: false };
      }
    },
  });

  const actOnce = sequencer({ name: "workstream-act-once", inputSchema: milestoneInputSchema }).step(actRouter).tap(recordAct);
  const oneRound = sequencer({ name: "workstream-round", inputSchema: roundSchema })
    .step(prepare)
    .tapIf((v: { act: boolean }) => v.act, actOnce)
    // The act's line, which ran after the input was prepared.
    .map((v, ctx) => ({ ...v, did: read(ctx).did }))
    .step(judgeRouter)
    .tap(recordVerdict)
    .step(apply);
  const rounds = sequencer({ name: "workstream-rounds", inputSchema: roundSchema }).doWhile((v: { stopped: boolean }) => !v.stopped, oneRound);

  const finishTurn = handler({
    name: "workstream-publish",
    inputSchema: roundSchema,
    outputSchema: workstreamViewSchema,
    resources,
    execute: async (_input, ctx) => {
      const s = read(ctx);
      if (s.workstream !== null) await publish(ctx);
      return {
        workstream: s.workstream ?? "",
        milestone: s.milestone,
        status: s.status,
        question: s.question,
        endedBecause: s.endedBecause,
        stoppedBecause: s.stoppedBecause,
        ...(s.refused !== null ? { refused: s.refused } : {}),
      };
    },
  });

  /** Refuse a turn on a workstream that has stopped for good. */
  const refuseWhenClosed = async (ctx: BlockContext): Promise<boolean> => {
    const s = read(ctx);
    configOf(s.workstream);
    if (s.status === "open") return false;
    await write(ctx, { refused: s.status === "done" ? "it is done" : `it ended: ${s.endedBecause ?? ""}` });
    return true;
  };

  /** Clear the last turn's stop and refusal: the first thing each action's begin step does. */
  const startTurn = (ctx: BlockContext) => write(ctx, { stoppedBecause: "", refused: null });

  /**
   * An action from its begin step, which says what started the turn and whether rounds run:
   * the begin step, then rounds unless it stopped, then the entry.
   */
  const turn = (name: string, begin: BlockDefinition<any, any>) =>
    sequencer({ name: `workstream-${name}`, inputSchema: begin.inputSchema })
      .step(begin)
      .stepIf((v: { stopped: boolean }) => !v.stopped, rounds)
      .step(finishTurn);

  const open = turn(
    "open",
    handler({
      name: "workstream-begin-open",
      inputSchema: openInputSchema,
      outputSchema: roundSchema,
      execute: async (input, ctx) => {
        await startTurn(ctx);
        const s = read(ctx);
        if (s.opened) {
          await write(ctx, { stoppedBecause: "already open" });
          return { stopped: true };
        }
        const ws = configOf(input.workstream);
        if (s.workstream !== null && s.workstream !== ws.name) throw new Error(`this session runs workstream "${s.workstream}"`);
        const first = ws.order[0]!;
        await write(ctx, {
          workstream: ws.name,
          title: s.title.length > 0 ? s.title : input.title,
          input: Object.keys(s.input).length > 0 ? s.input : input.input,
          opened: true,
          status: "open",
          // A retry after a failed opening turn carries on in the milestone it failed in.
          ...(s.milestone === "" ? enter(s, first, "entered", `entered ${first}`) : {}),
        });
        return { stopped: false };
      },
    }),
  );
  // A failed opening turn takes its mark back, so a repeat open runs it again.
  const openFailed = handler({
    name: "workstream-open-failed",
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      await write(ctx, { opened: false });
    },
  });

  const event = turn(
    "event",
    handler({
      name: "workstream-begin-event",
      inputSchema: workstreamEventSchema,
      outputSchema: roundSchema,
      execute: async (input, ctx) => {
        await startTurn(ctx);
        if (await refuseWhenClosed(ctx)) return { stopped: true };
        const s = read(ctx);
        if (s.question !== null) {
          await write(ctx, { pending: [...s.pending, input], stoppedBecause: `kept the event ${input.kind} until the person answers` });
          return { stopped: true };
        }
        await write(ctx, { event: input, reason: `event ${input.kind}` });
        return { stopped: false };
      },
    }),
  );

  const step = turn(
    "step",
    handler({
      name: "workstream-begin-step",
      inputSchema: z.object({}),
      outputSchema: roundSchema,
      execute: async (_input, ctx) => {
        await startTurn(ctx);
        if (await refuseWhenClosed(ctx)) return { stopped: true };
        if (read(ctx).question !== null) {
          await write(ctx, { stoppedBecause: "it waits on the person" });
          return { stopped: true };
        }
        return { stopped: false };
      },
    }),
  );

  const end = turn(
    "end",
    handler({
      name: "workstream-begin-end",
      inputSchema: z.object({ reason: z.string().min(1) }),
      outputSchema: roundSchema,
      execute: async (input, ctx) => {
        await startTurn(ctx);
        if (await refuseWhenClosed(ctx)) return { stopped: true };
        const asking = read(ctx).question !== null;
        await endNow(ctx, input.reason);
        // Its question goes from the Inbox too: the stop resumes cancelled, and moves nothing.
        if (asking) await cancelQuestion(ctx);
        return { stopped: true };
      },
    }),
  );

  // Finish is a step that must end it: anything short of done is refused, and nothing is written as done.
  const finish = sequencer({ name: "workstream-finish", inputSchema: z.object({}) })
    // A full turn: it runs rounds until the workstream is done or stops; the map below refuses anything short of done.
    .step(
      turn(
        "finish-turn",
        handler({
          name: "workstream-begin-finish-turn",
          inputSchema: z.object({}),
          outputSchema: roundSchema,
          execute: async (_input, ctx) => {
            await startTurn(ctx);
            if (await refuseWhenClosed(ctx)) return { stopped: true };
            return { stopped: read(ctx).question !== null };
          },
        }),
      ),
    )
    .map((view: WorkstreamView) =>
      view.status === "done" ? { ...view, refused: undefined } : { ...view, refused: view.refused ?? `not done: ${view.stoppedBecause || view.milestone}` },
    );

  const messageEntry = options.onMessageReceived?.(event);

  return defineFlow({
    kind: WORKSTREAM_FLOW,
    session: { stateSchema, serverOwned: SERVER_OWNED },
    // One turn at a time per workstream: two opens at once run one after the other, and the
    // second reads the first's mark.
    request: { concurrency: "queue" },
    resources,
    actions: { event, step, end, finish },
    internal: {
      actions: {
        [OPEN_ACTION]: { block: open, hooks: { actionErrored: [openFailed] } },
        event: { block: event },
        end: { block: end },
        ...(messageEntry === undefined ? {} : { onMessageReceived: "block" in messageEntry ? messageEntry : { block: messageEntry } }),
      },
    },
  } as never)();
}
