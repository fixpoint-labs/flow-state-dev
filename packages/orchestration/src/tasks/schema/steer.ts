/**
 * The steer record on a task: its schema and the most a task
 * takes. A leaf, so the task schema and the hold predicates read it without
 * importing the steer writes (`../steers`), which read the holds.
 */
import { z } from "zod";

/** The most steers one task takes; the next is refused, naming the limit. */
export const MAX_STEERS = 20;

// FIX-2994.
/** The most characters a steer grows to as later words join it; past this the next takes a place of its own. */
export const MAX_JOINED_STEER_CHARS = 8_000;

/**
 * One steer on a task. Server-written by the `steer` verb, never by a patch;
 * each field but the take marks is written once.
 */
export const taskSteerSchema = z.object({
  /** Unique on its task. A replay that names the same key adds nothing. */
  id: z.string(),
  /** The words, as sent. */
  message: z.string(),
  /**
   * Who sent it: `"filer"`, the filer's model through its `updateTask` tool;
   * `"user"`, a person, from a screen or a line typed in the task's session;
   * `"board"`, the board itself, closing a question at a deadline a host set
   * with "no answer came"; `"service"`, words from outside the
   * app, a message delivered to the task's session answering its external
   * wait, its sender in `by`. Server-written, never input.
   */
  from: z.enum(["filer", "user", "board", "service"]),
  /** The user who sent it, when a person did and their id is known; a `"service"` steer's sender. */
  by: z.string().optional(),
  /** When it was kept, in epoch ms. */
  at: z.number(),
  /**
   * The own hold this steer answers: its id. An own hold is open
   * while no steer carries its id. **Absent** on a steer that answers nothing.
   */
  answers: z.string().optional(),
  /** The attempt that last took it. **Absent** until one has. */
  takenBy: z.number().int().optional(),
  /**
   * The read that took it in that attempt (`takeSteers`). **Absent** when the
   * claim took it, as part of the brief.
   */
  takenIn: z.string().optional(),
  /**
   * The request whose read took it in that attempt: what a stopped request
   * matches to give its steers back. **Absent** when the claim took it.
   */
  takenFor: z.string().optional(),
  // FIX-2994.
  /**
   * The keys of the later words from the same sender that joined this steer
   * before a turn took it, so each is added once. **Absent** when none did.
   */
  joined: z.array(z.string()).optional(),
});

/** One steer on a task. */
export type TaskSteer = z.infer<typeof taskSteerSchema>;

/** Whether the words sent under `key` are among `steers`, as a steer or joined to one. */
export function hasSteer(steers: readonly Pick<TaskSteer, "id" | "joined">[] | undefined, key: string): boolean {
  return (steers ?? []).some((steer) => steer.id === key || steer.joined?.includes(key) === true);
}
