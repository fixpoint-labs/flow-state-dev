/**
 * Waiting on a task: a request waits on a task already filed until it ends or its deadline
 * passes. Used by `getTask({ id, wait: true })` and by a plan board's drain waiting on a row it
 * handed over. Both:
 *
 * 1. Pass the checks, each before anything is written and naming its rule: the host can hold a
 *    wait; the deadline is in bounds; this session filed the task (server-written filer); its
 *    result doesn't go to the conversation; it isn't a step a drain waits on; one wait per model
 *    step; the chain stays within `MAX_WAIT_DEPTH`. A task already ended returns at once and its
 *    notice is dropped (unless `onTaskSettled` already took it: then the answer says so).
 * 2. Take the row's wait slot in one conditional write (`markWait`).
 * 3. Park on the wait gate; the engine keeps its deadline as a wake.
 * 4. Resume once, with the ending, or at the deadline with the task still running. The deadline
 *    cancels nothing: the slot lapses, and an ending while this request still runs is held for
 *    its next read. Otherwise the ending goes to the filer's `onTaskSettled` once (`releaseWait`),
 *    at a park, at the request's end, or by the filer's next pass (`releaseEndedWaits`).
 *
 * A person stopping a waiting request cancels the task it waited on. A request whose own task is
 * cancelled while it waits ends at its resume with no further model call.
 *
 * {@link checkWait} runs the checks alone (a drain checks before handing a row over);
 * {@link deliverHeldEnding} delivers a held ending on read; {@link payOwedResumes} is the waker
 * the filer's pass runs.
 */
import { owesUserResume, payOwedUserResume } from "./user-stop";
import {
  requestHostOf,
  canHoldWait,
  MAX_WAIT_DEPTH,
  parkOnWait,
  recordedWaitOutcome,
  requireRequestHost,
  onRequestEnded,
  logicalBlockIdOf,
  parseBlockInstanceId
} from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WaitGateBinding, WaitOutcome, TaskAddress } from "@flow-state-dev/core/internal";
import { IllegalTaskTransitionError, isTerminalStatus } from "../schema/task-status";
import type { Task } from "../schema/task";
import type { TaskCollectionRef } from "../collection/types";
import type { TaskClaimTicket } from "../claim-ticket";
import { resolveResourceCollection } from "../collection/resolve-resource-collection";
import { getOrCreateTaskCollection } from "../collection/get-or-create";
import { deliveredByWait, holdsAnEnding, LAPSED_SLOT_CHECK_CAP_MS, LAPSED_SLOT_CHECK_MS, noticeTakenByAnother } from "../notice/task-notice";
// By path, not through the task-board barrel, which imports this module.
import { currentWorkerClaim } from "../../task-board/flow-policy-wiring";
import { hasEnded, requestStates } from "./request-states";
import { admittedTaskOf } from "../../task-board/task-request";
import { TASK_SESSION_TASK_KEY } from "../../task-board/task-turn";
import { taskTitle } from "../derived-title";

/**
 * The stem of a waiting request's gate (board and row); each wait adds a nonce after `#`. Read a
 * row's gate from `row.wait.gateId`, never rebuild it.
 */
export function waitGateId(collectionId: string, taskId: string): string {
  return `wait:${collectionId}:${taskId}`;
}

/** Whether the running request's host can hold a wait: core's check, re-exported where the board's wait lives. */
export { canHoldWait };

/**
 * The tool call this block runs as: its logical id (`ctx.idempotencyKey`, stable across
 * attempts and replays, or derived from the block identity to the same value) and its step key.
 * A block a tool runs inside it (a tool that is a sequencer) answers its tool call's.
 */
export function toolCallOf(ctx: BlockContext): { logicalId: string; stepKey: string } | undefined {
  const instanceId = ctx._blockIdentity?.blockInstanceId;
  const parsed = instanceId === undefined ? undefined : parseBlockInstanceId(instanceId);
  const ownId = logicalBlockIdOf(ctx);
  // No identity that parses: not a tool call this can key, and the caller refuses the wait.
  if (parsed === undefined || ownId === undefined) return undefined;
  // A generator's tool runs at `<generator>/tool[<name>][<step>%3A<call>]`; calls in one step share
  // it. What the tool runs inside it follows that segment. Anything else is its own step.
  const match = /^(.*)\/(tool\[[^\]]*\]\[(\d+)%3A[^\]]*\])(\/.*)?$/.exec(parsed.path);
  if (match === null) return { logicalId: ownId, stepKey: ownId };
  const logicalId = match[4] === undefined ? ownId : `${parsed.requestId}:${match[1]}/${match[2]}`;
  return { logicalId, stepKey: `${parsed.requestId}:${match[1]}:${match[3]}` };
}

/** Why a wait was refused, before anything was written. A model reads the message. */
export type TaskWaitRefusal =
  /** The host can't hold a wait: no durable execution, no wakes, or no sweeper. */
  | "wait_unavailable"
  /** The deadline is outside the host's bounds. It is never clamped. */
  | "wait_deadline_out_of_range"
  /** This session didn't file the task, or the row names no filer (filed by an older version). */
  | "wait_not_filer"
  /** The task's result goes to the conversation, which hears it when it ends. */
  | "wait_on_conversation_result"
  /** This model step already waits on something. */
  | "wait_already_pending"
  /** Another request already waits on this task. */
  | "wait_taken"
  /** A plan's drain handed this task over and waits on it, holding its slot or lapsed at a deadline. */
  | "wait_on_plan_step"
  /** The chain of waits this one would join holds `MAX_WAIT_DEPTH` already. */
  | "wait_too_deep";

/** What {@link waitOnTask} came to. */
export type TaskWaitResult =
  /**
   * The task once ended (`ended: true`) or at the deadline (`ended: false`). With
   * `arrivesAsNotice`, the filer's `onTaskSettled` already took the ending's notice, so the caller
   * answers {@link arrivesAsNoticeAnswer}.
   */
  | {
      readonly ok: true;
      readonly task: Task;
      readonly ended: boolean;
      readonly arrivesAsNotice?: true;
      /** This answer is the filer's one hearing of the ending, in place of its notice. */
      readonly delivered?: true;
    }
  | { readonly ok: false; readonly error: TaskWaitRefusal; readonly message: string }
  /** The request is over (a person stopped it, or its own task was cancelled); nothing reads this. */
  | { readonly ok: false; readonly error: "wait_ended_the_request"; readonly message: string };

/** How one wait is made. */
export interface WaitOnTaskOptions {
  /** How long to wait, in ms from the call. The host's default when unset. */
  readonly deadlineMs?: number;
  /**
   * What this wait is recorded under (`runOnce`), the same on every replay: a tool call's logical
   * id, or the row, attempt and round for a drain.
   */
  readonly key: string;
  /** The model step this wait belongs to (one wait per step); omitted for a drain. */
  readonly step?: string;
  /**
   * At the deadline, take the slot again and keep waiting (a drain never moves past a running
   * row). Each round counts the chain again, unless `ownBoard`.
   */
  readonly waitAgain?: boolean;
  /** Shown wherever the parked request is listed. */
  readonly message?: string;
  /**
   * The board's own drain, waiting on a row it handed over: no filer check, and the request's own
   * row is the task it works, never the row the drain claimed.
   */
  readonly ownBoard?: true;
}

/** A wait that passed its checks ({@link checkWait}): hand it to {@link waitOnTask} to make it. */
export interface CheckedWait {
  readonly taskId: string;
  readonly key: string;
  readonly row: Task;
  readonly deadlineMs: number;
  readonly binding: TaskAddress;
  readonly own: TaskAddress | undefined;
}

/**
 * Run a wait's checks without waiting. Depth and own row are recorded under `options.key`, so a
 * replay decides the same way.
 */
export async function checkWait(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  taskId: string,
  options: WaitOnTaskOptions
): Promise<Extract<TaskWaitResult, { ok: false }> | CheckedWait> {
  return check(ctx, collection, taskId, options);
}

/**
 * Wait on `taskId` until it ends or the deadline passes (see the module header). Must run as a
 * block with a stable identity on a durable host.
 *
 * @param checked {@link checkWait}'s result for this task and key, so the checks don't run again.
 */
export async function waitOnTask(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  taskId: string,
  options: WaitOnTaskOptions,
  checked?: CheckedWait
): Promise<TaskWaitResult> {
  if (checked !== undefined && (checked.taskId !== taskId || checked.key !== options.key)) {
    throw new Error(`[tasks] the checked wait is on task "${checked.taskId}" under "${checked.key}", not this one`);
  }
  // A run after a park: the slots this request lapsed before it are released at its end again.
  rearmLapsed(ctx);
  const passed = checked ?? (await check(ctx, collection, taskId, options));
  if ("ok" in passed) return passed;
  return waitChecked(ctx, collection, taskId, options, passed);
}

async function check(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  taskId: string,
  options: WaitOnTaskOptions
): Promise<Extract<TaskWaitResult, { ok: false }> | CheckedWait> {
  // What the task says first: the most specific refusal names the rule. A finished task a
  // durable board hasn't read is read by id.
  await collection.load?.([taskId]);
  const row = collection.get(taskId);
  if (row === undefined) throw new Error(`[tasks] task "${taskId}" not found`);
  const filer = collection.filerOf?.(row) ?? row.filer?.sessionId;
  if (options.ownBoard !== true && (filer === undefined || filer !== ctx.session.identity.id)) {
    return refused(
      "wait_not_filer",
      `task "${taskId}" wasn't filed by this session, so this session can't wait on it: only the session that ` +
        "filed a task hears its ending. Nothing was written."
    );
  }
  if (row.resultTo === "conversation") {
    return refused(
      "wait_on_conversation_result",
      `task "${taskId}"'s result goes to the conversation, so no request waits on it: the conversation hears it ` +
        "when it ends. Nothing was written."
    );
  }
  // A step a drain handed over and waits on, read off the slot (kept while lapsed): taking it would
  // leave the drain nothing to wait with.
  if (options.ownBoard !== true && row.wait?.drain === true && !isTerminalStatus(row.status)) {
    return refused(
      "wait_on_plan_step",
      `task "${taskId}" is a step of a plan, and the plan's own run waits on it: a task has one waiter at a ` +
        "time. Don't wait on the step; wait on the plan instead, which goes on once this step ends. Nothing was written."
    );
  }

  const unavailable =
    "waiting on a task needs durable execution, a store that keeps wakes, a durability sweeper that resumes waits " +
    "at their deadline, and a board that keeps the wait. Durable execution is on by default wherever stores " +
    "persist (`durable: false` turns it off), and the sweeper runs only in a process that serves a router " +
    "(`fsdev dev`, `fsdev serve`, a self-hosted server), not in `fsdev run`. Nothing was written.";
  if (
    collection.markWait === undefined ||
    collection.lapseWait === undefined ||
    collection.releaseWait === undefined ||
    collection.clearResumeOwed === undefined
  ) {
    return refused("wait_unavailable", unavailable);
  }
  const binding = { board: collection.collectionId, taskId };
  // Read once and recorded: a resumed request may no longer hold what it was admitted with here.
  const own =
    ctx.runOnce === undefined
      ? undefined
      : ((await ctx.runOnce(`fsd.wait.own:${options.key}`, async () => ownTaskAddressFromContext(ctx, options.ownBoard === true) ?? null)) ??
        undefined);
  const waitable = await checkWaitable(ctx, {
    key: options.key,
    ...(options.deadlineMs === undefined ? {} : { deadlineMs: options.deadlineMs }),
    ...(options.step === undefined ? {} : { step: options.step }),
    binding,
    ...(own === undefined ? {} : { own }),
    unavailable
  });
  if (!waitable.ok) return waitable;
  const { deadlineMs } = waitable;
  return { taskId, key: options.key, row, deadlineMs, binding, own };
}

/** Why a wait was refused by the checks every wait makes ({@link checkWaitable}). */
export type WaitableRefusal = Extract<TaskWaitRefusal, "wait_unavailable" | "wait_deadline_out_of_range" | "wait_too_deep" | "wait_already_pending">;

/** What {@link checkWaitable} checks a wait against. */
export interface WaitableOptions {
  /** What the wait is recorded under with the request: its depth is decided once under it. */
  readonly key: string;
  /** How long to wait, in ms from the call. The host's default when unset. */
  readonly deadlineMs?: number;
  /** The model step the wait belongs to: one wait per step. Omitted for a wait that is no model's tool call. */
  readonly step?: string;
  /** What the wait would park on, for the depth of its chain. */
  readonly binding?: WaitGateBinding;
  /** The request's own wait row, for the depth of its chain. */
  readonly own?: TaskAddress;
  /** What `wait_unavailable` says: the waiter names what it needs. */
  readonly unavailable: string;
}

/**
 * The checks every wait makes before writing: the host can hold a wait; the deadline is in bounds
 * (never clamped); the chain stays within {@link MAX_WAIT_DEPTH}; one wait per model step,
 * claimed last so a depth refusal doesn't hold it. Recorded with the request for replays.
 */
export async function checkWaitable(
  ctx: BlockContext,
  options: WaitableOptions
): Promise<{ readonly ok: false; readonly error: WaitableRefusal; readonly message: string } | { readonly ok: true; readonly deadlineMs: number }> {
  const waits = requestHostOf(ctx)?.waits;
  if (waits === undefined || !canHoldWait(ctx) || ctx.runOnce === undefined || ctx.suspend === undefined) {
    return { ok: false, error: "wait_unavailable", message: options.unavailable };
  }
  const { minMs, maxMs, defaultMs } = waits.deadlines;
  const deadlineMs = options.deadlineMs ?? defaultMs;
  if (!Number.isFinite(deadlineMs) || deadlineMs < minMs || deadlineMs > maxMs) {
    return {
      ok: false,
      error: "wait_deadline_out_of_range",
      message: `deadline must be from ${minMs} to ${maxMs} ms; ${deadlineMs} is outside it. Nothing was written.`
    };
  }
  const tooDeep = await depthRefusal(ctx, `fsd.wait.depth:${options.key}`, options.binding, options.own);
  if (tooDeep !== undefined) return { ok: false, error: "wait_too_deep", message: tooDeep.message };
  // The first call to claim the step holds it, durably, so a replay re-reads the same holder.
  if (options.step !== undefined) {
    const holder = await ctx.runOnce(`fsd.wait.step:${options.step}`, async () => options.key);
    if (holder !== options.key) {
      return { ok: false, error: "wait_already_pending", message: "this step already waits on something. Wait again on a later step." };
    }
  }
  return { ok: true, deadlineMs };
}

/**
 * `wait_too_deep` when this park's chain passes {@link MAX_WAIT_DEPTH}; recorded under `memoKey`,
 * so the replay decides as the first run did.
 */
async function depthRefusal(
  ctx: BlockContext,
  memoKey: string,
  binding: WaitGateBinding | undefined,
  own: TaskAddress | undefined
): Promise<Extract<TaskWaitResult, { ok: false }> | undefined> {
  const depth = await ctx.runOnce!(memoKey, () =>
    requestHostOf(ctx)!.waits!.depth({ ...(binding !== undefined ? { binding } : {}), ...(own !== undefined ? { own } : {}) })
  );
  if (depth <= MAX_WAIT_DEPTH) return undefined;
  return refused(
    "wait_too_deep",
    `waits nest at most ${MAX_WAIT_DEPTH} deep, and this one would make ${depth} in its chain (the waits on ` +
      "this request's own task above it, and the waits under what it would wait on). Nothing was written."
  );
}

/** The wait itself, once its checks passed. */
async function waitChecked(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  taskId: string,
  options: WaitOnTaskOptions,
  { row, deadlineMs, binding, own }: CheckedWait
): Promise<TaskWaitResult> {
  const drain = options.ownBoard === true;
  for (let round = 0; ; round += 1) {
    const roundKey = round === 0 ? options.key : `${options.key}#${round}`;
    // A drain waiting again never refuses on depth: the wait already exists, and refusing would only
    // leave the plan waiting on nothing.
    if (round > 0 && !drain) {
      // Waiting again is a new park on a chain that may have grown: count it again.
      const tooDeep = await depthRefusal(ctx, `fsd.wait.depth:${roundKey}`, binding, own);
      if (tooDeep !== undefined) {
        releaseAtRequestEnd(ctx, collection, taskId);
        return tooDeep;
      }
    }
    // The gate carries this wait's own nonce, so a resume names this wait only; the deadline counts
    // from the first call.
    const planned = await ctx.runOnce!(`fsd.wait.plan:${roundKey}`, async () => ({
      gateId: `${waitGateId(collection.collectionId, taskId)}#${crypto.randomUUID()}`,
      deadline: Date.now() + deadlineMs
    }));
    const park = {
      gateId: planned.gateId,
      binding,
      ...(own !== undefined ? { own } : {}),
      deadline: planned.deadline,
      message: options.message ?? `Waiting on "${taskTitle(row)}"`
    };
    const requestId = ctx.request.identity.id;
    const marked = await collection.markWait!(taskId, {
      gateId: planned.gateId,
      deadline: planned.deadline,
      requestId,
      ...(drain ? { drain: true as const } : {})
    });
    if (marked.outcome === "declined" && marked.reason !== "terminal") {
      return refused(
        "wait_taken",
        `another request already waits on task "${taskId}": a task has one waiter at a time. Nothing was written.`
      );
    }
    if (marked.outcome === "declined") {
      // Ended before this request parked. A stop already recorded for this gate still wins.
      const recorded = await recordedWaitOutcome(ctx, park);
      if (recorded !== undefined && "stopped" in recorded) return endStopped(ctx, collection, taskId);
      // On the replay after a resume, the request's own task may have ended first (a cascaded cancel).
      if (await ownTaskEnded(ctx, drain)) return endQuietly(ctx, collection, taskId, "its own task ended while it waited");
      return ended(ctx, collection, taskId, planned.gateId);
    }

    const outcome: WaitOutcome = await parkOnWait(ctx, park);
    if ("stopped" in outcome) return endStopped(ctx, collection, taskId);
    if (await ownTaskEnded(ctx, drain)) return endQuietly(ctx, collection, taskId, "its own task ended while it waited");
    // The ending, an error naming one, or (a gate parked by an older build, replayed) the old timeout.
    if (!("deadline" in outcome) && !isLegacyTimeout(outcome)) return ended(ctx, collection, taskId, planned.gateId);

    // The deadline. The slot lapses, unless the ending already won.
    const lapsed = await collection.lapseWait!(taskId, planned.gateId, requestId);
    if (lapsed.outcome === "declined") return ended(ctx, collection, taskId, planned.gateId);
    // Released at the request's end, so a drain that fails before its next mark leaves no lapsed slot
    // or `drain` mark behind.
    releaseAtRequestEnd(ctx, collection, taskId);
    if (options.waitAgain === true) continue;
    return { ok: true, task: collection.get(taskId) ?? row, ended: false };
  }
}

function refused(error: TaskWaitRefusal, message: string): Extract<TaskWaitResult, { ok: false }> {
  return { ok: false, error, message };
}

function isLegacyTimeout(outcome: WaitOutcome): boolean {
  return "error" in outcome && outcome.error.code === "wait_timed_out";
}

/**
 * The row the running request works, from server-set context: the task it was admitted for,
 * else an inline worker's claim, else the task its session was opened for. The admitted task
 * comes first (an inline step inside it adds no depth). A drain's claim is never its own work.
 */
function ownTaskAddressFromContext(ctx: BlockContext, drain = false): TaskAddress | undefined {
  const admitted = admittedTaskOf(ctx);
  if (admitted !== undefined) return { board: admitted.ref.collectionId, taskId: admitted.taskId };
  const claim = drain ? undefined : currentWorkerClaim(ctx);
  if (claim !== undefined) return { board: claim.collectionId, taskId: claim.taskId };
  const sessionTask = (ctx.session?.state as Record<string, unknown> | undefined)?.[TASK_SESSION_TASK_KEY];
  return typeof sessionTask === "string" ? { board: "", taskId: sessionTask } : undefined;
}

/**
 * Whether the task the running request works has ended (a cancel while it waited), read as
 * committed. A drain reads only the task it was admitted for.
 */
async function ownTaskEnded(ctx: BlockContext, drain: boolean): Promise<boolean> {
  const admitted = admittedTaskOf(ctx);
  if (admitted !== undefined) {
    await admitted.ref.refresh?.(admitted.taskId);
    const row = admitted.ref.get(admitted.taskId);
    return row !== undefined && isTerminalStatus(row.status);
  }
  if (drain) return false;
  const ticket = (ctx.sequencer?.state as { currentClaim?: TaskClaimTicket } | undefined)?.currentClaim ?? currentWorkerClaim(ctx);
  if (ticket === undefined) return false;
  const collection = claimBoardOf(ctx, ticket.collectionId, ticket.session);
  if (collection === undefined) return false;
  const ref = await getOrCreateTaskCollection({
    ctx,
    backing: "resource",
    collectionId: ticket.collectionId,
    collection,
    ...(ticket.session !== undefined ? { session: ticket.session } : {})
  });
  await ref.refresh?.(ticket.taskId);
  const row = ref.get(ticket.taskId);
  return row !== undefined && isTerminalStatus(row.status);
}

/** The claim's board when this flow declares it (the registry throws on an unknown key). */
function claimBoardOf(ctx: BlockContext, collectionId: string, session: string | undefined) {
  try {
    // A claim on another session's board is read there, as the gate read it.
    if (session !== undefined) return resolveResourceCollection({ resources: ctx.resources.at({ session }) as BlockContext["resources"] }, collectionId);
    return resolveResourceCollection(ctx, collectionId);
  } catch {
    return undefined;
  }
}

/**
 * The waited-on row ended: clear what it owes the resume and return it. An ending before the
 * wait owes the filer a notice, which this answer delivers (dropped), unless `onTaskSettled`
 * took it first. `delivered` says this answer is the filer's one hearing of the ending.
 *
 * @param gateId This round's gate, the same on the replay after the resume.
 */
async function ended(ctx: BlockContext, collection: TaskCollectionRef, taskId: string, gateId: string): Promise<TaskWaitResult> {
  await collection.load?.([taskId]);
  const before = collection.get(taskId);
  // Ended onto this wait's own live slot: the ending resumed it and owes no notice.
  const resumedHere =
    before !== undefined &&
    isTerminalStatus(before.status) &&
    before.wait != null &&
    before.wait.lapsed !== true &&
    before.wait.gateId === gateId;
  await clearMarker(collection, taskId);
  const task = collection.get(taskId)!;
  const heldHere = await deliverHeldEnding(ctx, collection, task);
  const read = await deliverEndedBeforeWait(ctx, collection, collection.get(taskId) ?? task);
  const delivered = !read.arrivesAsNotice && (resumedHere || heldHere || read.dropped);
  return {
    ok: true,
    task: collection.get(taskId) ?? task,
    ended: true,
    ...(read.arrivesAsNotice ? { arrivesAsNotice: true as const } : {}),
    ...(delivered ? { delivered: true as const } : {})
  };
}

/**
 * Drop the notice an ending owes its filer when the filer's own wait read it. Never fails: a
 * failed drop means the filer hears it twice.
 *
 * @returns `arrivesAsNotice` when `onTaskSettled` took the notice first (that notice is the
 *   delivery); `dropped` when this wait's answer is.
 */
async function deliverEndedBeforeWait(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  task: Task
): Promise<{ arrivesAsNotice: boolean; dropped: boolean }> {
  const filer = collection.filerOf?.(task) ?? task.filer?.sessionId;
  if (filer === undefined || filer !== ctx.session.identity.id) return { arrivesAsNotice: false, dropped: false };
  let row = task;
  const owed = Object.keys(deliveredByWait(task)).length > 0;
  if (owed) {
    try {
      await collection.dropNoticeReadByWait?.(task.id);
      // A drop declined by a take another request committed first.
      await collection.refresh?.(task.id);
      row = collection.get(task.id) ?? task;
    } catch (error) {
      console.warn(`[orchestration] wait "${task.id}": its ending's notice stays owed: ${(error as Error).message}`);
      return { arrivesAsNotice: false, dropped: false };
    }
  }
  const taken = noticeTakenByAnother(row, ctx.request.identity.id);
  const arrivesAsNotice = taken !== undefined && (taken.owed || !(await hasEnded(ctx, taken.by)));
  // Dropped: the notice this ending owed is gone, and no other request took it.
  return { arrivesAsNotice, dropped: owed && !arrivesAsNotice && Object.keys(deliveredByWait(row)).length === 0 };
}

/**
 * What a wait answers when the ending arrives as a notice, so a model doesn't read it as "no
 * result" and wait again.
 */
export function arrivesAsNoticeAnswer(task: Pick<Task, "id" | "goal" | "title">): {
  ok: true;
  taskId: string;
  arrivesAsNotice: true;
  message: string;
} {
  return {
    ok: true,
    taskId: task.id,
    arrivesAsNotice: true,
    message:
      `Task "${taskTitle(task)}" (${task.id}) has ended. Its ending comes to this conversation as a notice, ` +
      `on its own; don't wait on this task again.`
  };
}

/** Clear the row's resume-owed marker; a failed clear is left for the next touch. */
async function clearMarker(collection: TaskCollectionRef, taskId: string): Promise<void> {
  try {
    await collection.clearResumeOwed!(taskId);
  } catch (error) {
    console.warn(
      `[orchestration] wait "${taskId}": its resume-owed marker was left for the next touch: ${(error as Error).message}`
    );
  }
}

/**
 * A person stopped the request while it waited: end the waited-on row, clear what it owes, and
 * end the request `aborted`. Safe to re-run after a crash. A failed cleanup is left owed on the
 * row for the next touch.
 */
async function endStopped(ctx: BlockContext, collection: TaskCollectionRef, taskId: string): Promise<TaskWaitResult> {
  try {
    await cancelOrOwe(collection, taskId, "The waiting request was stopped.");
    await clearMarker(collection, taskId);
  } finally {
    await ctx.session?.stopRequest?.(ctx.request.identity.id);
  }
  return { ok: false, error: "wait_ended_the_request", message: "The waiting request was stopped." };
}

/**
 * The request's own task was cancelled while it waited: end it `aborted`, no further model call.
 * The waited-on task is the cancel's to cascade.
 */
async function endQuietly(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  taskId: string,
  why: string
): Promise<TaskWaitResult> {
  await clearMarker(collection, taskId);
  await ctx.session?.stopRequest?.(ctx.request.identity.id);
  return { ok: false, error: "wait_ended_the_request", message: `The waiting request ended: ${why}.` };
}

/**
 * Lapsed slots each running request holds in this process, released at its end (the fast path;
 * the filer's pass releases what this misses). `armed`: a request-end hook in the current run holds it.
 */
const lapsedByRequest = new Map<string, { readonly tasks: Map<string, TaskCollectionRef>; armed: boolean }>();

/** Exposed for tests: the requests with lapsed slots this process will release at their end. */
export function lapsedSlotsHeldInProcess(): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map([...lapsedByRequest].map(([requestId, entry]) => [requestId, new Set(entry.tasks.keys())]));
}

/**
 * Release this request's lapsed slot on `taskId` when it ends; a held, unread ending goes to the
 * filer's notice once. A park releases nothing here (no row I/O while parking): the filer's pass,
 * woken at the park, does.
 */
function releaseAtRequestEnd(ctx: BlockContext, collection: TaskCollectionRef, taskId: string): void {
  const requestId = ctx.request.identity.id;
  let entry = lapsedByRequest.get(requestId);
  if (entry === undefined) {
    entry = { tasks: new Map(), armed: false };
    lapsedByRequest.set(requestId, entry);
  }
  entry.tasks.set(taskId, collection);
  arm(ctx, requestId, entry);
}

/** In a run after a park, arm the request-end hook for slots lapsed before it. */
function rearmLapsed(ctx: BlockContext): void {
  const requestId = ctx.request.identity.id;
  const entry = lapsedByRequest.get(requestId);
  if (entry !== undefined) arm(ctx, requestId, entry);
}

function arm(ctx: BlockContext, requestId: string, entry: { readonly tasks: Map<string, TaskCollectionRef>; armed: boolean }): void {
  if (entry.armed) return;
  const registered = onRequestEnded(ctx, async (ending) => {
    entry.armed = false;
    // Parked: no row I/O. The filer's pass, woken at the park, releases the slots.
    if (ending.status === "suspended") return;
    if (lapsedByRequest.get(requestId) === entry) lapsedByRequest.delete(requestId);
    for (const [id, ref] of entry.tasks) {
      try {
        await ref.releaseWait?.(id, { requestId, read: false });
      } catch (error) {
        console.warn(
          `[orchestration] wait "${id}": its lapsed slot was not released at the request's end; the filer's pass releases it: ${(error as Error).message}`
        );
      }
    }
  });
  if (registered) entry.armed = true;
  // No seam here (a hand-built context): nothing in this process releases it, the pass does.
  else if (lapsedByRequest.get(requestId) === entry) lapsedByRequest.delete(requestId);
}

/** This process no longer holds `taskId`'s lapsed slot for `requestId`; a request left with none is forgotten. */
function forgetLapsed(requestId: string, taskId: string): void {
  const entry = lapsedByRequest.get(requestId);
  if (entry === undefined) return;
  entry.tasks.delete(taskId);
  if (entry.tasks.size === 0) lapsedByRequest.delete(requestId);
}

/**
 * Release every slot on `collection` lapsed for a request that is parked or ended (the filer's
 * pass). A held ending goes to the filer's notice once. Slots whose request still runs are looked
 * at with backoff ({@link LAPSED_SLOT_CHECK_MS} to {@link LAPSED_SLOT_CHECK_CAP_MS}) until
 * `maxAgeMs` past the lapse; the request's own end or park still releases them after that.
 *
 * @returns When to look again, or `undefined` when none is owed.
 */
export async function releaseEndedWaits(
  ctx: BlockContext,
  collection: TaskCollectionRef,
  now: number,
  maxAgeMs: number = Infinity
): Promise<number | undefined> {
  const lapsed = collection.list().filter((row) => row.wait?.lapsed === true && row.wait.requestId !== undefined);
  if (lapsed.length === 0) return undefined;
  if (requestHostOf(ctx)?.waits?.ended === undefined || collection.releaseWait === undefined) return undefined;
  const states = await requestStates(
    ctx,
    lapsed.map((row) => row.wait!.requestId!)
  );
  let next: number | undefined;
  // Look again at this slot later, unless it is past the age every debt ends at.
  const lookAgain = (row: Task, why: string): void => {
    const age = Math.max(0, now - row.wait!.deadline);
    if (age > maxAgeMs) {
      // Said once, by the pass that crosses the bound.
      if (age - maxAgeMs <= LAPSED_SLOT_CHECK_CAP_MS) {
        console.warn(
          `[orchestration] wait "${row.id}": ${why} ${Math.round(age / 1000)} s past the lapse; ` +
            "the pass stops looking at its slot, which the request's end releases"
        );
      }
      return;
    }
    const at = now + Math.min(Math.max(age, LAPSED_SLOT_CHECK_MS), LAPSED_SLOT_CHECK_CAP_MS);
    next = Math.min(next ?? Infinity, at);
  };
  for (const row of lapsed) {
    const requestId = row.wait!.requestId!;
    const state = states?.[requestId];
    // Another session's request reads as parked, so only this session's own slots (the filer's) are
    // released at a park.
    const own = (collection.filerOf?.(row) ?? row.filer?.sessionId) === ctx.session?.identity?.id;
    if (state !== "ended" && !(state === "parked" && own)) {
      lookAgain(row, "its request still runs");
      continue;
    }
    try {
      await collection.releaseWait(row.id, { requestId, read: false });
      forgetLapsed(requestId, row.id);
    } catch (error) {
      console.warn(`[orchestration] wait "${row.id}": its lapsed slot stays for the next pass: ${(error as Error).message}`);
      lookAgain(row, "its request ended, and releasing its slot keeps failing,");
    }
  }
  return next;
}

/**
 * A read by the request whose wait lapsed and whose task then ended delivers the held ending:
 * the held notice is dropped and the slot released, so `onTaskSettled` is never told. A no-op for
 * any other read.
 *
 * @returns Whether this read delivered an ending.
 */
export async function deliverHeldEnding(ctx: BlockContext, collection: TaskCollectionRef, task: Task): Promise<boolean> {
  rearmLapsed(ctx);
  const requestId = ctx.request.identity.id;
  if (task.wait?.lapsed !== true || task.wait.requestId !== requestId) return false;
  if (!isTerminalStatus(task.status) && !holdsAnEnding(task)) return false;
  const released = await collection.releaseWait?.(task.id, { requestId, read: true });
  forgetLapsed(requestId, task.id);
  // Only this write delivers: a slot released elsewhere turned the ending into an owed notice.
  return released?.outcome === "recorded" && isTerminalStatus(task.status) && holdsAnEnding(task);
}

/**
 * {@link cancelIfOpen} for a wait that is over, never failing the request: a throwing cancel is
 * recorded as `Task.cancelOwed` for the next touch ({@link payOwedResumes}).
 *
 * @returns Whether this call's cancel ended the row.
 */
async function cancelOrOwe(collection: TaskCollectionRef, taskId: string, reason: string): Promise<boolean> {
  try {
    return await cancelIfOpen(collection, taskId, reason);
  } catch (error) {
    try {
      if (collection.markCancelOwed === undefined) throw new Error("this board can't record a cancel as owed");
      await collection.markCancelOwed(taskId);
      console.warn(
        `[orchestration] wait "${taskId}": its cancel failed and is owed, for the next touch: ${(error as Error).message}`
      );
    } catch (markError) {
      console.warn(
        `[orchestration] wait "${taskId}": its cancel failed, and so did recording it as owed; the task stays open: ` +
          `${(error as Error).message}; ${(markError as Error).message}`
      );
    }
    return false;
  }
}

/**
 * Cancel the waited-on row unless it already ended; idempotent.
 *
 * @returns Whether this call's cancel ended the row.
 */
async function cancelIfOpen(collection: TaskCollectionRef, taskId: string, reason: string): Promise<boolean> {
  const row = collection.get(taskId);
  if (row === undefined || isTerminalStatus(row.status)) return false;
  try {
    // A cancel that lost to the row's own ending declines (or throws on a custom ref).
    const outcome = await collection.cancel(taskId, reason);
    // A ref that reports no outcome: read the row to learn whether the cancel took.
    if (outcome == null) return collection.get(taskId)?.status === "cancelled";
    return outcome.outcome === "recorded";
  } catch (error) {
    // The row ended between the read and the write: its ending stands.
    if (!(error instanceof IllegalTaskTransitionError)) throw error;
    return false;
  }
}

/** How an ended row resumes the request parked on it. */
function outcomeOf(task: Pick<Task, "status" | "output" | "error">): Exclude<WaitOutcome, { stopped: true }> {
  switch (task.status) {
    case "done":
      return { answered: true, answer: task.output };
    case "cancelled":
      return {
        answered: false,
        error: { code: "wait_task_cancelled", message: "The waited-on task was cancelled." }
      };
    default:
      return {
        answered: false,
        error: {
          code: "wait_task_failed",
          message: `The waited-on task failed: ${task.error ?? "no reason given"}`
        }
      };
  }
}

/** What {@link payOwedResumes} did, per row. */
export type ResumeOwedReport = {
  /** Rows whose waiting request was resumed by this touch. */
  readonly resumed: readonly string[];
  /** Rows still owed: the request could not be resumed yet, and the next touch retries. */
  readonly stillOwed: readonly string[];
};

/** The reason a touch cancels a row whose wait was stopped with. A record for people, never read back. */
const WAIT_OVER_REASON = "The waiting request was stopped before the task finished.";

/**
 * The board touch: resume every request this board's rows are owed. First pays every owed cancel
 * (that ending owes no resume). Then, per owed row, resumes the request with the row's ending
 * through the request host (this session's gates only). The marker clears when the resume is
 * accepted or the gate was already resolved; it stays (for the next touch) when the resume
 * throws, the gate isn't found yet, or the request is `busy`.
 */
export async function payOwedResumes(ctx: BlockContext, collection: TaskCollectionRef): Promise<ResumeOwedReport> {
  for (const row of collection.list({ cancelOwed: true })) {
    // Re-checked here: this loop cancels, so a board that ignores the filter must not cancel every open row.
    if (row.cancelOwed !== true) continue;
    try {
      await cancelIfOpen(collection, row.id, WAIT_OVER_REASON);
    } catch (error) {
      console.warn(`[orchestration] wait "${row.id}": its owed cancel failed and stays owed: ${(error as Error).message}`);
    }
  }
  const owed = collection.list({ resumeOwed: true });
  if (owed.length === 0) return { resumed: [], stillOwed: [] };
  const host = requireRequestHost(ctx);
  const resumed: string[] = [];
  const stillOwed: string[] = [];
  for (const row of owed) {
    // Two debts share the mark: the request waiting on this row, and the row's own run parked on a
    // user's stop. It clears once both are paid.
    const userOwed = owesUserResume(row);
    const waitOwed = row.wait != null && row.wait.lapsed !== true;
    if (collection.clearResumeOwed === undefined || host.resumeWait === undefined || (!userOwed && !waitOwed)) {
      stillOwed.push(row.id);
      continue;
    }
    let paid = true;
    let resumedHere = false;
    if (userOwed) {
      try {
        paid = await payOwedUserResume(ctx, row);
      } catch (error) {
        console.warn(`[orchestration] task "${row.id}": its cancelled resume failed and stays owed: ${(error as Error).message}`);
        paid = false;
      }
    }
    if (waitOwed) {
      let result: Awaited<ReturnType<NonNullable<typeof host.resumeWait>>>;
      try {
        result = await host.resumeWait({ gateId: row.wait!.gateId, outcome: outcomeOf(row) });
      } catch (error) {
        // One row's failed resume stays owed and never stops the rest of the touch.
        console.warn(`[orchestration] wait "${row.id}": its resume failed and stays owed: ${(error as Error).message}`);
        stillOwed.push(row.id);
        continue;
      }
      if (result.ok) resumedHere = true;
      else if (result.refused !== "already-resolved") paid = false;
    }
    if (!paid) {
      stillOwed.push(row.id);
      continue;
    }
    try {
      await collection.clearResumeOwed(row.id);
    } catch (error) {
      // The marker stays: the next touch finds the gate resolved and clears it.
      console.warn(
        `[orchestration] wait "${row.id}": resumed, but its resume-owed marker was left for the next touch: ${(error as Error).message}`
      );
      stillOwed.push(row.id);
      continue;
    }
    if (resumedHere || userOwed) resumed.push(row.id);
  }
  return { resumed, stillOwed };
}
