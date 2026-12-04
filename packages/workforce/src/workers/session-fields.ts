/**
 * Session fields an app declares on its worker sessions (the workforce kit's
 * `sessionFields` slot, held by the installation): a schema each, by name,
 * and when it is written, written only by the server.
 *
 * Each field joins every worker session's state schema, its `serverOwned`
 * list (a create that seeds it is refused with a 400 naming it) and what the
 * client reads of the session. A field named like one workforce keeps is
 * refused: the app would overwrite a key workforce writes.
 *
 * A field is written on a user's own conversation only, by its own user,
 * through one rule ({@link writeSessionFields}), and how often depends on its
 * `written`:
 *
 * - **`"open"`**: once, at open, through {@link setSessionFieldsAction}, so it
 *   is read-only after. A hand-over carries it: a task's session (and a
 *   delegate's ongoing one) is born with its filer's value, as
 *   `filingProjectId` is, however many hops down.
 * - **`"turn"`**: again by each of the user's turns, from the door's
 *   `fields` ({@link doorFields}), written when the turn starts; and again by
 *   `setSessionFieldsAction`. Never carried at a hand-over: a linked session
 *   holds none, so nothing reads a copy that went stale.
 * - **`"server"`**: by the app's own code only, on the session it runs in
 *   (`ctx.session.patchState`); never by a request, so `setSessionFieldsAction`
 *   and a turn's `fields` refuse it. Stamped on each task filed below the
 *   session that wrote it, through sessions that never wrote one, and read
 *   for the task a turn works (`serverFieldOf`); never copied into a
 *   session's state, since an ongoing session works tasks from several filers.
 *
 * Every field is visible to the session's browser. Never put a secret here.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import { withOutcome } from "@flow-state-dev/core/helpers";
import type { BlockContext, BlockDefinition, SessionConfig } from "@flow-state-dev/core/types";
import { z, type AnyZodObject, type ZodTypeAny } from "zod";
import { linkedSessionOf } from "../projects/work-project";
import { WORKER_ID_STATE_KEY } from "./keys";

/** When the server writes a session field: once at open, again by each of the user's turns, or only by the app's own code. */
export type SessionFieldWritten = "open" | "turn" | "server";

/** One session field: the schema its value parses with, and when it is written. */
export interface SessionField {
  readonly schema: ZodTypeAny;
  readonly written: SessionFieldWritten;
}

/** The app's session fields, by name. */
export type SessionFields = Readonly<Record<string, SessionField>>;

/** The session key that holds when each turn field was last written: the writing request's send time, by field. */
const TURN_FIELDS_SENT_AT = "sessionFieldsSentAt";

/** A `sessionFields` slot entry, checked when the kit installs. */
export const sessionFieldSchema = z
  .object({
    schema: z.custom<ZodTypeAny>((value) => value instanceof z.ZodType, { message: "a session field's `schema` is a zod schema" }),
    written: z.enum(["open", "turn", "server"]),
  })
  .strict();

/**
 * `session` with `fields` declared on it, server-written and read by the
 * client. `session` unchanged when there are none.
 *
 * @throws When a field is named like a key the session already declares.
 */
export function withSessionFields(session: SessionConfig, fields: SessionFields | undefined): SessionConfig {
  const names = Object.keys(fields ?? {});
  if (names.length === 0) return session;
  const schema = session.stateSchema as AnyZodObject;
  const taken = names.filter((name) => Object.hasOwn(schema.shape, name));
  if (taken.length > 0) {
    throw new Error(`workforce: session field ${taken.map((name) => `"${name}"`).join(", ")} is one workforce keeps on the session. Name it otherwise.`);
  }
  // Optional on the session: it is born without one, and the server writes it after. Declared as
  // any value, not the field's schema: what is stored is already that schema's output, parsed once
  // where the server writes it (`writeSessionFields`), and a hand-over copies it as is. Parsing
  // it again at each birth would run a `.transform` twice, or refuse a value whose type it changed.
  const declared = Object.fromEntries(names.map((name) => [name, z.unknown()]));
  // When each turn field was last written, by its writing request's send time: server-only, never shown.
  const sentAt = { [TURN_FIELDS_SENT_AT]: z.record(z.number()).optional() };
  return {
    ...session,
    stateSchema: z.object({ ...schema.shape, ...declared, ...sentAt }) as never,
    serverOwned: [...(session.serverOwned ?? []), ...names, TURN_FIELDS_SENT_AT],
    client: { ...session.client, expose: [...(session.client?.expose ?? []), ...names] },
  };
}

/** The app's open fields `state` holds, for a hand-over to carry down. A turn or server field is never carried. */
export function carriedSessionFields(fields: SessionFields, state: unknown): Record<string, unknown> {
  const held = (state ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => (field.written !== "open" || held[name] === undefined ? [] : [[name, held[name]]])),
  );
}

function refuse(message: string): never {
  throw new Error(`Refused: ${message}`);
}

/**
 * Write `values` on the session `ctx` runs in: the one rule both entry points
 * use. It admits only the session's own user, on their own conversation
 * (never a task's, a delegate's, a workstream lead's or a project
 * coordinator's session), declared fields, each open field not yet set, with
 * a value its schema parses, in one versioned write. A refusal throws with its
 * reason and writes nothing.
 *
 * @returns What was written, as each schema parsed it: a turn field a later-sent request already wrote is left out.
 */
async function writeSessionFields(ctx: BlockContext, fields: SessionFields, values: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
  const { state } = ctx.session;
  const linked = linkedSessionOf(state);
  if (linked !== undefined) refuse(`this is ${linked}. Its fields come from where it was opened, and can't be set.`);
  const user = ctx.user?.identity?.userId;
  if (user === undefined || user !== ctx.session.identity.userId) refuse("only the session's own user sets its fields.");
  const names = Object.keys(values);
  if (names.length === 0) refuse("name at least one field.");
  const written: Record<string, unknown> = {};
  for (const name of names) {
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (field === undefined) refuse(`"${name}" is no session field this app declares.`);
    if (field.written === "server") refuse(`"${name}" is written only by the app's own code, and can't be set.`);
    if (field.written === "open" && state[name] !== undefined) refuse(`"${name}" is set when the session opens, and it already has one.`);
    const parsed = await field.schema.safeParseAsync(values[name]);
    if (!parsed.success) refuse(`"${name}": ${parsed.error.issues.map((issue) => issue.message).join("; ")}.`);
    written[name] = parsed.data;
  }
  // When this request was sent. A turn field keeps the send time of the request that wrote it, and
  // a write sent earlier never lands over it: a `setSessionFields` deferred behind a running turn
  // must not undo a pick a later turn sent. Read off the running request; a context that carries
  // none (a hand-built one) finds it among the session's open requests, which list the running one.
  const sentAt =
    ctx.requestRuntime?.startedAtMs ?? (await ctx.session.items.turns()).find((turn) => turn.requestId === ctx.request.identity.id)!.startedAtMs;
  // The absence check and the write are one versioned write, rerun on a conflict against the
  // stored state: of two opens that race, the second finds the first's value and is refused.
  const opens = names.filter((name) => fields[name]!.written === "open");
  type Outcome = { taken: string | undefined; applied: Record<string, unknown> };
  const outcome = await withOutcome<Readonly<Record<string, unknown>>, Record<string, unknown>, Outcome>(ctx.session.atomicState, (current) => {
    const existing = opens.find((name) => current[name] !== undefined);
    if (existing !== undefined) return { state: {}, result: { taken: existing, applied: {} } };
    const stamps = { ...((current[TURN_FIELDS_SENT_AT] as Record<string, number> | undefined) ?? {}) };
    const landing = Object.fromEntries(
      Object.entries(written).filter(([name]) => fields[name]!.written === "open" || (stamps[name] ?? -Infinity) <= sentAt),
    );
    for (const name of Object.keys(landing)) if (fields[name]!.written === "turn") stamps[name] = sentAt;
    return { state: { ...landing, [TURN_FIELDS_SENT_AT]: stamps }, result: { taken: undefined, applied: landing } };
  });
  if (outcome?.taken !== undefined) refuse(`"${outcome.taken}" is set when the session opens, and it already has one.`);
  return outcome?.applied ?? {};
}

/**
 * What {@link setSessionFieldsAction} takes: the fields to write, by name,
 * and the worker the caller means the session to run, which it must.
 */
const setSessionFieldsInputSchema = z.object({ fields: z.record(z.unknown()), worker: z.string().min(1).optional() }).strict();

/**
 * The action that writes the app's session fields on the user's own
 * conversation it runs in: the server's write at open, and again for a turn
 * field. {@link writeSessionFields}'s rule, on a session that runs the worker
 * the caller names. A refusal fails the request with its reason and stores
 * nothing.
 *
 * @param fields The app's session fields.
 */
export function setSessionFieldsAction(fields: SessionFields) {
  return {
    inputSchema: setSessionFieldsInputSchema,
    block: handler({
      name: "set-session-fields",
      inputSchema: setSessionFieldsInputSchema,
      outputSchema: z.object({ fields: z.record(z.unknown()) }),
      execute: async (input, ctx) => {
        const running = ctx.session.state[WORKER_ID_STATE_KEY];
        if (typeof running !== "string") refuse("this session runs no worker.");
        if (input.worker !== undefined && input.worker !== running) {
          refuse(`this session runs "${running}", not "${input.worker}". Name the session's own worker.`);
        }
        return { fields: await writeSessionFields(ctx, fields, input.fields) };
      },
    }),
  };
}

/**
 * The door's `fields`: the turn fields, by name, each a value its schema
 * parses, and nothing else. Checked in the action's input parse, so a refused
 * send fails before the engine stores the user's line. A field's schema may
 * check asynchronously (the harness kit's asks a harness for its models), so
 * the parse is async whenever a field is sent; an empty `fields` parses
 * synchronously, as the inventory's probe reads it. The value is kept as
 * sent; {@link writeSessionFields} parses it once more for what it stores.
 */
function turnFieldsInput(fields: SessionFields): ZodTypeAny | undefined {
  const turn = Object.entries(fields).filter(([, field]) => field.written === "turn");
  if (turn.length === 0) return undefined;
  const names = turn.map(([name]) => `"${name}"`).join(", ");
  return z
    .record(z.unknown())
    .superRefine((sent, issues) => {
      const parses: Promise<void>[] = [];
      for (const [name, value] of Object.entries(sent)) {
        const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
        if (field?.written !== "turn") {
          issues.addIssue({ code: z.ZodIssueCode.custom, path: [name], message: `"${name}" is no field a turn writes; the turn fields are ${names}.` });
          continue;
        }
        parses.push(
          field.schema.safeParseAsync(value).then((parsed) => {
            if (!parsed.success) {
              issues.addIssue({ code: z.ZodIssueCode.custom, path: [name], message: parsed.error.issues.map((issue) => issue.message).join("; ") });
            }
          }),
        );
      }
      if (parses.length > 0) return Promise.all(parses).then(() => undefined);
    })
    .optional();
}

/**
 * Lets a door take the user's turn fields beside the message. Returns the
 * door's input extended with an optional `fields` (a strict input stays
 * strict), and `writing`, which wraps the door's block so the fields are
 * written ({@link writeSessionFields}) when the turn starts, before the block
 * reads the session, and are not handed to it. With no turn field declared,
 * the input and the block are returned as they are, so a door takes no
 * `fields`.
 *
 * @param inputSchema The door's own input, `{ message }` at least.
 * @param fields The app's session fields.
 */
export function doorFields<TShape extends z.ZodRawShape, TKeys extends z.UnknownKeysParam>(
  inputSchema: z.ZodObject<TShape, TKeys>,
  fields: SessionFields,
) {
  const sent = turnFieldsInput(fields);
  if (sent === undefined) return { inputSchema, writing: <TBlock extends BlockDefinition<any, any>>(block: TBlock): TBlock => block };
  const extended = inputSchema.extend({ fields: sent });
  // The action's input is the strict one, and checks the fields; past it, the blocks pass on what else the
  // door takes (`taskId`), and the fields as they were checked, which the write parses again.
  const passed = inputSchema.extend({ fields: z.record(z.unknown()).optional() }).passthrough();
  const write = handler({
    name: "write-turn-fields",
    inputSchema: passed,
    execute: async (input, ctx) => {
      const { fields: values, ...rest } = input as { fields?: Record<string, unknown> };
      if (values !== undefined && Object.keys(values).length > 0) await writeSessionFields(ctx, fields, values);
      return rest;
    },
  });
  return {
    inputSchema: extended,
    writing: <TBlock extends BlockDefinition<any, any>>(block: TBlock): TBlock =>
      sequencer({ name: `${block.name}-with-turn-fields`, inputSchema: passed }).step(write).step(block) as unknown as TBlock,
  };
}
