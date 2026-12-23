/**
 * Session fields an app declares on its worker sessions (the workforce kit's
 * `sessionFields` slot, held by the installation): a schema each, by name,
 * written only by the server.
 *
 * Each field joins every worker session's state schema, its `serverOwned`
 * list (a create that seeds it is refused with a 400 naming it) and what the
 * client reads of the session. A field named like one workforce keeps is
 * refused: the app would overwrite a key workforce writes.
 *
 * A field is written once, at open, on a user's own conversation only, by its
 * own user, through {@link setSessionFieldsAction}; it is read-only after. A
 * hand-over carries it: a task's session (and a delegate's ongoing one) is
 * born with its filer's value, as `filingProjectId` is, however many hops
 * down.
 *
 * Every field is visible to the session's browser. Never put a secret here.
 */
import { handler } from "@flow-state-dev/core";
import { isZodSchema, withOutcome } from "@flow-state-dev/core/helpers";
import type { BlockContext, SessionConfig } from "@flow-state-dev/core/types";
import { z, type AnyZodObject, type ZodTypeAny } from "zod";
import { linkedSessionOf } from "../project-work/work-project";
import { WORKER_ID_STATE_KEY } from "./keys";

/** One session field: the schema its value parses with. */
export interface SessionField {
  readonly schema: ZodTypeAny;
}

/** The app's session fields, by name. */
export type SessionFields = Readonly<Record<string, SessionField>>;

/** A `sessionFields` slot entry, checked when the kit installs. */
export const sessionFieldSchema = z
  .object({
    schema: z.custom<ZodTypeAny>(isZodSchema, { message: "a session field's `schema` is a zod schema" }),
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
  return {
    ...session,
    stateSchema: z.object({ ...schema.shape, ...declared }) as never,
    serverOwned: [...(session.serverOwned ?? []), ...names],
    client: { ...session.client, expose: [...(session.client?.expose ?? []), ...names] },
  };
}

/** The app's fields `state` holds, for a hand-over to carry down. */
export function carriedSessionFields(fields: SessionFields, state: unknown): Record<string, unknown> {
  const held = (state ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(fields).flatMap((name) => (held[name] === undefined ? [] : [[name, held[name]]])),
  );
}

function refuse(message: string): never {
  throw new Error(`Refused: ${message}`);
}

/**
 * Write `values` on the session `ctx` runs in. It admits only the session's own user, on their own conversation
 * (never a task's or a delegate's session), declared fields, each not yet set, with
 * a value its schema parses, in one versioned write. A refusal throws with its
 * reason and writes nothing.
 *
 * @returns What was written, as each schema parsed it.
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
    if (state[name] !== undefined) refuse(`"${name}" is set when the session opens, and it already has one.`);
    const parsed = await field.schema.safeParseAsync(values[name]);
    if (!parsed.success) refuse(`"${name}": ${parsed.error.issues.map((issue) => issue.message).join("; ")}.`);
    written[name] = parsed.data;
  }
  // The absence check and the write are one versioned write, rerun on a conflict against the
  // stored state: of two opens that race, the second finds the first's value and is refused.
  const taken = await withOutcome<Readonly<Record<string, unknown>>, Record<string, unknown>, string | undefined>(ctx.session.atomicState, (current) => {
    const existing = names.find((name) => current[name] !== undefined);
    return existing !== undefined ? { state: {}, result: existing } : { state: written, result: undefined };
  });
  if (taken !== undefined) refuse(`"${taken}" is set when the session opens, and it already has one.`);
  return written;
}

/**
 * What {@link setSessionFieldsAction} takes: the fields to write, by name,
 * and the worker the caller means the session to run, which it must.
 */
const setSessionFieldsInputSchema = z.object({ fields: z.record(z.unknown()), worker: z.string().min(1).optional() }).strict();

/**
 * The action that writes the app's session fields on the user's own
 * conversation it runs in, at open. {@link writeSessionFields}'s rule, on a session that runs the worker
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
