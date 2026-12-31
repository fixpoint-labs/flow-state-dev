/**
 * The one work item flow. Its live view `item` answers a saved item to anyone in the org, and its
 * action `look` reads the source again as whoever asks.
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
import { messageReceivedEntry, messageReceivedSchema, type WorkerInstallation } from "@flow-state-dev/workforce";
import { z } from "zod";
import { LOOK_ACTION, WORK_ITEM_FLOW, WORK_ITEM_VIEW } from "./names";
import {
  committedRecord,
  itemOf,
  itemSessionId,
  principalOf,
  savedRecord,
  saveLook,
  workItemRefSchema,
  workItemResources,
  workItemSchema,
  type LookResult,
  type WorkItemRef,
} from "./record";
import { lookInputSchema, type DefinedWorkItemType, type LookInput } from "./type";

/** The internal entry an item's own session looks through when a task opens it. */
export const OPEN_ENTRY = "open";

/** How many times a look reads again when a newer one saved while it was reading. */
const READS_AGAIN = 3;

const UNREADABLE = "Couldn't read it just now.";
const NO_SUCH_TYPE = "This app can't read that kind of work.";

const sessionStateSchema = z.object({
  type: z.string().nullable().default(null).readonly(),
  key: z.string().nullable().default(null).readonly(),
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
  const check = handler({
    name: `${type.name}-check-facts`,
    inputSchema: z.unknown(),
    outputSchema: z.union([failedSchema, z.object({ facts: z.unknown() })]),
    execute: (answer) => {
      const failed = failedSchema.safeParse(answer);
      if (failed.success) return failed.data;
      return z.object({ facts: type.facts }).parse(answer) as { facts: unknown };
    },
  });
  const accept = router({
    name: `${type.name}-accept`,
    inputSchema: z.object({ facts: z.unknown() }),
    outputSchema: z.object({ facts: z.unknown(), outcome: z.enum(type.outcomes as unknown as [string, ...string[]]).nullable() }),
    routes: [type.accept] as never,
    execute: ({ facts }) => type.accept.connectInput(() => facts).connectOutput((outcome: unknown) => ({ facts, outcome })) as never,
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
  return sequencer({ name: `${type.name}-read`, inputSchema: lookInputSchema, outputSchema: readSchema })
    .step(typeof type.look === "function" ? type.look(installation) : type.look)
    .step(check)
    .stepIf((checked) => "facts" in (checked as object), accept as never)
    .rescue([{ block: couldNot }]) as unknown as BlockDefinition<any, any>;
}

/** Build the work item flow for `types`. One flow serves every type an app installs. */
export function workItemFlow(types: Readonly<Record<string, DefinedWorkItemType>>, installation: WorkerInstallation): FlowInstance<any, any> {
  const typeOf = (name: string): DefinedWorkItemType | undefined => (Object.hasOwn(types, name) ? types[name] : undefined);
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
      if (record === undefined) return { ...looking, done: true };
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
        if (looking.own) await saveLook(ctx, looking, looking.saves, result);
        return { ...looking, reads, done: true, failed: result.failed };
      }
      const saved = await saveLook(ctx, looking, looking.saves, result as LookResult);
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
      const item = itemOf(record, typeOf(looking.type));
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

  /** A look at the item the running session is for, whatever started the turn. */
  const lookHere = (name: string, inputSchema: z.ZodTypeAny) =>
    sequencer({ name, inputSchema })
      .map((_input: unknown, ctx) => workItemRefSchema.parse(ctx.session.state))
      .step(look as never);

  const item = handler({
    name: "work-item-view",
    inputSchema: workItemRefSchema,
    outputSchema: workItemSchema.nullable(),
    resources: workItemResources,
    execute: async (input, ctx) => {
      const record = await savedRecord(ctx, input);
      return record === undefined ? null : itemOf(record, typeOf(input.type));
    },
  });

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
    session: { stateSchema: sessionStateSchema, createCheck },
    // One turn at a time in an item's session. A Refresh runs in a one-off session, so it never waits on one.
    request: { concurrency: "queue" },
    resources: workItemResources,
    views: { [WORK_ITEM_VIEW]: defineView({ scope: "org", block: item }) },
    actions: { [LOOK_ACTION]: { block: look } },
    internal: {
      actions: {
        [OPEN_ENTRY]: { block: lookHere("work-item-open", z.object({})) },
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
