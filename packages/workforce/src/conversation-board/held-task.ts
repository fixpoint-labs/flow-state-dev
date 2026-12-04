/**
 * The conversation-board row the running request holds, found by the run link
 * the claim gate wrote on it. Read by splitting (which task a filed piece
 * belongs to), by the project lookup (what project the task names), and by
 * the app's server session fields (what the task's filer held).
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Task, TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { boardSessionFromBirthState, sessionTaskOf } from "./birth-state-board";
import { FILED_PROJECT, FILED_SERVER_FIELDS } from "./board-entries";
import type { SessionFields } from "../workers/session-fields";
import { filingProjectOf } from "./filing-session";
import { conversationLedgerAt } from "./ledger";
import { planLedgerAt } from "./plan";
import { currentWorkerClaim } from "@flow-state-dev/orchestration/task-board";

// FIX-2077; FIX-2083.
/**
 * The task on the board above that the running request holds: the row whose
 * run link names this request (the gate wrote it, fenced by the ticket it
 * minted, before the turn ran), or, in a request admitted for a waiting task
 * (a notice of its piece's ending), the row whose claim it holds. A
 * session runs one task at a time (a task session its task and follow-ups,
 * a delegate's ongoing session or a workstream's its routed tasks), so this is the
 * one running now. None in a request that holds no task.
 */
export async function claimedTask(ctx: BlockContext): Promise<{ ref: TaskCollectionRef; row: Task; session: string } | undefined> {
  const session = boardSessionFromBirthState(ctx);
  if (session === undefined) return undefined;
  const requestId = (ctx as { request?: { identity?: { id?: string } } }).request?.identity?.id;
  if (requestId === undefined) return undefined;
  const ref = await conversationLedgerAt(ctx, session);
  const claimed = currentWorkerClaim(ctx);
  const row = ref
    ?.list({ status: "in_progress" })
    .find((task) => task.run?.requestId === requestId || (claimed?.collectionId === ref.collectionId && claimed.taskId === task.id));
  return ref === undefined || row === undefined ? undefined : { ref, row, session };
}

// FIX-2129; FIX-2083.
/**
 * The task a piece filed now in the running session is a piece of: the task
 * this request holds (its turn, or a turn a piece's ending woke, filed it);
 * else the row whose run link names this request, whatever its status, so a
 * run that goes on after its task was cancelled (one the cancel resumed from
 * a wait for a user) files under that task and is refused; else a
 * task session's own task. The run link comes first because the session's
 * state can name another row: a follow-up runs in its root's session, which
 * names the root, and a delegate's ongoing session names none. A
 * turn there that works no task files plain tasks.
 */
export async function pieceOwnerOf(ctx: BlockContext): Promise<string | undefined> {
  return (await claimedTask(ctx))?.row.id ?? (await linkedTaskOf(ctx)) ?? sessionTaskOf(ctx);
}

/** The row on the board above whose run link names the running request, in any status. */
async function linkedTaskOf(ctx: BlockContext): Promise<string | undefined> {
  const session = boardSessionFromBirthState(ctx);
  const requestId = (ctx as { request?: { identity?: { id?: string } } }).request?.identity?.id;
  if (session === undefined || requestId === undefined) return undefined;
  const ref = await conversationLedgerAt(ctx, session);
  return ref?.list().find((task) => task.run?.requestId === requestId)?.id;
}

// FIX-2161.
/**
 * The project a task was stamped with when it was filed, in
 * `projectRef` form: `undefined` for a row filed with no project, and for a
 * row filed before rows carried the stamp (see {@link isStamped}).
 */
export function filedProjectOf(row: Pick<Task, "metadata"> | undefined): string | undefined {
  const stamp = row?.metadata?.[FILED_PROJECT];
  return typeof stamp === "string" ? stamp : undefined;
}

// BP-030.
/** Whether a task carries the project stamp, even an empty one: one filed before rows carried it doesn't. */
export function isStamped(row: Pick<Task, "metadata"> | undefined): boolean {
  return row?.metadata != null && Object.hasOwn(row.metadata, FILED_PROJECT);
}

/**
 * The value of the app's `written: "server"` session field `name` for work
 * filed now in `ctx`'s session: the session's own, which only the app's code
 * writes, else the one stamped on the task this request works
 * ({@link pieceOwnerOf}) when it was filed. Never a session's birth state: an
 * ongoing session works tasks from several filers. `undefined` for none.
 */
export async function serverFieldOf(ctx: BlockContext, name: string): Promise<unknown> {
  const own = ctx.session.state[name];
  if (own !== undefined) return own;
  const session = boardSessionFromBirthState(ctx);
  const owner = await pieceOwnerOf(ctx);
  if (session === undefined || owner === undefined) return undefined;
  // The task is on the board above, or, for a step in a session of its own, on that board's plan.
  const task = (await conversationLedgerAt(ctx, session))?.get(owner) ?? (await planLedgerAt(ctx, session))?.get(owner);
  const stamp = task?.metadata?.[FILED_SERVER_FIELDS];
  return typeof stamp === "object" && stamp !== null ? (stamp as Record<string, unknown>)[name] : undefined;
}

/** The stamp of `fields`' server fields a task filed now in `ctx`'s session carries; empty when it has none. */
export async function serverFieldsStamp(ctx: BlockContext, fields: SessionFields): Promise<Record<string, unknown>> {
  const values: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(fields)) {
    if (field.written !== "server") continue;
    const value = await serverFieldOf(ctx, name);
    if (value !== undefined) values[name] = value;
  }
  return Object.keys(values).length === 0 ? {} : { [FILED_SERVER_FIELDS]: values };
}

/**
 * The project a task filed now in the running session is stamped with: the
 * session's own (`filingProjectOf`), else, in a delegate's ongoing session,
 * which has none of its own, the stamp on the task this request holds, so a
 * piece filed there carries its project on. `null` for none.
 */
export async function filingProjectStampOf(ctx: BlockContext): Promise<string | null> {
  return filingProjectOf(ctx.session.state) ?? filedProjectOf((await claimedTask(ctx))?.row) ?? null;
}
