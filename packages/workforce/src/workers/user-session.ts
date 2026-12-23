// FIX-3349.
/**
 * `userSession`: how apps offer a worker to its user by default. It is a
 * default for the screen and nothing more: no code that opens a session or
 * takes a message reads it, and no worker flow is handed it. A leaf, so the
 * installation's checks and the roster view share it.
 */
import { z } from "zod";
import { messageHearingOf } from "../messages/received-mark";

/**
 * How apps offer a worker by default. `ongoing`: one long-lived session.
 * `as-needed`, the same as leaving it out: a session for each piece of work. `none`: it is left out, since
 * its work comes by task, routine or message.
 */
export const userSessionSchema = z.enum(["ongoing", "as-needed", "none"]);

/** How apps offer a worker by default; see {@link userSessionSchema}. */
type UserSession = z.infer<typeof userSessionSchema>;

/** Whether `flow` answers only inside a task (a coder's), so a conversation with its worker can't answer. */
const taskSessionsOnly = (flow: unknown): boolean => messageHearingOf(flow) === "task-sessions";

/** The one answer for a worker: `none` on a flow that answers only inside a task, else `declared`, else `as-needed`. */
export function userSessionOf(flow: unknown, declared: unknown): UserSession {
  if (taskSessionsOnly(flow)) return "none";
  const own = userSessionSchema.safeParse(declared);
  return own.success ? own.data : "as-needed";
}

/** Why a worker on `flow` can't say `declared`, or `undefined`. No flow is handed the setting, so nothing else checks its value. */
export function userSessionProblem(flow: unknown, declared: unknown): string | undefined {
  if (declared === undefined) return undefined;
  if (!userSessionSchema.safeParse(declared).success) {
    return `"userSession" says ${JSON.stringify(declared)}. Say ${userSessionSchema.options.map((value) => `"${value}"`).join(", ")}, or leave it out for "as-needed"`;
  }
  if (declared === "none" || !taskSessionsOnly(flow)) return undefined;
  return `"userSession" says "${String(declared)}", but this worker's flow answers only inside a task, so it is always "none". Leave the setting out`;
}
