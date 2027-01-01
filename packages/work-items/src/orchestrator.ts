/**
 * The one orchestrator flow. A session runs one item for one user, and keeps only the conversation:
 * the place, the counts and the question are on the item, and every write names the start it runs
 * under, so a run whose item was stopped, closed or taken over changes nothing.
 *
 * A turn first asks whether the item is already finished. Then it goes step by step, and reads the
 * item again before each one: answer what was said, write the plan, or run the milestone's act and
 * its judge. It stops when there's nothing to do until something changes, and its task then waits
 * with nothing held open. Nothing runs while a question waits on the item, and the turn still
 * hears what happens.
 *
 * The step is picked from the item and runs as a block, so a milestone's work can be any block. A
 * crash repeats at most one act.
 */
import { defineFlow, handler, router, sequencer } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext, BlockDefinition, FlowInstance } from "@flow-state-dev/core/types";
import { runningTaskOf, showTakenSteers, takeRunningSteers } from "@flow-state-dev/orchestration/internal";
import { taskLedgers, taskWorkerInputSchema, waitExternally } from "@flow-state-dev/orchestration/task-board";
import { type TaskSteer } from "@flow-state-dev/orchestration/tasks";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workerMessagesResources } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { acceptedOf, acceptRouter } from "./accept";
import { itemTaskResources, lostLines } from "./filing";
import { actOutputSchema, afterRoundsSchema, judgementSchema, milestoneInputSchema, planOutputSchema, type AfterRounds, type Judgement, type MilestoneInput } from "./milestone";
import { blockersOf, committedRecord, isOpen, itemId, itemOf, principalOf, workItemRefSchema, type Change, type WorkItemRecord, type Written } from "./record";
import { ITEM_SENDER, NEWS, ORCHESTRATOR_FLOW, RUN_ENTRY, runInputSchema, runsOf, runsResources } from "./runs";
import { atTheEnd, backTo, blockerFellShort, closes, enter, goOn, lostItsPlace, lostItsTask, needsChoice, nextOf, oneMore, returned, roundsOf, stuck } from "./steps";
import { talker, type TalkOptions } from "./talk";
import { builtBlock, PLAN, readsSource, type Built, type DefinedWorkItemType, type StepConfig } from "./type";
import { enterItem, messageSchema, tellDependents, WAKE_ENTRY, type ItemMessage } from "./wake";
import { typeNamed, withoutRefusals, writeAsHolder } from "./writes";

/** A turn on its way. It says what to do next and why it stopped, and nothing about where the item is. */
const turnSchema = workItemRefSchema.extend({
  start: z.number().int(),
  /** Whether the item was asked if it's finished, since the last thing that could have changed that. */
  checked: z.boolean(),
  /** What this pass does. */
  next: z.enum(["look", "accept", "talk", "step", "rest"]),
  /** For a step: which, and how many times it has run with this one. */
  milestone: z.string().nullable(),
  round: z.number().int(),
  /** Whether its act runs, or the judge alone: the rounds can be used up. */
  acts: z.boolean(),
  /** Whether the act did anything. */
  did: z.boolean(),
  /** Whether the milestone's own rule says what's next. */
  ruled: z.boolean(),
  /** What was said, and isn't answered yet. */
  messages: z.array(messageSchema),
  /** The ids of those, in the same order. */
  ids: z.array(z.string()),
  /** `waits`: nothing to do until something changes. `over`: this run doesn't have the item any more, or the item is closed. */
  stop: z.enum(["waits", "over"]).nullable(),
});
type Turn = z.infer<typeof turnSchema>;

const briefSchema = z.object({ turn: turnSchema, input: milestoneInputSchema });
type Brief = z.infer<typeof briefSchema>;
const judgedSchema = z.object({ turn: turnSchema, judgement: judgementSchema.or(z.object({ failed: z.string() })) });

/** What the session keeps: which item, as the server wrote it, and the messages it has read. */
const sessionStateSchema = z.object({
  item: workItemRefSchema.nullable().default(null),
  start: z.number().int().default(0),
  /** The task, and the ids of what it was sent and has answered. */
  read: z.object({ task: z.string(), ids: z.array(z.string()) }).nullable().default(null),
  /** What the user typed, while the turn that answers it runs. */
  said: z.string().nullable().default(null),
});

/** What {@link orchestratorFlow} is built with. */
export interface OrchestratorOptions extends Omit<TalkOptions, "type"> {
  readonly installation: WorkerInstallation;
}

/** Build the flow for `types`. One flow runs every type an app installs. */
export function orchestratorFlow(options: OrchestratorOptions): FlowInstance<any, any> {
  const { types, installation } = options;
  const typeOf = (name: string): DefinedWorkItemType => {
    const type = typeNamed(types, name);
    if (type === undefined) throw new Error(`this app has no work item type "${name}"`);
    return type;
  };
  const build = (block: Built) => builtBlock(block, installation);
  const write = async (ctx: BlockContext, turn: Turn, change: (record: WorkItemRecord, at: string) => Change): Promise<Written> => writeAsHolder(ctx, turn, turn.start, change);
  /** What a refused write means: somebody else has the item, or nobody. */
  const after = (turn: Turn, written: Written): Turn => ("refused" in written ? { ...turn, stop: "over" } : turn);

  // ---- what was said ----------------------------------------------------------

  const running = (ctx: BlockContext) => runningTaskOf(runsOf, ctx);
  const messageOf = ({ message, from, by }: TaskSteer): ItemMessage => (from === "user" ? { from: "user", by: by ?? "", text: message } : { from: "item", by: (by ?? "").slice(ITEM_SENDER.length), text: message });
  /** What was said to this task and isn't answered, and whether it heard that something changed since it last looked. */
  async function hear(ctx: BlockContext): Promise<{ messages: ItemMessage[]; ids: string[]; news: boolean }> {
    const task = await running(ctx);
    if (task === undefined) return { messages: [], ids: [], news: false };
    await takeRunningSteers(task, `turn:${ctx.request.identity.id}`, ctx.request.identity.id, ctx);
    const entry = task.ledger.get(task.row.id) ?? task.row;
    const kept = sessionStateSchema.parse(ctx.session.state).read;
    const seen = new Set(kept?.task === entry.id ? kept.ids : []);
    const input = runInputSchema.parse(entry.input);
    const first = input.messages.map((message, n) => ({ id: `input:${n}`, message })).filter(({ id }) => !seen.has(id));
    const steers = (entry.steers ?? []).filter(({ id }) => !seen.has(id));
    const quiet = steers.filter(({ by, from }) => from === "service" && by === NEWS).map(({ id }) => id);
    if (quiet.length > 0) await markRead(ctx, quiet);
    const loud = steers.filter(({ id }) => !quiet.includes(id));
    return { messages: [...first.map(({ message }) => message), ...loud.map(messageOf)], ids: [...first.map(({ id }) => id), ...loud.map(({ id }) => id)], news: quiet.length > 0 };
  }
  async function markRead(ctx: BlockContext, ids: readonly string[]): Promise<void> {
    const task = await running(ctx);
    if (task === undefined) return;
    const kept = sessionStateSchema.parse(ctx.session.state).read;
    await ctx.session.patchState({ read: { task: task.row.id, ids: [...(kept?.task === task.row.id ? kept.ids : []), ...ids] } } as never);
  }

  // ---- one pass -----------------------------------------------------------------

  const resources = { ...itemTaskResources(installation), ...runsResources, ...workerMessagesResources, ...Object.assign({}, ...Object.values(types).map(({ onWaited }) => onWaited?.resources ?? {})) };

  const choose = handler({
    name: "orchestrator-choose",
    inputSchema: turnSchema,
    outputSchema: turnSchema,
    resources,
    execute: async (last, ctx): Promise<Turn> => {
      const turn: Turn = { ...last, next: "look", milestone: null, round: 0, acts: false, did: false, ruled: false, messages: [], ids: [] };
      const record = await committedRecord(ctx, turn);
      const { userId } = principalOf(ctx);
      if (record === undefined || !isOpen(record) || record.holder !== userId || record.starts !== turn.start) return { ...turn, stop: "over" };
      const type = typeOf(turn.type);
      const { messages, ids, news } = await hear(ctx);
      if (!turn.checked || news) return { ...turn, checked: true, next: "accept" };
      if (messages.length > 0) return { ...turn, next: "talk", messages, ids };
      const waitsOn = await blockersOf(ctx, record);
      const short = waitsOn.find(endedShort);
      if (record.question !== null) {
        // What it asks about came back: there's nothing to answer.
        const settled = record.about?.why === "blocker" && !waitsOn.some((each) => itemId(each) === record.about!.line && endedShort(each));
        return settled ? after(turn, await write(ctx, turn, (now) => ({ next: { ...now, question: null, about: null }, what: "what it waited on is open again" }))) : { ...turn, next: "rest" };
      }
      if (short !== undefined) return after(turn, await write(ctx, turn, (now, at) => blockerFellShort(type, now, short, at)));
      // Nothing new starts while it waits. What was running has finished.
      if (waitsOn.some(isOpen)) {
        await hearTheEndOf(ctx, waitsOn.filter(isOpen));
        return { ...turn, next: "rest" };
      }
      const [lost] = await lostLines(ctx, record);
      if (lost !== undefined) return after(turn, await write(ctx, turn, (now, at) => lostItsTask(now, lost, at)));
      const next = nextOf(type, record);
      if (next.step === "enter") return after(turn, await write(ctx, turn, (now) => enter(type, now)));
      if (next.step === "unknown") return after(turn, await write(ctx, turn, (now, at) => lostItsPlace(type, now, at)));
      if (!("milestone" in next)) return { ...turn, next: "rest" };
      const step = stepOf(type, next.milestone);
      const ran = record.rounds[next.milestone] ?? 0;
      // What's missing was on its way: the judge says whether it came before anything runs again.
      const waited = record.judged?.milestone === next.milestone && record.judged.waits;
      const acts = step.act !== undefined && !waited && ran < roundsOf(type, record, next.milestone);
      return { ...turn, next: "step", milestone: next.milestone, round: acts ? ran + 1 : ran, acts };
    },
  });
  /** Whether what was waited on ended without giving what was waited for. */
  const endedShort = (blocker: WorkItemRecord): boolean => !isOpen(blocker) && (blocker.outcome === null || typeNamed(types, blocker.type)?.endsShort?.includes(blocker.outcome) === true);
  const hearTheEndOf = async (ctx: BlockContext, blockers: readonly WorkItemRecord[]): Promise<void> => {
    for (const { type, key } of blockers) {
      await typeNamed(types, type)?.onWaited?.run(ctx, key).catch((error: unknown) => console.warn(`[work-items] the end of the ${type} "${key}" may not be heard: ${errorText(error)}`));
    }
  };
  const stepOf = (type: DefinedWorkItemType, milestone: string): StepConfig => (milestone === PLAN ? type.plan! : type.milestones![milestone]!);

  // ---- finished? ----------------------------------------------------------------

  const acceptInput = handler({
    name: "orchestrator-read-item",
    inputSchema: turnSchema,
    outputSchema: z.object({ turn: turnSchema, type: z.string(), facts: z.unknown() }),
    resources,
    execute: async (turn, ctx) => {
      const record = (await committedRecord(ctx, turn))!;
      const type = typeOf(turn.type);
      const item = await itemOf(ctx, record, type);
      // With a source, only what it last said. The look that reads it is the listening session's.
      return { turn, type: turn.type, facts: readsSource(type) ? item.facts : item };
    },
  });
  const accepted = handler({
    name: "orchestrator-accepted",
    inputSchema: z.object({ turn: turnSchema, answer: acceptedOf }),
    outputSchema: turnSchema,
    resources,
    execute: async ({ turn, answer }, ctx): Promise<Turn> => {
      const type = typeOf(turn.type);
      const record = await committedRecord(ctx, turn);
      if (record === undefined) return { ...turn, stop: "over" };
      if (closes(type, answer)) {
        const closed = await write(ctx, turn, (now) => ({ next: { ...now, holder: null, question: null, about: null, outcome: answer }, what: `closed: ${answer}` }));
        if (!("refused" in closed)) await tellDependents(ctx, closed.record);
        return after(turn, closed);
      }
      if (answer === null || typeof answer === "string" || record.question !== null || nextOf(type, record).step !== "finished") return turn;
      if ("failed" in answer) return after(turn, await write(ctx, turn, (now, at) => atTheEnd(now, answer.failed, at)));
      return after(turn, await write(ctx, turn, (now, at) => returned(type, now, answer.notYet, at)));
    },
  });

  // ---- a step: act, then judge ----------------------------------------------------

  const brief = (name: string) =>
    handler({
      name,
      inputSchema: turnSchema,
      outputSchema: briefSchema,
      resources,
      execute: async (turn, ctx): Promise<Brief> => {
        const record = (await committedRecord(ctx, turn))!;
        const { history: _history, ...item } = await itemOf(ctx, record, typeOf(turn.type));
        const judged = record.judged;
        const reason = judged !== null && judged.verdict !== "met" && (judged.milestone === turn.milestone || judged.milestone === "finished") ? judged.reason : null;
        return { turn, input: { item, milestone: turn.milestone!, round: turn.round, reason, lastRound: turn.round >= roundsOf(typeOf(turn.type), record, turn.milestone!) } };
      },
    });
  /** Every block the types have for one part of a step, under the type and the milestone it's for. */
  const blocksFor = (pick: (step: StepConfig & { afterRounds?: unknown }) => Built | undefined): Map<string, BlockDefinition<any, any>> => {
    // One block may serve several steps, and is built once.
    const built = new Map<Built, BlockDefinition<any, any>>();
    const blocks = new Map<string, BlockDefinition<any, any>>();
    for (const type of Object.values(types)) {
      for (const [milestone, step] of Object.entries({ ...(type.plan === undefined ? {} : { [PLAN]: type.plan }), ...type.milestones })) {
        const block = pick(step);
        if (block === undefined) continue;
        if (!built.has(block)) built.set(block, build(block));
        blocks.set(`${type.name}/${milestone}`, built.get(block)!);
      }
    }
    return blocks;
  };
  const acts = blocksFor((step) => step.act);
  const judges = blocksFor((step) => step.judge);
  const rules = blocksFor(({ afterRounds }) => (typeof afterRounds === "string" ? undefined : (afterRounds as Built | undefined)));
  const keyOf = ({ turn }: Brief): string => `${turn.type}/${turn.milestone}`;
  /** A block of a type's own that failed: a sentence for the user, and the rest for the log. */
  const failure = (name: string) =>
    handler({
      name,
      inputSchema: z.unknown(),
      outputSchema: z.object({ failed: z.string() }),
      execute: (error) => {
        console.warn(`[work-items] ${name}: ${errorText(error)}`);
        return { failed: errorText(error) };
      },
    });
  /** The same block, answering why instead of ending the run when it throws or answers nonsense. */
  const guarded = (blocks: Map<string, BlockDefinition<any, any>>, part: string, schema: z.ZodTypeAny): Map<string, BlockDefinition<any, any>> => {
    const wrapped = new Map<BlockDefinition<any, any>, BlockDefinition<any, any>>();
    for (const block of new Set(blocks.values())) {
      wrapped.set(
        block,
        sequencer({ name: `${block.name}-${part}`, inputSchema: milestoneInputSchema })
          .step(block as never)
          .map((answer: unknown) => schema.parse(answer) as object)
          .rescue([{ block: failure(`${block.name}-${part}-failed`) }]) as unknown as BlockDefinition<any, any>,
      );
    }
    return new Map([...blocks].map(([key, block]) => [key, wrapped.get(block)!]));
  };
  /** Runs the block a step has for one part, and puts its answer beside the turn. */
  const routerOf = (name: string, blocks: Map<string, BlockDefinition<any, any>>, as: string, outputSchema: z.ZodTypeAny, none: unknown) => {
    const nothing = handler({ name: `${name}-none`, inputSchema: z.unknown(), outputSchema: z.any(), execute: () => none });
    return router({
      name,
      inputSchema: briefSchema,
      outputSchema,
      routes: [nothing, ...new Set(blocks.values())] as never,
      execute: (given: Brief) => (blocks.get(keyOf(given)) ?? nothing).connectInput((): MilestoneInput => given.input).connectOutput((answer: unknown) => ({ turn: given.turn, [as]: answer })) as never,
    });
  };

  /** A plan as it's saved: each line, and the ones it waits for. */
  const planOf = (answer: z.infer<typeof planOutputSchema>) =>
    answer === null ? null : { lines: answer.map((step) => (typeof step === "string" ? step : step.line)), after: Object.fromEntries(answer.flatMap((step) => (typeof step === "string" || step.after.length === 0 ? [] : [[step.line, step.after]]))) };
  const acted = handler({
    name: "orchestrator-acted",
    inputSchema: z.object({ turn: turnSchema, answer: z.unknown() }),
    outputSchema: turnSchema,
    resources,
    execute: async ({ turn, answer }, ctx): Promise<Turn> => {
      const milestone = turn.milestone!;
      const lines = milestone === PLAN ? planOf(planOutputSchema.parse(answer)) : null;
      const line = milestone === PLAN ? (lines === null ? null : "wrote the plan") : actOutputSchema.parse(answer);
      if (line !== null && typeof line !== "string") return after({ ...turn, next: "rest" }, await write(ctx, turn, (record, at) => stuck(record, milestone, line.failed, at)));
      // An act may ask the user itself. Until they answer, there's nothing to judge.
      if (line === null) return (await committedRecord(ctx, turn))?.question == null ? turn : { ...turn, next: "rest" };
      const { userId: by } = principalOf(ctx);
      // Counted once it's done, under the number it ran as, so a repeat after a crash is the same round.
      return after({ ...turn, did: true }, await write(ctx, turn, (record, at) => ({
        next: { ...record, rounds: { ...record.rounds, [milestone]: turn.round }, ...(lines === null ? {} : { ...withoutRefusals(record), plan: { ...lines, by, at } }) },
        what: milestone === PLAN ? line : `${milestone} #${turn.round}: ${line}`,
      })));
    },
  });

  const verdict = handler({
    name: "orchestrator-verdict",
    inputSchema: judgedSchema,
    outputSchema: turnSchema,
    resources,
    execute: async ({ turn, judgement }, ctx): Promise<Turn> => {
      const milestone = turn.milestone!;
      const type = typeOf(turn.type);
      if ("failed" in judgement) return after(turn, await write(ctx, turn, (record, at) => stuck(record, milestone, `The check on ${milestone} didn't work: ${judgement.failed}`, at)));
      const { verdict: said, reason, back, question } = judgement;
      const waits = said === "notYet" && judgement.waits === true;
      const keep = (record: WorkItemRecord, at: string): WorkItemRecord => ({ ...record, judged: { milestone, verdict: said, reason, waits, at } });
      if (said === "met") return after({ ...turn, checked: false }, await write(ctx, turn, (record, at) => goOn(type, keep(record, at), milestone)));
      if (said === "cantBeMet") return after(turn, await write(ctx, turn, (record, at) => stuck(keep(record, at), milestone, `${milestone} can't be met: ${reason}`, at)));
      if (question !== undefined) return after(turn, await write(ctx, turn, (record, at) => needsChoice(keep(record, at), question, at)));
      if (back !== undefined) return after(turn, await write(ctx, turn, (record, at) => backTo(type, keep(record, at), back, reason)));
      const same = (record: WorkItemRecord) => record.judged?.milestone === milestone && record.judged.verdict === said && record.judged.reason === reason && record.judged.waits === waits;
      const saved = await write(ctx, turn, (record, at) => (same(record) ? null : { next: keep(record, at), what: `${milestone}: not yet: ${reason}` }));
      if ("refused" in saved) return after(turn, saved);
      const left = turn.round < roundsOf(type, saved.record, milestone);
      if (waits || (!turn.did && turn.acts) || stepOf(type, milestone).act === undefined) return { ...turn, next: "rest" };
      return left ? turn : { ...turn, ruled: true };
    },
  });

  const rule = handler({
    name: "orchestrator-rounds-used",
    inputSchema: z.object({ turn: turnSchema, rule: afterRoundsSchema.or(z.object({ failed: z.string() })).nullable() }),
    outputSchema: turnSchema,
    resources,
    execute: async ({ turn, rule: answer }, ctx): Promise<Turn> => {
      const milestone = turn.milestone!;
      const type = typeOf(turn.type);
      const setting = milestone === PLAN ? undefined : type.milestones![milestone]!.afterRounds;
      const missing = (record: WorkItemRecord) => record.judged?.reason ?? "no reason was given";
      const asked = (record: WorkItemRecord, why: string) => `${milestone} has run ${turn.round === 1 ? "once" : `${turn.round} times`}, and it isn't there yet: ${missing(record)}${why}`;
      return after(turn, await write(ctx, turn, (record, at): Change => {
        if (answer === null) return setting === "moveOn" ? goOn(type, record, milestone, missing(record)) : stuck(record, milestone, asked(record, ""), at);
        if ("failed" in answer) return stuck(record, milestone, asked(record, ` The rule for what's next didn't work: ${answer.failed}`), at);
        const { then, reason }: AfterRounds = answer;
        if (then === "moveOn") return goOn(type, record, milestone, missing(record));
        if (then === "again") return { next: oneMore(record, milestone), what: `${milestone}: one more round: ${reason}` };
        return stuck(record, milestone, asked(record, ` ${reason}`), at);
      }));
    },
  });

  const actRoute = routerOf("orchestrator-act", acts, "answer", z.object({ turn: turnSchema, answer: z.unknown() }), null);
  const judgeRoute = routerOf("orchestrator-judge", guarded(judges, "judged", judgementSchema), "judgement", judgedSchema, { verdict: "met", reason: "its work is done" } satisfies Judgement);
  const ruleRoute = routerOf("orchestrator-rule", guarded(rules, "ruled", afterRoundsSchema), "rule", z.object({ turn: turnSchema, rule: z.unknown() }), null);
  const act = sequencer({ name: "orchestrator-act-once", inputSchema: turnSchema }).step(brief("orchestrator-brief")).step(actRoute as never).step(acted as never);
  const judge = sequencer({ name: "orchestrator-judge-once", inputSchema: turnSchema }).step(brief("orchestrator-judge-brief")).step(judgeRoute as never).step(verdict as never);
  const afterRounds = sequencer({ name: "orchestrator-after-rounds", inputSchema: turnSchema }).step(brief("orchestrator-rule-brief")).step(ruleRoute as never).step(rule as never);
  const step = sequencer({ name: "orchestrator-step", inputSchema: turnSchema })
    .stepIf((turn: Turn) => turn.acts, act as never)
    // With no judge, a step is done once its act did something, and only then.
    .stepIf((turn: Turn) => turn.stop === null && turn.next === "step" && (turn.did || judges.has(`${turn.type}/${turn.milestone}`)), judge as never)
    .map((turn: Turn): Turn => (turn.stop === null && !turn.did && !judges.has(`${turn.type}/${turn.milestone}`) ? { ...turn, next: "rest" } : turn))
    .stepIf((turn: Turn) => turn.stop === null && turn.ruled, afterRounds as never);

  // ---- talking ------------------------------------------------------------------

  const talkers = new Map(Object.values(types).map((type) => [type.name, talker({ ...options, type })]));
  const listen = handler({
    name: "orchestrator-listen",
    inputSchema: turnSchema,
    resources,
    execute: async (turn, ctx) => {
      const said = turn.messages.filter(({ from }) => from === "user").map(({ text }) => text);
      await ctx.session.patchState({ said: said.length === 0 ? null : said.join("\n") } as never);
      // A steer is shown as it's taken. What came with the task, and another orchestrator's words, aren't.
      const came = turn.messages.filter(({ from }, n) => from === "item" || turn.ids[n]!.startsWith("input:"));
      await showTakenSteers(ctx, came.map(({ from, by, text }, n) => (from === "user" ? { id: `came:${n}`, message: text, from, by } : { id: `came:${n}`, message: `(${ITEM_SENDER}${by}) ${text}`, from: "filer" as const, by })));
    },
  });
  const talked = handler({
    name: "orchestrator-talked",
    inputSchema: turnSchema,
    resources,
    execute: async ({ ids }, ctx) => {
      await ctx.session.patchState({ said: null } as never);
      await markRead(ctx, ids);
    },
  });
  const talk = sequencer({ name: "orchestrator-talk", inputSchema: turnSchema })
    .tap(listen)
    .tap(
      router({
        name: "orchestrator-talker",
        inputSchema: turnSchema,
        routes: [...talkers.values()] as never,
        execute: (turn: Turn) => talkers.get(turn.type)!.connectInput(() => ({ item: { type: turn.type, key: turn.key }, messages: turn.messages })) as never,
      }),
    )
    .tap(talked)
    .map((turn: Turn): Turn => ({ ...turn, checked: false }));

  // ---- nothing to do ------------------------------------------------------------

  const rest = handler({
    name: "orchestrator-rest",
    inputSchema: turnSchema,
    outputSchema: turnSchema,
    resources,
    execute: async (turn, ctx): Promise<Turn> => {
      const board = await runsOf(ctx);
      const task = await running(ctx);
      const waited = await waitExternally(ctx, board, { prompt: `Waiting on the ${turn.type} ${turn.key}.`, events: [{ event: NEWS, key: itemId(turn) }] });
      if (!waited.ok) {
        // It was sent as much as a task can take: this one ends, and the next goes on. What came last is heard first.
        if (waited.reason !== "steer-limit") throw new Error(`the run couldn't wait: ${waited.reason}`);
        const { messages, news } = await hear(ctx);
        return messages.length > 0 || news ? { ...turn, next: "look", checked: false } : { ...turn, stop: "waits" };
      }
      // Something came in as it was about to wait, when nobody was there to start the next turn.
      if (task !== undefined && board.get(task.row.id)?.status === "queued") await enterItem(ctx, turn, WAKE_ENTRY, { messages: [] }, "orchestrator-owed-turn");
      return { ...turn, stop: "waits" };
    },
  });

  const is = (next: Turn["next"]) => (turn: Turn) => turn.stop === null && turn.next === next;
  const accept = sequencer({ name: "orchestrator-accept", inputSchema: turnSchema })
    .step(acceptInput)
    .step(acceptRouter(types, "orchestrator", installation) as never)
    .step(accepted as never);
  const pass = sequencer({ name: "orchestrator-pass", inputSchema: turnSchema })
    .step(choose)
    .stepIf(is("accept"), accept as never)
    .stepIf(is("talk"), talk as never)
    .stepIf(is("step"), step as never)
    .stepIf(is("rest"), rest as never);

  const begin = handler({
    name: "orchestrator-begin",
    inputSchema: taskWorkerInputSchema,
    outputSchema: turnSchema,
    execute: async (task, ctx): Promise<Turn> => {
      const { type, key, start } = runInputSchema.parse(task.input);
      await ctx.session.patchState({ item: { type, key }, start, said: null } as never);
      return { type, key, start, checked: false, next: "look", milestone: null, round: 0, acts: false, did: false, ruled: false, messages: [], ids: [], stop: null };
    },
  });
  const run = sequencer({ name: "orchestrator-run", inputSchema: taskWorkerInputSchema })
    .step(begin)
    .doUntil((turn: Turn) => turn.stop !== null, pass as never)
    .map((turn: Turn) => ({ stopped: turn.stop === "over" ? "This run doesn't have the item any more." : "It waits." }));

  return defineFlow({
    kind: ORCHESTRATOR_FLOW,
    description: "The orchestrator of each work item somebody runs: it plans, runs each milestone and has it judged, and answers whoever the item is for.",
    session: { stateSchema: sessionStateSchema, serverOwned: Object.keys(sessionStateSchema.shape) },
    // One turn at a time, however long the one before it takes: an act can run for minutes.
    request: { concurrency: "defer" },
    resources,
    actions: {},
    task: { actions: { [RUN_ENTRY]: { block: run, from: taskLedgers({ name: "orchestrator-tasks", allowSessionState: true, resolve: async (_board: string, ctx: BlockContext) => runsOf(ctx) }) } } },
  } as never)({ id: ORCHESTRATOR_FLOW }) as FlowInstance<any, any>;
}
