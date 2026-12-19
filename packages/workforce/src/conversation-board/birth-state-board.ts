// FIX-2083; BP-031.
/**
 * The session whose board a worker session's tasks are on, read from the
 * session's birth state: for a turn that holds no claim.
 *
 * A claimed turn names its task's board through the board's own mixin
 * (`ctx.fns.<name>.task()`), from the row the claim gate verified. A turn that
 * holds no claim (a notice of a piece's ending, a steer, a message to a
 * waiting task) has no claim to read, so it reads what the session was born
 * with: a task session and a delegate's ongoing session name the conversation
 * they were opened for in their readonly `filingSessionId`; a session a routed
 * task targets by id (a workstream's) names the routing conversation in its
 * server-owned `routedFrom`, which the `onTaskReceived` entry writes when it starts such
 * a task. Server-set state only, either way, and a caller still reaches only
 * rows whose run link names this session. The state this reads, and this
 * helper with it, go when those birth records do.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { FILING_SESSION_STATE_KEY, ROUTED_FROM_STATE_KEY, TASK_ID_STATE_KEY } from "../workers/keys";
import { sessionIdOfFiling } from "./filing-session";

/**
 * The session whose conversation board this session's tasks are on: the
 * conversation it was opened for, else the conversation whose routed task it
 * last started. `undefined` in a session that works no conversation's task.
 */
export function boardSessionFromBirthState(ctx: Pick<BlockContext, "session">): string | undefined {
  const { state } = ctx.session;
  const filing = state[FILING_SESSION_STATE_KEY];
  if (typeof filing === "string") return sessionIdOfFiling(filing);
  const routedFrom = state[ROUTED_FROM_STATE_KEY];
  return typeof routedFrom === "string" ? routedFrom : undefined;
}

/**
 * The task a task session was opened for, as its board's hand-over named it
 * at birth: readonly, and refused at create on any other path, so no caller
 * sets it. The session is keyed by this task and its worker, and the gate
 * admits only the row whose run link names this session, so it is one task.
 */
export function sessionTaskOf(ctx: Pick<BlockContext, "session">): string | undefined {
  const taskId = ctx.session.state[TASK_ID_STATE_KEY];
  return typeof taskId === "string" && taskId.length > 0 ? taskId : undefined;
}
