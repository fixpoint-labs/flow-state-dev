/**
 * The one work item flow. Its live view `item` answers a saved item to anyone in the org, and its
 * action `look` reads the source again as whoever asks. Its other actions change an item: `edit`,
 * `press` and `close` are a user's own, and the rest are also an MCP server's tools, where a model
 * writes under the same rules as with the tools in a conversation.
 *
 * Each item also has one small session here, which holds which item it's for and listens with the
 * access of the user the item is for. Opening an item and hearing a message both run a turn in
 * it, and that turn is the same look: an event only says "look again", and its words are kept
 * nowhere.
 *
 * A look is note → read → save. It notes how many looks have saved, reads the source, and saves
 * only if that number hasn't moved. If it has, it reads again.
 */
import { defineFlow, defineView, handler, router, sequencer } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockDefinition, FlowInstance, SessionCreateCheck } from "@flow-state-dev/core/types";
import { taskSettledEntry, type TaskSettledInput } from "@flow-state-dev/orchestration";
import { messageReceivedEntry, messageReceivedSchema, subscriptionResources, type WorkerInstallation } from "@flow-state-dev/workforce";
import { ownersAnswerSchema } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { acceptAnswer } from "./accept";
import { saveFiling } from "./filing";
import { ADD_BY_HAND_ACTION, FOLLOW_ACTION, LOOK_ACTION, WORK_ITEM_FLOW, WORK_ITEM_VIEW } from "./names";
import {
  committedRecord,
  isOpen,
  itemOf,
  itemSessionId,
  makeOrFind,
  openStatusSchema,
  principalOf,
  prioritySchema,
  savedRecord,
  saveLook,
  workItemRefSchema,
  workItemResources,
  workItemSchema,
  type LookResult,
  type WorkItemRef,
  type Written,
} from "./record";
import { passOn, runEnded, runsTaskBoard, runsResources, unheardSchema } from "./runs";
import { answerItem } from "./steps";
import { workItemTools } from "./tools";
import { listViews } from "./views";
import { builtBlock, lookInputSchema, readsSource, type DefinedWorkItemType, type LookInput } from "./type";
import { enterItem, FILED_ENTRY, OPEN_ENTRY, openInputSchema, tellDependents, tellItem, WAKE_ENTRY, wakeInputSchema, type ItemMessage } from "./wake";
import { addItem as addRecord, answerGoal, closeItem, editItem, pressItem, pressSchema, putUnder, relateTo, saveProgress, seenSchema, startItself, type WorkItemTypes } from "./writes";

/** How many times a look reads again when a newer one saved while it was reading. */
const READS_AGAIN = 3;

const UNREADABLE = "Couldn't read it just now.";
const NO_SUCH_TYPE = "This app can't read that kind of work.";

const sessionStateSchema = z.object({
  type: z.string().nullable().default(null).readonly(),
  key: z.string().nullable().default(null).readonly(),
  /** What was said while the orchestrator's task could take no more. */
  unheard: unheardSchema,
});

const failedSchema = z.object({ failed: z.string().min(1) });
// `failed` goes first: `facts: z.unknown()` also accepts an object that has none.
const readSchema = z.union([failedSchema, z.object({ facts: z.unknown(), outcome: z.string().nullable() })]);

/** A look on its way: which item, what it noted before reading, and how it ended. */
const lookingSchema = workItemRefSchema.extend({
  reads: z.number().int(),
  saves: z.number().int(),
  session: z.string().nullable(),
  /** Whether the user looking is the one the item is for. */
  own: z.boolean(),
  /** The item isn't there, the look saved, it failed, or it gave up: nothing more to read. */
  done: z.boolean(),
  /** Why this look couldn't read the source, for whoever asked. */
  failed: z.string().nullable(),
});
type Looking = z.infer<typeof lookingSchema>;

const readLookSchema = z.object({ looking: lookingSchema, read: readSchema });

/** One type's read of its source: look, check the facts, then accept. Anything thrown ends as a plain sentence, and is logged. */
function readerOf(type: DefinedWorkItemType, installation: WorkerInstallation): BlockDefinition<any, any> {
  const source = readsSource(type) ? type : undefined;
  const checkedSchema = z.union([failedSchema, z.object({ facts: z.unknown() })]);
  const check = handler({
    name: `${type.name}-check-facts`,
    inputSchema: z.unknown(),
    outputSchema: checkedSchema,
    execute: (answer) => {
      const failed = failedSchema.safeParse(answer);
      if (failed.success) return failed.data;
      return z.object({ facts: source!.facts }).parse(answer) as { facts: unknown };
    },
  });
  // With no source there's only the item to go by.
  const readItem = handler({
    name: `${type.name}-read-item`,
    inputSchema: lookInputSchema,
    outputSchema: checkedSchema,
    resources: workItemResources,
    execute: async ({ key }, ctx) => {
      const record = await savedRecord(ctx, { type: type.name, key });
      return record === undefined ? { failed: UNREADABLE } : { facts: await itemOf(ctx, record, type) };
    },
  });
  const acceptBlock = builtBlock(type.accept, installation);
  const accept = router({
    name: `${type.name}-accept`,
    inputSchema: z.object({ facts: z.unknown() }),
    outputSchema: z.object({ facts: z.unknown(), outcome: z.enum(type.outcomes as unknown as [string, ...string[]]).nullable() }),
    routes: [acceptBlock] as never,
    execute: ({ facts }) => acceptBlock.connectInput(() => facts).connectOutput((answer: unknown) => {
      // What's still missing is for an orchestrator. To a look, it's "not yet".
      const outcome = acceptAnswer(type).parse(answer);
      return { facts: source === undefined ? null : facts, outcome: typeof outcome === "string" ? outcome : null };
    }) as never,
  });
  const couldNot = handler({
    name: `${type.name}-look-failed`,
    inputSchema: z.unknown(),
    outputSchema: failedSchema,
    execute: (error) => {
      console.warn(`[work-items] a look at a ${type.name} failed: ${errorText(error)}`);
      return { failed: UNREADABLE };
    },
  });
  const reading = sequencer({ name: `${type.name}-read`, inputSchema: lookInputSchema, outputSchema: readSchema });
  return (source === undefined ? reading.step(readItem) : reading.step(typeof source.look === "function" ? source.look(installation) : source.look).step(check))
    .stepIf((checked) => "facts" in (checked as object), accept as never)
    .rescue([{ block: couldNot }]) as unknown as BlockDefinition<any, any>;
}

const text = z.string().trim().min(1);
const editInputSchema = workItemRefSchema
  .extend({
    title: text.optional(),
    goal: text.optional(),
    why: text.optional(),
    criteria: z.array(text).optional(),
    priority: prioritySchema.nullable().optional(),
    fields: z.record(z.unknown()).optional(),
    request: text.optional(),
  })
  .strict()
  .refine(({ type: _type, key: _key, why: _why, ...edit }) => Object.values(edit).filter((part) => part !== undefined).length === 1, { message: "Change one thing at a time." });
const createInputSchema = z
  .object({ type: text, title: text, goal: text.optional(), criteria: z.array(text).optional(), priority: prioritySchema.optional(), fields: z.record(z.unknown()).optional(), parent: workItemRefSchema.optional(), start: z.boolean().default(false) })
  .strict();
const pressInputSchema = workItemRefSchema.extend({ press: pressSchema, why: text.optional(), seen: seenSchema.optional() }).strict();
const progressInputSchema = workItemRefSchema
  .extend({
    start: z.number().int().describe("The number the item had when you started it: its `starts`."),
    status: openStatusSchema.exclude(["proposed"]).optional(),
    plan: z.array(text).optional(),
    milestone: text.optional().describe("One of its type's milestones."),
    rounds: z.number().int().nonnegative().optional().describe("How many times the milestone it's at has run."),
    note: text.optional(),
    question: z.object({ text, options: z.array(text) }).nullable().optional(),
  })
  .strict();
/** What a write answers: the item as it now is, or why nothing was written. */
const writtenSchema = z.object({ item: workItemSchema.nullable(), refused: z.string().optional() });

/** Build the work item flow for `types`. One flow serves every type an app installs. `judgeModel` reads what a user typed, when a model wants to act on it. */
export function workItemFlow(types: WorkItemTypes, installation: WorkerInstallation, judgeModel?: string): FlowInstance<any, any> {
  const typeOf = (name: string): DefinedWorkItemType | undefined => (Object.hasOwn(types, name) ? types[name] : undefined);
  /** Whether the item's source decides its outcome. A type this app lacks might have one. */
  const hasSource = (name: string): boolean => {
    const type = typeOf(name);
    return type === undefined || readsSource(type);
  };
  const readers = new Map(Object.values(types).map((type) => [type.name, readerOf(type, installation)]));
  const noReader = handler({
    name: "work-item-no-reader",
    inputSchema: lookInputSchema,
    outputSchema: readSchema,
    execute: () => ({ failed: NO_SUCH_TYPE }),
  });

  const note = handler({
    name: "work-item-note",
    inputSchema: lookingSchema,
    outputSchema: lookingSchema,
    resources: workItemResources,
    execute: async (looking, ctx): Promise<Looking> => {
      const record = await committedRecord(ctx, looking);
      // With no source there's nothing to find out about a closed item, and one somebody runs is checked by its orchestrator.
      if (record === undefined || ((!isOpen(record) || record.holder !== null) && !hasSource(looking.type))) return { ...looking, done: true };
      const principal = principalOf(ctx);
      const own = record.forUser === principal.userId;
      return { ...looking, saves: record.saves, own, session: own ? await itemSessionId(principal, looking) : null };
    },
  });
  const read = router({
    name: "work-item-read",
    inputSchema: lookingSchema,
    outputSchema: readLookSchema,
    routes: [noReader, ...readers.values()] as never,
    execute: (looking) =>
      (readers.get(looking.type) ?? noReader)
        .connectInput((): LookInput => ({ key: looking.key, session: looking.session }))
        .connectOutput((answer: LookResult) => ({ looking, read: answer })) as never,
  });
  const save = handler({
    name: "work-item-save",
    inputSchema: readLookSchema,
    outputSchema: lookingSchema,
    resources: workItemResources,
    execute: async ({ looking, read: result }, ctx): Promise<Looking> => {
      const reads = looking.reads + 1;
      if ("failed" in result) {
        // The item keeps a reason only from the user it's for. Anyone else is told theirs.
        if (looking.own) await saveLook(ctx, looking, looking.saves, result, hasSource(looking.type));
        return { ...looking, reads, done: true, failed: result.failed };
      }
      const { saved, turned } = await saveLook(ctx, looking, looking.saves, result as LookResult, hasSource(looking.type));
      if (turned) {
        const record = (await committedRecord(ctx, looking))!;
        await tellDependents(ctx, record);
        // Opened again: its own session goes on with it, at the end of this turn when that's the one running.
        if (isOpen(record) && ctx.session.identity.id !== looking.session) await tellItem(ctx, record, OPEN_ENTRY);
      }
      return { ...looking, reads, done: saved || reads > READS_AGAIN };
    },
  });
  const answer = handler({
    name: "work-item-answer",
    inputSchema: lookingSchema,
    outputSchema: workItemSchema.nullable(),
    resources: workItemResources,
    execute: async (looking, ctx) => {
      const record = await committedRecord(ctx, looking);
      if (record === undefined) return null;
      const item = await itemOf(ctx, record, typeOf(looking.type));
      return looking.failed === null || looking.own ? item : { ...item, lookFailed: { why: looking.failed, at: new Date().toISOString() } };
    },
  });
  const lookOnce = sequencer({ name: "work-item-look-once", inputSchema: lookingSchema })
    .step(note)
    .stepIf((looking: Looking) => !looking.done, sequencer({ name: "work-item-read-and-save", inputSchema: lookingSchema }).step(read).step(save));
  const look = sequencer({ name: "work-item-look", inputSchema: workItemRefSchema, outputSchema: workItemSchema.nullable() })
    .map((item: WorkItemRef): Looking => ({ ...item, reads: 0, saves: 0, session: null, own: false, done: false, failed: null }))
    .doUntil((looking: Looking) => looking.done, lookOnce as never)
    .step(answer as never);

  /** A turn in an item's own session: what it does first, then the run it may need. */
  const here = (ctx: { session: { state: unknown } }): WorkItemRef => workItemRefSchema.parse(ctx.session.state);
  const listeningResources = { ...workItemResources, ...runsResources, ...subscriptionResources } as never;
  const pass = (name: string, inputSchema: z.ZodTypeAny, run: (input: any, ctx: Parameters<typeof itemOf>[0]) => Promise<void>) =>
    sequencer({ name, inputSchema })
      .step(handler({ name: `${name}-pass-on`, inputSchema, outputSchema: z.object({}), resources: listeningResources, execute: async (input, ctx) => (await run(input, ctx), {}) }))
      .step(runsTaskBoard.drain as never);
  /** A look at the item the running session is for, whatever started the turn. */
  const lookHere = (name: string, inputSchema: z.ZodTypeAny, opens: (input: any) => z.infer<typeof openInputSchema> = () => openInputSchema.parse({})) =>
    sequencer({ name, inputSchema })
      .tap(sequencer({ name: `${name}-look`, inputSchema }).map((_input: unknown, ctx) => here(ctx)).step(look as never) as never)
      .step(
        pass(`${name}-news`, inputSchema, async (input, ctx) => {
          const item = here(ctx);
          const { start, under, moved, names } = opens(input);
          if (under !== null) await putUnder(ctx, types, item, under);
          await relateTo(ctx, types, item, names);
          await startItself(ctx, item, start);
          const record = moved ? await committedRecord(ctx, item) : undefined;
          if (record !== undefined) await tellDependents(ctx, record);
          await passOn(ctx, item, [], true);
        }) as never,
      );

  const item = handler({
    name: "work-item-view",
    inputSchema: workItemRefSchema,
    outputSchema: workItemSchema.nullable(),
    resources: workItemResources,
    execute: async (input, ctx) => {
      const record = await savedRecord(ctx, input);
      return record === undefined ? null : itemOf(ctx, record, typeOf(input.type));
    },
  });

  const answering = async (ctx: Parameters<typeof itemOf>[0], written: Written) =>
    "refused" in written ? { item: null, refused: written.refused } : { item: await itemOf(ctx, written.record, typeOf(written.record.type)) };
  const write = <TInput extends z.ZodTypeAny>(name: string, inputSchema: TInput, run: (input: z.output<TInput>, ctx: Parameters<typeof itemOf>[0]) => Promise<Written>) =>
    handler({ name, inputSchema, outputSchema: writtenSchema, resources: workItemResources, execute: async (input, ctx) => answering(ctx, await run(input, ctx)) });
  /** Pass the user's own words to the item's orchestrator, or only the news that it changed. */
  const say = (ctx: Parameters<typeof itemOf>[0], item: WorkItemRef, words: readonly string[]) =>
    enterItem(ctx, item, WAKE_ENTRY, { messages: words.map((each): ItemMessage => ({ from: "user", by: principalOf(ctx).userId, text: each })) }, "work-item-message");
  /** An action only a user may use: never one of the flow's MCP tools. */
  const byHand = (block: BlockDefinition<any, any>) => ({ block, mcp: { enabled: false } });
  const user = { user: true } as const;
  const [readItems, addItem, changeItem, linkItem] = workItemTools({ types, ...(judgeModel === undefined ? {} : { judgeModel }) }).map((block) => ({ block, description: block.description }));

  // An item's session is at the id worked out from its owner and its item, and nowhere else. The
  // engine keeps clients off that id, on every flow.
  const createCheck: SessionCreateCheck = async ({ principal, sessionId, state }) => {
    const named = workItemRefSchema.safeParse(state);
    if (!named.success) {
      if (state.type == null && state.key == null) return { ok: true };
      return { ok: false, status: 403, message: "A work item's session names its item." };
    }
    if (typeOf(named.data.type) === undefined) return { ok: false, message: `This app has no work item type "${named.data.type}".` };
    if (sessionId !== (await itemSessionId(principal, named.data))) {
      return { ok: false, status: 403, message: "A work item's session is opened only for the user the item is for." };
    }
    return { ok: true };
  };

  return defineFlow({
    kind: WORK_ITEM_FLOW,
    description: "Work items: one shared record for each piece of work, and the look that keeps it true to its source.",
    session: { stateSchema: sessionStateSchema, serverOwned: ["unheard"], createCheck },
    // One turn at a time in an item's session. A Refresh runs in a one-off session, so it never waits on one.
    request: { concurrency: "queue" },
    resources: { ...workItemResources, ...runsResources, ...subscriptionResources },
    views: { [WORK_ITEM_VIEW]: defineView({ scope: "org", block: item }), ...listViews(types) },
    // The collection is private to this package, so MCP lists none of it.
    mcp: { enabled: true, exposeResources: false },
    actions: {
      [LOOK_ACTION]: { block: look, description: "Read a work item's source again, and answer the item as it then is." },
      read: readItems,
      add: addItem,
      change: changeItem,
      link: linkItem,
      progress: {
        description: "Save how far your run is, on an item you have: its status, plan, milestone and rounds, a note, or a question for the user it's for. Refused once somebody else has it.",
        block: write("work-item-progress", progressInputSchema, ({ type, key, start, ...progress }, ctx) => saveProgress(ctx, types, { type, key }, start, progress)),
      },
      [ADD_BY_HAND_ACTION]: byHand(
        write("work-item-create", createInputSchema, async ({ start, ...item }, ctx) => {
          const type = typeOf(item.type);
          // Refused before it's added: one with no goal can't be agreed to, and would be left behind.
          if (type !== undefined && (item.goal ?? type.goal) === undefined) return { refused: "It has no goal. Write one first." };
          const added = await addRecord(ctx, types, user, item);
          // Whoever writes one by hand has agreed to it.
          return "refused" in added ? added : pressItem(ctx, types, user, added.record, start ? "start" : "agree");
        }),
      ),
      [FOLLOW_ACTION]: byHand(
        write("work-item-follow", workItemRefSchema, async (item, ctx) => {
          const type = typeOf(item.type);
          if (type === undefined || !readsSource(type)) return { refused: `A ${item.type} isn't at a source, so there's nothing to follow. Add it instead.` };
          const record = await makeOrFind(ctx, item, principalOf(ctx).userId, null);
          if (record.forUser === principalOf(ctx).userId) await enterItem(ctx, item, OPEN_ENTRY, {}, "follow-work-item");
          return { record };
        }),
      ),
      edit: byHand(write("work-item-edit", editInputSchema, ({ type, key, ...edit }, ctx) => editItem(ctx, types, user, { type, key }, edit))),
      press: byHand(write("work-item-press", pressInputSchema, ({ type, key, press, ...options }, ctx) => pressItem(ctx, types, user, { type, key }, press, options))),
      answer: byHand(
        write("work-item-answer-question", workItemRefSchema.extend({ number: z.number().int(), answer: text, note: text.optional() }).strict(), async ({ number, answer: said, note: more, ...item }, ctx) => {
          const { written, forModel } = await answerItem(ctx, types, item, number, said, more);
          if (!("refused" in written)) await say(ctx, item, forModel ? [more === undefined ? said : `${said}: ${more}`] : []);
          return written;
        }),
      ),
      message: byHand(
        write("work-item-message", workItemRefSchema.extend({ text }).strict(), async ({ text: said, ...item }, ctx) => {
          const record = await savedRecord(ctx, item);
          if (record === undefined) return { refused: `There's no ${item.type} "${item.key}".` };
          if (record.holder === null) return { refused: isOpen(record) ? "It isn't running. Start it first." : "It's closed." };
          if (record.holder !== principalOf(ctx).userId) return { refused: `${record.holder} runs it. You can ask them, or take it over.` };
          await say(ctx, item, [said]);
          return { record };
        }),
      ),
      answerGoal: byHand(
        write("work-item-answer-goal", workItemRefSchema.extend({ text: z.string(), replaces: z.number().int(), yes: z.boolean() }).strict(), ({ type, key, ...given }, ctx) => answerGoal(ctx, types, { type, key }, given)),
      ),
      close: byHand(write("work-item-close", workItemRefSchema.extend({ outcome: text }).strict(), ({ outcome, ...item }, ctx) => closeItem(ctx, types, item, outcome))),
    },
    internal: {
      actions: {
        [OPEN_ENTRY]: { block: lookHere("work-item-open", openInputSchema, (input) => input) },
        // News waits for the turn before it, a slow look included, and is never turned away.
        [WAKE_ENTRY]: { block: pass("work-item-wake", wakeInputSchema, ({ messages }, ctx) => passOn(ctx, here(ctx), messages, true)), concurrency: "defer" },
        [FILED_ENTRY]: {
          block: pass("work-item-filed", ownersAnswerSchema, async ({ line, filed, refused }, ctx) => {
            await saveFiling(ctx, here(ctx), line, filed !== undefined ? { ...filed, by: principalOf(ctx).userId } : { refused: refused ?? "No reason was given." });
            await passOn(ctx, here(ctx), [], true);
          }),
          concurrency: "defer",
        },
        onTaskSettled: taskSettledEntry({
          block: pass("work-item-run-ended", z.any(), ({ taskId, ending, error }: TaskSettledInput, ctx) => runEnded(ctx, here(ctx), taskId, ending, error)),
          concurrency: "defer",
        }),
        onMessageReceived: {
          // The message's words land nowhere: they're someone else's, and the look reads the source.
          // So anyone's may wake it (`hearsOutside`): the turn has no model for them to reach.
          ...messageReceivedEntry({ installation, flowKind: WORK_ITEM_FLOW, turn: lookHere("work-item-heard", messageReceivedSchema) as never, landsWords: false, hearsOutside: true }),
          concurrency: "queue",
        },
      },
    },
  } as never)({ id: WORK_ITEM_FLOW }) as FlowInstance<any, any>;
}
