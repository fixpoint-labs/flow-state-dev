// FIX-2086.
/**
 * How a running request takes a steer: a context entry re-read
 * before every model call. Nothing is stopped, no attempt is used, and
 * nothing settles.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { currentWorkerClaim } from "../task-board/flow-policy-wiring";
import { isTaskTurn } from "../task-board/task-turn";
import {
  ticketForClaim,
  type Task,
  type TaskClaimTicket,
  type TaskCollectionRef,
} from "../tasks";
import { readCommittedTask } from "../tasks/collection/read-committed";
import { shownSteer, steersTakenIn, untakenSteers, type ShownSteer } from "../tasks/steers";

export type { ShownSteer };

/** Who sent a steer, in a worker's words. */
function senderOf(from: ShownSteer["from"]): string {
  if (from === "board") return "the board";
  if (from === "service") return "outside this app";
  return from === "user" ? "the user" : "whoever assigned you the task";
}

// FIX-2133.
/** One steer's line: who sent it, and the question it answers when it answers one. */
function steerLine(steer: ShownSteer): string {
  const words = steer.message.split("\n").join("\n  ");
  // Outside words (FIX-2578): quoted, with their sender's handle, never as the user's own.
  if (steer.from === "service") return `- From ${steer.by ?? "a sender"} (${senderOf(steer.from)}), quoted: "${words}"`;
  if (steer.question === undefined) return `- From ${senderOf(steer.from)}: ${words}`;
  const question = steer.question.split("\n").join(" ");
  return steer.from === "board"
    ? `- From ${senderOf(steer.from)}, for your question "${question}": ${words}`
    : `- From ${senderOf(steer.from)}, answering "${question}": ${words}`;
}

/**
 * Steers as a worker reads them: a lead line, then each steer with its
 * sender, oldest first. Shared by the brief, the turn a late steer owes, the
 * context entry and a coding run's prompt, so a worker reads one shape.
 *
 * @param lead What the steers are, for this reader.
 */
export function renderSteers(steers: readonly ShownSteer[], lead: string): string {
  return [lead, ...steers.map(steerLine)].join("\n");
}

// FIX-2086; FIX-2574.
/**
 * Show steers a request just took as lines in its session, each from its
 * sender. A person's (sent from a screen, or a review's request for
 * changes) is a `user` line with their words alone, as if typed there;
 * the filer's or the board's says who sent it, under the name `filer` or
 * `board`. A screen draws those by that name and drops the *Message from …:*
 * lead (the UI registry's `workforce-lines`, `steerSenderOf`), so keep the
 * lead's words in step with it. A line typed in the
 * session (`line:` keyed) is there already, as the person's own, and so is a
 * delivered message's (`"service"`), as its sender's. Call it once
 * per take, with only the steers that take newly took.
 *
 * A person's line goes through the context's stored emitter, the one that
 * writes a `user` line; a hand-built context without one shows it through
 * `emit.message`. Never rejects: a line that fails to land is a line not
 * shown, never a steer lost.
 */
export async function showTakenSteers(
  ctx: Pick<BlockContext, "emit" | "_emitMessageAwaited">,
  steers: ReadonlyArray<{ readonly id: string; readonly message: string; readonly from: "filer" | "user" | "board" | "service"; readonly by?: string }>
): Promise<void> {
  for (const steer of steers) {
    if (steer.id.startsWith("line:")) continue;
    // A delivered message (FIX-2578) landed in the session as itself when it was delivered.
    if (steer.from === "service") continue;
    if (steer.from === "user") {
      const agentName = steer.by ?? "user";
      // Display only, like the plain emitter: a failed line never undoes the
      // take that already wrote the row, or what the caller still does with it.
      if (ctx._emitMessageAwaited !== undefined) await ctx._emitMessageAwaited(steer.message, { role: "user", agentName }).catch(() => undefined);
      else ctx.emit.message(steer.message, { agentName });
      continue;
    }
    const sender = steer.from === "filer" ? "the task's filer" : "the board";
    ctx.emit.message(`Message from ${sender}: ${steer.message}`, { agentName: steer.from });
  }
}

/** The lead the context entry shows a running request's steers under. */
export const STEERED_WHILE_RUNNING =
  "While you were working on this task, you were sent the messages below about it. They change what to do from " +
  "here: carry on from where you are, following them.";

/** The row a running request holds, and the ticket that proves it. */
export interface RunningTask {
  readonly claim: TaskClaimTicket;
  readonly ledger: TaskCollectionRef;
  readonly row: Task;
}

/**
 * The task the running request works, on the ledger `resolve` answers, or
 * `undefined` when it works none there. Server-set state only: the claim the
 * gate or an admission stamped, else the in-progress row whose run link names
 * this session and this request. An inline plan step runs inside its task's
 * request, so it reads that task's steers.
 */
export async function runningTaskOf(
  resolve: (ctx: BlockContext) => Promise<TaskCollectionRef | undefined>,
  ctx: BlockContext
): Promise<RunningTask | undefined> {
  if (!isTaskTurn(ctx)) return undefined;
  const ledger = await resolve(ctx);
  if (ledger === undefined) return undefined;
  const stamped = currentWorkerClaim(ctx);
  if (stamped !== undefined && stamped.collectionId === ledger.collectionId && stamped.session === ledger.session) {
    const row = ledger.get(stamped.taskId);
    return row === undefined ? undefined : { claim: stamped, ledger, row };
  }
  const sessionId = ctx.session?.identity?.id;
  const requestId = ctx.request?.identity?.id;
  if (sessionId === undefined || requestId === undefined) return undefined;
  const row = ledger
    .list({ status: "in_progress" })
    .find((task) => task.run?.sessionId === sessionId && task.run.requestId === requestId && task.run.attempt === task.attempts);
  return row === undefined ? undefined : { claim: ticketForClaim(ledger.collectionId, row, ledger.session), ledger, row };
}

/**
 * Take the steers no request of `running`'s attempt has taken, in the read
 * named `takenIn`, by request `requestId` (the one a stop of it gives them
 * back for), and answer every steer this attempt took in that read
 * (a re-run of the read after a crash reads them again). The claim's steers
 * are already in the brief, and a late steer's turn carries its own. Empty
 * when the board takes no steers or its claim moved on. With `show`, the
 * steers this read newly took are shown in its session ({@link showTakenSteers}).
 */
export async function takeRunningSteers(
  running: RunningTask,
  takenIn: string,
  requestId: string,
  show?: Pick<BlockContext, "emit" | "_emitMessageAwaited">
): Promise<ShownSteer[]> {
  const { ledger, claim, row } = running;
  if (ledger.takeSteers === undefined || row.status !== "in_progress") return [];
  // Nothing new as stored (a steer is another request's write, so the row
  // this request first read can't say): a read, no write. A steer that lands
  // after it is taken before the next model call, or by the gate's check.
  const stored = (await readCommittedTask(ledger, row.id)) ?? row;
  if (untakenSteers(stored).length === 0) return steersTakenIn(stored, takenIn).map((steer) => shownSteer(stored, steer));
  const outcome = await ledger.takeSteers(row.id, { claim, takenIn, requestId });
  if (outcome.outcome === "declined") return [];
  const now = ledger.get(row.id);
  if (now === undefined) return [];
  // Shown once: only the steers this write took, as it says. A read under the
  // same name that ran beside it, or again, took none.
  if (show !== undefined) await showTakenSteers(show, (now.steers ?? []).filter((steer) => outcome.taken?.includes(steer.id) === true));
  return steersTakenIn(now, takenIn).map((steer) => shownSteer(now, steer));
}

/** {@link createSteerContext}'s options: where it reads the row the request holds. */
export interface SteerContextOptions {
  // BP-031.
  /**
   * The ledger the running request's task is on, read from server-set state
   * (the session's birth fields, say), never from input.
   */
  readonly resolve: (ctx: BlockContext) => Promise<TaskCollectionRef | undefined>;
}

/**
 * The context entry a worker's model takes steers through: a function-form
 * entry, so the generator re-runs it before every model call. `null` when the
 * request works no task or has taken none.
 */
export function createSteerContext(options: SteerContextOptions) {
  return async (_input: unknown, ctx: BlockContext): Promise<string | null> => {
    const running = await runningTaskOf(options.resolve, ctx);
    const requestId = ctx.request?.identity?.id;
    if (running === undefined || requestId === undefined) return null;
    const steers = await takeRunningSteers(running, `step:${requestId}`, requestId, ctx);
    return steers.length === 0 ? null : renderSteers(steers, STEERED_WHILE_RUNNING);
  };
}
