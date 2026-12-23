/** Where the rooms live: one record per user, shared by the screen and the teammates' tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, apply, NO_ROOMS, Refused, type Rooms } from "../ui/rules";

const id = z.string().min(1).max(160);
const theory = z.object({ id, text: z.string(), by: z.string(), verdict: z.enum(["open", "out", "holds"]), why: z.string(), lead: z.string().optional(), ended: z.boolean() });
const entry = z.object({
  id: z.string(),
  at: z.number(),
  by: z.string(),
  kind: z.enum(["opened", "taken", "finding", "out", "holds", "back", "note", "cause", "closed", "reopened"]),
  text: z.string(),
  source: z.string(),
  theory: z.string().nullable(),
});
const room = z.object({
  id,
  broken: z.string(),
  desk: z.string(),
  own: z.boolean(),
  openedAt: z.number(),
  closedAt: z.number().nullable(),
  cause: z.string().nullable(),
  theories: z.array(theory),
  log: z.array(entry),
  fixed: z.string(),
  next: z.string(),
});
export const roomsSchema = z.object({ rooms: z.array(room), version: z.number() });

/** The acts the screen may send. What a teammate does goes through its tools. Lengths are the rules' to refuse, in words. */
export const actSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("open"), key: id, broken: z.string(), desk: id, own: z.literal(true) }),
  z.object({ do: z.literal("settle"), key: id, theory: id, verdict: z.literal("out"), why: z.string() }),
  z.object({ do: z.literal("back"), key: id, theory: id }),
  z.object({ do: z.literal("note"), key: id, text: z.string() }),
  z.object({ do: z.literal("cause"), key: id, theory: id }),
  z.object({ do: z.literal("close"), key: id }),
  z.object({ do: z.literal("reopen"), key: id }),
  z.object({ do: z.literal("write"), fixed: z.string().optional(), next: z.string().optional() }),
  z.object({ do: z.literal("remove") }),
]);

export const resources = {
  warRooms: defineResource({ scope: "user", flowIsolation: false, stateSchema: roomsSchema, default: NO_ROOMS as z.infer<typeof roomsSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { warRooms: { readonly state: Rooms } }).warRooms;

export const readRooms = (ctx: BlockContext): Rooms => refOf(ctx).state;

/** One act on one room. `by` when it isn't the author of the whole change. */
export type Planned = { readonly room: string; readonly act: Act; readonly by?: string };

/** Do what `plan` asks on the rooms as they are now, in one step, all or none. A refusal comes back in words. */
export async function change(ctx: BlockContext, by: string, plan: (now: Rooms) => readonly Planned[]): Promise<{ rooms: Rooms; refused?: string }> {
  // Three teammates start at the same moment, and on a busy machine one can lose more often than a write's own retries.
  const write = () => updateStateWith(refOf(ctx) as never, (now: Rooms) => {
    try {
      const at = Date.now();
      const rooms = plan(now).reduce((all, one) => apply(all, one.room, one.act, { by: one.by ?? by, at }), now);
      return { state: rooms, result: { rooms } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { rooms: now, refused: error.message } } as never;
    }
  });
  return (await retryOnConflict(write)) as { rooms: Rooms; refused?: string };
}
