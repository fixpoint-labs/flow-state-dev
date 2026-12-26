/** Where the rooms live: one record per user, shared by the screen and the teammates' tools. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, apply, LONGEST, NO_ROOMS, Refused, type Rooms } from "../ui/rules";

const id = z.string().min(1).max(160);
const theory = z.object({ id, text: z.string(), by: z.string(), verdict: z.enum(["open", "unlikely", "out", "holds"]), why: z.string(), how: z.string().optional(), lead: z.string().optional(), ended: z.boolean() });
const entry = z.object({
  id: z.string(),
  at: z.number(),
  by: z.string(),
  kind: z.enum(["opened", "taken", "finding", "unlikely", "out", "holds", "back", "again", "note", "pasted", "cause", "closed", "reopened"]),
  text: z.string(),
  source: z.string(),
  theory: z.string().nullable().default(null),
});
const room = z.object({
  id,
  broken: z.string(),
  desk: z.string(),
  openedAt: z.number(),
  closedAt: z.number().nullable().default(null),
  cause: z.string().nullable().default(null),
  theories: z.array(theory),
  log: z.array(entry),
  fixed: z.string(),
  next: z.string(),
});
export const roomsSchema = z.object({ rooms: z.array(room), version: z.number(), gone: z.array(z.string()).optional() });

/** The acts the screen may send. What a teammate does goes through its tools. Lengths are the rules' to refuse, in words. */
export const actSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("open"), key: id, broken: z.string(), desk: id }),
  z.object({ do: z.literal("settle"), key: id, theory: id, verdict: z.literal("out"), why: z.string() }),
  z.object({ do: z.literal("back"), key: id, theory: id }),
  z.object({ do: z.literal("again"), key: id, theory: id }),
  z.object({ do: z.literal("note"), key: id, text: z.string() }),
  z.object({ do: z.literal("paste"), key: id, text: z.string().max(LONGEST.pasted * 2) }),
  z.object({ do: z.literal("cause"), key: id, theory: id }),
  z.object({ do: z.literal("close"), key: id }),
  z.object({ do: z.literal("reopen"), key: id }),
  z.object({ do: z.literal("write"), fixed: z.string().optional(), next: z.string().optional() }),
  z.object({ do: z.literal("remove") }),
]);

export const resources = {
  warRooms: defineResource({ scope: "user", flowIsolation: false, stateSchema: roomsSchema, default: { ...NO_ROOMS } as z.infer<typeof roomsSchema> }),
  // What the user pasted, by its timeline entry's id. Apart from the rooms, which every screen reads every two seconds.
  warRoomPasted: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "war-room-pasted/*", stateSchema: z.object({ text: z.string() }) }),
} as const;

interface Pasted {
  getOptional(key: string): Promise<{ readonly state: { readonly text: string } } | undefined>;
  create(key: string, state: { text: string }, options: { replace: true }): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const held = (ctx: BlockContext) => ctx.resources as unknown as { warRooms: { readonly state: Rooms }; warRoomPasted: Pasted };
const refOf = (ctx: BlockContext) => held(ctx).warRooms;

/** The text behind a "pasted" entry of the user's rooms. */
export const readPastedText = async (ctx: BlockContext, entry: string): Promise<string | undefined> => (await held(ctx).warRoomPasted.getOptional(entry))?.state.text;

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

/** One act of the user's, with the text it brings or takes away. */
export async function changeByUser(ctx: BlockContext, room: string, act: Act): Promise<{ rooms: Rooms; refused?: string }> {
  const pasted = held(ctx).warRoomPasted;
  // The text first: an entry on the timeline always has its text.
  if (act.do === "paste" && act.text.length <= LONGEST.pasted) await pasted.create(act.key, { text: act.text }, { replace: true });
  const texts = act.do === "remove" ? (readRooms(ctx).rooms.find((one) => one.id === room)?.log.filter((entry) => entry.kind === "pasted").map((entry) => entry.id) ?? []) : [];
  const done = await change(ctx, "You", () => [{ room, act }]);
  if (act.do === "paste" && done.refused !== undefined && act.text.length <= LONGEST.pasted) await pasted.delete(act.key);
  if (done.refused === undefined) for (const key of texts) await pasted.delete(key);
  return done;
}
