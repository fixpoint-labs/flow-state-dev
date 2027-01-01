/** What the plugin keeps: which board the user connected, and how far its channel was read. */
import { z } from "zod";

/** Who Workstation is on the board: a profile of the user's own Vercel account. */
export const PROFILE = "workstation";

/** A channel's path, such as `dev` or `www/production`. */
export const channelSchema = z.string().trim().regex(/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)*$/, "A channel is lower-case letters, digits and dashes, such as workstation or www/production.").max(100);

const actorSchema = z.object({
  /** `vercel:user:<id>+workstation`. */
  actor: z.string(),
  /** The Vercel account behind it, which Vercel checked: `vercel:user:<id>`. */
  principal: z.string(),
  /** What others write to mention it: `ada/workstation`. */
  handle: z.string(),
});
export type Me = z.infer<typeof actorSchema>;

export const connectionSchema = z.object({
  team: z.object({ id: z.string(), name: z.string() }),
  /** A board's name, or null for the team's main one. */
  board: z.string().nullable(),
  channel: z.string(),
  /** Null until the board knows Workstation: a team's first post makes its board. */
  me: actorSchema.nullable(),
});
export type Connection = z.infer<typeof connectionSchema>;

/** How far the channel was read: the board's own cursor, the time of the newest message seen, and when it was read. */
const markSchema = z.object({ cursor: z.string().nullable(), at: z.number(), read: z.number() });

export const stateSchema = z.object({
  connection: connectionSchema.nullable().default(null),
  /** What the relay may do by itself when one of the user's own agents writes. False: pass it on, and wait for the user's word. */
  trustOwn: z.boolean().default(false),
  /** The marks of the last while, the oldest first. Reading starts at the oldest, so a message whose delivery was lost is offered again. */
  marks: z.array(markSchema).default([]),
  /** The threads Workstation wrote in, by their first message. Only a thread's latest replies are read, which may no longer show it. */
  ours: z.array(z.string()).default([]),
  checkedAt: z.number().nullable().default(null),
  problem: z.string().nullable().default(null),
});
export type State = z.infer<typeof stateSchema>;
export const EMPTY: State = stateSchema.parse({});
