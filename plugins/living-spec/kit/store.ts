/** Where the spec lives: one record per user, shared by the screen and Spec Checker's tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, NO_SPEC, Refused, type Seen, type Spec } from "../ui/rules";
import { look, mustSay, projectFolder } from "./files";

const id = z.string().min(1).max(40);
const part = z.enum(["change", "check"]);
const says = z.enum(["yes", "no", "unsure"]);
const line = z.object({
  id,
  text: z.string(),
  leans: z.array(id),
  checks: z.array(z.object({ id, says, by: z.string(), at: z.number(), note: z.string(), path: z.string(), quote: z.string(), words: z.string(), leaned: z.record(z.string()), whileGone: z.boolean() })),
  job: z.object({ task: z.string(), part, words: z.string(), at: z.number(), asked: z.boolean() }).nullable(),
});
export const specSchema = z.object({ title: z.string(), lines: z.array(line), removed: z.array(z.object({ line, after: z.string() })), version: z.number() });

/** What the screens draw: the spec, and what the project's files say about its proofs right now. */
export const shownSchema = z.object({
  spec: specSchema,
  seen: z.object({
    checks: z.record(z.object({ holds: z.boolean(), missing: z.enum(["file", "text"]).optional(), changed: z.number().optional(), unread: z.boolean().optional() })),
    unreadable: z.string().optional(),
  }),
});
export type Shown = { readonly spec: Spec; readonly seen: Seen };

/** The edits the screen may send. Lengths and limits are the rules' to refuse, in words. Who and when are the server's to say. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("start"), title: z.string(), lines: z.array(z.object({ id, text: z.string() })).max(200) }),
  z.object({ do: z.literal("clear") }),
  z.object({ do: z.literal("retitle"), title: z.string(), from: z.string() }),
  z.object({ do: z.literal("add"), id, text: z.string(), after: z.string().max(40).optional() }),
  z.object({ do: z.literal("reword"), id, text: z.string(), from: z.string() }),
  z.object({ do: z.literal("remove"), id }),
  z.object({ do: z.literal("restore"), id }),
  z.object({ do: z.literal("lean"), id, on: id, is: z.boolean() }),
  z.object({ do: z.literal("check"), id, stamp: z.string(), says, note: z.string(), path: z.string(), quote: z.string() }),
  z.object({ do: z.literal("job"), id, part, task: z.string().min(1).max(200), words: z.string() }),
  z.object({ do: z.literal("asked"), task: z.string().min(1).max(200) }),
]);

export const resources = {
  livingSpec: defineResource({ ref: "living-spec/spec", scope: "user", flowIsolation: false, stateSchema: specSchema, default: NO_SPEC as z.infer<typeof specSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { livingSpec: { readonly state: Spec } }).livingSpec;

/** The user's spec as stored. */
export const readSpec = (ctx: BlockContext): Spec => refOf(ctx).state;
/** The user's spec, with what the project's files say about its proofs now. */
export async function readShown(ctx: BlockContext): Promise<Shown> {
  const spec = readSpec(ctx);
  return { spec, seen: await look(projectFolder(ctx), spec) };
}

/**
 * Make the edits `plan` asks for on the spec as it is now, in one step, all or none, as `by`.
 * A check that names a file is only kept when the file holds its text. A refusal comes back in words.
 */
export async function editSpec(ctx: BlockContext, by: string, plan: (now: Spec) => readonly Edit[]): Promise<Shown & { refused?: string }> {
  const root = projectFolder(ctx);
  let refused: string | undefined;
  try {
    // Spec Checker and the user can write at once, and the write alone gives up after three tries.
    await retryOnConflict(() =>
      updateStateWith(refOf(ctx) as never, (async (now: Spec) => {
        // Looked at again on every try, so the files are judged against the spec being changed.
        const edits = plan(now);
        const seen = await look(root, now);
        for (const edit of edits) if (edit.do === "check" && edit.path.trim() !== "") await mustSay(root, edit.path, edit.quote, edit.says === "yes");
        return { state: apply(now, edits, { by, at: Date.now(), seen }), result: undefined };
      }) as never),
    );
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    refused = error.message;
  }
  const after = await readShown(ctx);
  return refused === undefined ? after : { ...after, refused };
}
