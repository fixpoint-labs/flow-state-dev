// FIX-1794 S3 to S5, FIX-1802 S1 and S2; FIX-1802 D1, FIX-2081; FIX-2076 D1; FIX-1802 S5; FIX-2080; FIX-2083; FIX-2078.
/**
 * A session's task board: where a
 * session files tasks for its delegates, who takes each one, and how a filing
 * starts it.
 *
 * - **The board.** One `taskBoard` over the conversation ledger
 *   (`./ledger`), run only in its own session, as its owner. Its one
 *   assignee, the default one, hands every row to the `work` entry on the flow
 *   its delegate runs on, in a task session: a new child of the filing
 *   session, keyed by the task and the worker, named for both, for the filing
 *   session (`filingSessionId`) and for the flow it runs on (`filingFlow`). A
 *   second attempt re-enters it; a reassign opens another. The hand-over
 *   re-runs the delegate check, so a delegate fired since the filing doesn't
 *   run.
 * - **The grant**. A session's delegates are its
 *   authority: it files for the ones that take a task now, read on every
 *   call, server-side, and for no one else. Under `delegates: all` that is
 *   the user's whole roster as it stands (`../delegates`). A task session
 *   files its task's pieces, which its task then waits on (`./split`), for
 *   the same delegates. An unassigned row goes to the only one.
 * - **Steps for itself**. On a flow that plans its turns
 *   ({@link ConversationBoard.planned}), a worker's own turn is offered the
 *   task tools whether or not it has delegates, and a filing that names the
 *   worker itself is a *step*: a row on the session's plan ledger (`./plan`),
 *   worked by the same request after the turn, never a child session of
 *   itself. The tools list both ledgers and route each write by the row: a
 *   step can be edited before it starts, or cancelled, never completed,
 *   failed or held by a call (its turn's answer is its result), and its
 *   assignee doesn't cross to a delegate, nor a delegate's to the worker. A
 *   filing naming the worker from anywhere but its own turn, such as a public
 *   action, is refused.
 * - **The limits**. A filing past the chain's depth or its
 *   breadth is refused in the ref the resolver returns (`./chain`), as the
 *   task substrate refuses a full board: `total_task_cap_exceeded`.
 * - **The tools and the actions.** Orchestration's task tools, on the
 *   model's turn and as public actions, over one resolver and one roster. The
 *   tools are one capability whose tools are on a turn only while the session
 *   files, read per call. The resolver is the running session's own board,
 *   and none while it doesn't file, so an action answers
 *   `no_delegation_board`. The roster is the session's delegates that take a
 *   task, read on every call. An edit is one guarded write
 *   (`patchSettings`), and an assignee it writes is checked here as a
 *   filing's is: a step's and a delegate's are filed apart.
 * - **The start.** A filing or an assign dispatches a run of the board into
 *   the conversation as a request of its own, and returns without waiting for
 *   it. The start it owes is the row's own state, pending and assigned
 *   (`./ledger`), so a refused or lost wake strands nothing: any later action
 *   on the board starts every row in that state. A session works one task at
 *   a time: a row whose session another started, unfinished row
 *   holds waits, and starts once that row ends.
 * - **The settings**. A task runs in a session of its own, or, filed
 *   `session: "ongoing"`, in the delegate's session for this conversation; its
 *   result goes to its filer, or, filed `resultTo: "conversation"`, to the
 *   conversation, with one attempt. A task's session takes neither:
 *   `createTask` refuses them there, naming the setting.
 * - **A workstream's record**. A delegate record with a target is a
 *   workstream its worker leads. A task for it names that target (`target`, a
 *   filing setting), and the filing resolves the workstream's session then,
 *   server-written on the row (`targetSessionId`): filed `session:
 *   "ongoing"`, the task runs there. A worker that is only a workstream here
 *   takes no task without its target, and a filer with no such record takes
 *   no target.
 * - **Routed tasks**. A coordinator hands a user's message to a
 *   delegate as an ordinary task with the routing settings, carrying the
 *   message in its server-written brief: through
 *   {@link ConversationBoard.fileRouted} for a routing policy, and, on a turn
 *   routing a message, through any filing whose result goes to the
 *   conversation ({@link RoutedFiling}). Nothing else about it is special.
 * - **The pass**. One run of the board, `dispatch`, one at a
 *   time per session (`defer`: a second waits its turn): repairs first
 *   (orchestration's `payBoardDebts`: cancels, cascades, resumes, notices past
 *   due; reports stored before the upgrade; the settles owed down the chain),
 *   then the drain, then the repairs again and a last ready check, before the
 *   session's wake moves to the next debt's due time or clears. That check
 *   reads this request's snapshot, so it can't see a concurrent write. What
 *   keeps such a debt is the wake's version: every writer that can make a row
 *   ready or end one (a filing, an assign, an answer, a release, a
 *   claim at its lease's end, an ending) owes the session's wake before it
 *   writes, which bumps the version, so the pass's settle comes back stale
 *   and the wake stays. Each then runs the pass. A touch of the board runs the
 *   pass only when something is startable or past due; it resends nothing.
 */
import {
  type TaskCollectionResolver,
  type AssigneeRoster,
  type AssigneeRosterSource
} from "@flow-state-dev/orchestration";
import {
  payBoardDebts,
  settlePassWake,
  taskToolsForTurn,
  taskToolViews,
  afterTaskCheck,
  assertDepsFileable,
  assertFilingCallerContext,
  assertFilingSettings,
  assertFollowUpHasRun,
  assertIdsFree,
  assertUniqueIds,
  hasStarted,
  nextHoldDue,
  NOTICE_DUE_MS,
  noticeDueAt,
  taskFiler,
  resendNowPatch,
} from "@flow-state-dev/orchestration/internal";
import { taskToolActions, currentWorkerClaim, taskBoard } from "@flow-state-dev/orchestration/task-board";
import {
  TaskCapExceededError,
  TaskFilingRefusedError,
  TaskWriteRefusedError,
  isClaimable,
  isTerminalStatus,
  type Task,
  type TaskCollectionRef,
  type ClaimOrder,
  type TaskInit,
  type TaskWriteOutcome
} from "@flow-state-dev/orchestration/tasks";
import { defineCapability, handler, sequencer } from "@flow-state-dev/core";
import { markDispatcher } from "@flow-state-dev/core/types";
import { requestHostOf, dispatchThroughSeam } from "@flow-state-dev/core/internal";
import { carriedHopState, freshHopMark, heldFromFiling, hopMarkOf, INFERRED_FORWARD_METADATA, sessionUserLinesOf, turnHopMark } from "../messages/hop";
import type { BlockContext, BlockDefinition, DispatchAddress } from "@flow-state-dev/core/types";
import { z } from "zod";
import { WORKER_TASK_ENTRY } from "../worker-task-entry";
import { FILED_TASK_DATA_TYPE } from "../messages/keys";
import { callLineKey, type FiledTaskValue } from "../messages/line-values";
import { soleTaskDelegate, type TaskDelegates } from "../delegates/worker-delegates";
import { delegateKey } from "../delegates/delegate-list";
import { carriedSessionFields, type SessionFields } from "../workers/session-fields";
import { resolveWorkstreamTarget } from "../projects/project-coordinator";
import { cancelIfParentEnded, refuseIfParentCancelled, stampFiledMarker } from "./cascade";
import {
  FILING_FLOW_STATE_KEY,
  FILING_WORKER_STATE_KEY,
  FILING_PROJECT_STATE_KEY,
  FILING_WORKSTREAM_STATE_KEY,
  FILING_SESSION_STATE_KEY,
  TASK_CHAIN_STATE_KEY,
  TASK_FLOW_STATE_KEY,
  TASK_ID_STATE_KEY,
  TASK_TITLE_STATE_KEY,
  WORKER_ID_STATE_KEY
} from "../workers/keys";
import { FILED_HOP, FILED_PROJECT, PIECE_OF, DISPATCH_ENTRY } from "./board-entries";
import { operatorLinksStamp } from "./operator-links";
import {
  DEFAULT_TASK_CHAIN_LIMIT,
  MAX_TASK_DEPTH,
  chainEntryKey,
  deleteChain,
  chainOfFiling,
  markAddedInChain,
  reserveInChain,
  taskChainOf,
  taskChainResources
} from "./chain";
import { projectAddressSchema } from "../projects/collections";
import { namesProject, SET_THE_FILERS_PROJECT } from "../projects/run-project";
import { parseProjectRef, projectRef, type ProjectAddressRef } from "../projects/workstream-ref";
import { filingProjectAddressOf, filingProjectOf, filingSessionIdOf, filingWorkstreamOf, stateBeforeWorkProject } from "./filing-session";
import {
  CONVERSATION_LEDGER_ID,
  callerMetadata,
  conversationLedger,
  CONVERSATION_BOARD_SETTINGS,
  conversationLedgerAt,
  conversationLedgerResources
} from "./ledger";
import { STEER_TURN_NOT_STARTED, startOwedSteerTurn } from "./steer-turn-start";
import { holdRoutedSession, routedSessionResources, sessionsHeldElsewhere } from "./routed-session";
import { conversationDelivery } from "./delivery";
import { filedProjectOf, filingProjectStampOf, isStamped, pieceOwnerOf, serverFieldsStamp } from "./held-task";
import { PLAN_LEDGER_ID, STEP_ATTEMPTS, definePlanning, planLedgerAt, planLedgerResources, type PlanRequestState } from "./plan";
import { verifiedWorkerOf } from "../workers/verified-worker";
import type { TaskInputSchema, TaskInputRecord } from "../task-input/declaration";
import { FILLED_FOR, type CheckedInput } from "../task-input/filing-check";
import { checkedPatch, checkFiledInput, followUpIn, withRootWorker, type InputLookup } from "../task-input/checked-ledger";
import { handedFlowOrRefuse, handoverFlowReader } from "./handover-flow";
import { taskTitle } from "@flow-state-dev/orchestration/tasks";

/**
 * How many attempts a filed task gets: a failure with one left runs the task
 * again in the same session, with no coordinator turn, and the second failure
 * is the one the conversation hears.
 */
const TASK_ATTEMPTS = 2;

/** What a session's board is built from. */
export interface ConversationBoardOptions {
  // FIX-1791.
  /**
   * The running session's delegates, read now: the one check a session's
   * delegates pass, for a task. Read at filing and again at hand-over, and
   * for the grant on every call.
   */
  delegates: (ctx: BlockContext) => Promise<TaskDelegates>;
  /**
   * The worker flow the board's sessions run on: where each task it
   * hands over sends its notice back, as the task session's `filingFlow`.
   */
  flowKind: string;
  // FIX-2082 D2.
  /**
   * Whether the worker flow takes tasks through its own `work` entry, the one
   * a conversation hands tasks to: then a step it files for itself may run in
   * a new session of its own (`session: "new"`). Omitted, it
   * can't, and such a step is refused.
   */
  takesOwnTasks?: () => boolean;
  /** The most tasks under one top task, read on every filing. Omitted, {@link DEFAULT_TASK_CHAIN_LIMIT}. */
  chainLimit?: () => number | undefined;
  // FIX-2894; FIX-2333.
  /**
   * What a delegate's flow takes: the declaration on its `work` entry, read
   * per call, so a roster change counts. Every write that files a task for
   * one of its workers, or moves one onto it, is checked against it
   * (`../task-input/filing-check`), its project requirement included, before
   * anything is reserved or written. Omitted, or `undefined` for a flow, the
   * flow's tasks take any object, unchecked.
   */
  taskInputOf?: (flowKind: string) => TaskInputSchema | undefined;
  /**
   * The worker a task is for, read once from its record: the flow it runs on and
   * its declared configuration, as a flow's task-input hooks are handed it.
   * Omitted, its flow as this session's delegates have it, with no configuration.
   */
  workerOf?: (ctx: BlockContext, workerId: string) => Promise<{ readonly flow: string; readonly config: Readonly<Record<string, unknown>> } | undefined>;
  /**
   * The app's session fields (the installation's `sessionFields`): each
   * hand-over carries the filer's values down to the session it opens, beside
   * the filing project. Omitted, none.
   */
  sessionFields?: SessionFields;
  // FIX-2083.
  /**
   * How a session that routes messages files a routed task from its model's
   * turn: on a turn routing one, a filing whose result goes to the
   * conversation is handed here, which attaches the message and files it.
   */
  routes?: RoutedFiling;
  // FIX-2538 D2.
  /**
   * The confirm a filing on the running turn waits on (its prompt), and the
   * marker the task carries for it, or `undefined` when it files as asked:
   * read on every write that files a task (one, a batch, a routed one),
   * server-side, so a model can't file around it. A step for
   * the worker itself, which nothing could confirm, is refused on such a turn.
   */
  holdsFiling?: (ctx: BlockContext, init: TaskInit) => { readonly prompt: string; readonly metadata: Record<string, unknown> } | undefined;
  // FIX-2240.
  /**
   * The messages the session sent that are still owed: the pass's
   * first half pays them, beside the plan ledger's debts, and its settle
   * keeps the next one's due time. `resources` are what the step reads.
   */
  messages?: {
    readonly resources: Record<string, unknown>;
    readonly payDebts: (ctx: BlockContext) => Promise<number | undefined>;
  };
}

// FIX-2083.
/**
 * The routing half of a coordinator's board, supplied by the layer
 * that knows what a routed message is. The board files nothing for it: `file`
 * files the routed task itself, through {@link ConversationBoard.fileRouted}.
 */
export interface RoutedFiling {
  /** Whether the running turn is routing a message it can hand on. */
  routing(ctx: BlockContext): boolean;
  /** Told to the turn's model, beside its task tools, on a turn routing a message. */
  readonly description: string;
  /**
   * File `init` as a routed task, its brief attached, and return its row:
   * checked as a filing is, so a refusal throws `TaskWriteRefusedError`.
   */
  file(ctx: BlockContext, init: TaskInit): Promise<Task>;
}

/**
 * `init`, waiting on the confirm `holdsFiling` names for the running turn; or
 * as given when it names none. Its marker is written with the task's other
 * server-written metadata ({@link heldMarker}), after a caller's is cut. The
 * board's confirm is always its own: a No cancels and no deadline closes it.
 * A caller's question with the same prompt is replaced by it, never kept in
 * its place (a caller's confirm may let the work go on after a No), so
 * applying this twice files one confirm.
 */
function heldAs<T extends TaskInit>(holdsFiling: ConversationBoardOptions["holdsFiling"], ctx: BlockContext, init: T): T {
  const held = holdsFiling?.(ctx, init);
  if (held === undefined) return init;
  const others = (init.questions ?? []).filter((q) => q.prompt !== held.prompt);
  return {
    ...init,
    questions: [...others, { kind: "confirm" as const, prompt: held.prompt, onNo: "cancel" as const, untimed: true as const }]
  };
}

/** The marker `holdsFiling` names for `init` on the running turn, for the task's metadata; none when it holds nothing. */
function heldMarker(holdsFiling: ConversationBoardOptions["holdsFiling"], ctx: BlockContext, init: TaskInit): Record<string, unknown> {
  return holdsFiling?.(ctx, init)?.metadata ?? {};
}

/**
 * Whether the user answered the board's confirm on an inferred task: the hold
 * its marker names by prompt, answered by the user's own steer. The confirm
 * cancels on a No before any answer is kept, so an answer kept is the yes. A
 * marker that names no prompt reads as no yes.
 */
function saidYes(task: Task): boolean {
  const prompt = (task.metadata?.[INFERRED_FORWARD_METADATA] as { confirm?: unknown } | undefined)?.confirm;
  if (typeof prompt !== "string") return false;
  const confirm = (task.holds ?? []).find((hold) => hold.source.kind === "task" && hold.ask.kind === "confirm" && hold.ask.prompt === prompt);
  return confirm !== undefined && (task.steers ?? []).some((steer) => steer.answers === confirm.id && steer.from === "user");
}

// FIX-2848 D1.
/**
 * Write a filed task's line (`workforce:task`) in the conversation that filed
 * it, for an app to draw; client-only. Keyed by the tool call that filed it,
 * which the call then reads as, else by the task. Returns the task.
 */
function writeTaskLine(ctx: BlockContext, task: Task): Task {
  const value: FiledTaskValue = { taskId: task.id, title: taskTitle(task), ...(task.assignee === undefined ? {} : { assignee: task.assignee }) };
  ctx.emit?.data(FILED_TASK_DATA_TYPE, value, { key: callLineKey(ctx) ?? `task:${task.id}`, itemVisibility: { client: true, history: false } });
  return task;
}

/** A new task's id, minted before its add so its place in the chain is reserved first. */
function newTaskId(): string {
  return `task_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
}

/**
 * A batch in an order each row's dependencies within it come first, so each
 * add finds them on the board. The batch was checked to close no loop.
 */
function dependencyOrder<T extends { id: string; deps?: string[] }>(batch: readonly T[]): T[] {
  const byId = new Map(batch.map((row) => [row.id, row]));
  const ordered: T[] = [];
  const placed = new Set<string>();
  const place = (row: T): void => {
    if (placed.has(row.id)) return;
    placed.add(row.id);
    for (const dep of row.deps ?? []) {
      const inBatch = byId.get(dep);
      if (inBatch !== undefined) place(inBatch);
    }
    ordered.push(row);
  };
  for (const row of batch) place(row);
  return ordered;
}

// FIX-2083.
/**
 * The workstream rule for a row's assignee: a row naming a target
 * goes only to the worker whose record names it; a row naming none goes to
 * no worker that is only a workstream here.
 *
 * @throws TaskWriteRefusedError naming the rule.
 */
function assertTargetFits(
  records: readonly { readonly worker: string; readonly target?: string }[],
  assignee: string | undefined,
  target: string | undefined,
  how: "filed" | "reassigned"
): void {
  if (assignee === undefined) return;
  const written = how === "filed" ? "Nothing was filed." : "Nothing was changed.";
  if (target !== undefined) {
    if (!records.some((record) => record.worker === assignee && record.target === target)) {
      throw new TaskWriteRefusedError(
        "target_not_a_delegate",
        `the task is for workstream "${target}", and "${assignee}" doesn't lead it here. ${written}`
      );
    }
    return;
  }
  const led = records.filter((record) => record.worker === assignee);
  if (led.length > 0 && led.every((record) => record.target !== undefined)) {
    throw new TaskWriteRefusedError(
      "target_required",
      `"${assignee}" leads ${led.length === 1 ? "a workstream" : "workstreams"} here (${led.map((record) => record.target).join(", ")}), ` +
        `so a task for it names one with target. ${written}`
    );
  }
}

/** Write the session's project over a named `project`, so a guess isn't refused `other-project`. */
function ownProjectIn(input: unknown, own: ProjectAddressRef | undefined): unknown {
  if (own === undefined || input === null || typeof input !== "object" || Array.isArray(input)) return input;
  if ((input as { project?: unknown }).project == null) return input;
  return { ...input, project: own };
}

/** A roster over the session's task-taking delegates, naming why each other one can't take a task. */
function rosterOf(delegates: TaskDelegates): AssigneeRoster {
  return {
    has: (name) => delegates.available.has(name),
    describe: () => {
      const available = [...delegates.available.keys()];
      const listed = available.length > 0 ? available.join(", ") : "(no delegate in this conversation takes a task)";
      if (delegates.unavailable.size === 0) return listed;
      const why = [...delegates.unavailable].map(([worker, reason]) => `${worker}: ${reason}`).join("; ");
      return `${listed}. Not taking tasks now: ${why}`;
    },
    // The same default the guarded `createTask` gives an unassigned row: the
    // conversation's only task-taking delegate, or none.
    soleAssignee: () => soleTaskDelegate(delegates)
  };
}

// FIX-2076 D1.
/**
 * A turn's roster: the board's, plus the worker itself, whose filing is a step
 * it works next in the same request.
 */
export function withSelf(roster: AssigneeRoster, self: string): AssigneeRoster {
  return {
    has: (name) => name === self || roster.has(name),
    describe: () => `${roster.describe()}. Yourself ("${self}"): a step you work next, in this request`,
    ...(roster.soleAssignee === undefined ? {} : { soleAssignee: roster.soleAssignee }),
    // What the board does with a task naming nobody is the board's, so a turn keeps it (FIX-2735).
    ...(roster.claimsUnassigned === undefined ? {} : { claimsUnassigned: roster.claimsUnassigned })
  };
}

/** The refusal for a filing naming the worker itself from anywhere but its own turn. */
const stepFromItsOwnTurn = (self: string) =>
  new TaskWriteRefusedError(
    "step_from_its_own_turn",
    `"${self}" is this session's own worker: a step for itself is filed only by its own turn, on a flow that works its steps, ` +
      "and it works the step in that same request. File it for a delegate instead. Nothing was filed."
  );

/** The refusal for a hold or a release of a step: the drain works a step in its request, and never waits on a held one. */
const stepNotHeld = (taskId: string) =>
  new TaskWriteRefusedError(
    "step_cannot_be_held",
    `task "${taskId}" is a step for yourself, and it runs in this request: it can't be held or released. ` +
      "File it for a delegate, held, instead. Nothing was written.",
    taskId
  );

// FIX-2383.
/** The refusal for a retry of a step: only its worker's own turn runs a step, so a retry would start nothing. */
const stepNotRetried = (taskId: string) =>
  new TaskWriteRefusedError(
    "step_cannot_be_retried",
    `task "${taskId}" is a step a worker planned for itself: it runs only in that worker's own turn, so a retry would start nothing. ` +
      "Ask the worker to try it again, or file a follow-up. Nothing was written.",
    taskId
  );

// FIX-2082.
/** The refusal for a wait on a step: it runs after the waiting turn, in its request. */
const stepCannotWait = (taskId: string) =>
  new TaskWriteRefusedError(
    "step_cannot_wait",
    `task "${taskId}" is a step for yourself: it runs after this turn, in this request, so this turn can't wait on it. ` +
      "End the turn, and you hear how it ended when it has. Nothing was written.",
    taskId
  );

/** The refusal for an assignee change that crosses the worker itself. */
const filedApart = (taskId: string) =>
  new TaskWriteRefusedError(
    "step_and_task_filed_apart",
    "a step for yourself and a task for a delegate are filed apart: cancel and file again. Nothing was written.",
    taskId
  );

/**
 * The task session's key: one per task and worker, so a retry re-enters the
 * session it ran in and a reassign opens a new one, beside the old one's
 * history. A follow-up is keyed by the task it follows (its root), so it runs
 * in that task's session. A child of the conversation, so two conversations filing one task
 * id for one worker get two sessions.
 */
function taskSessionKey(taskId: string, worker: string): string {
  return `task:${JSON.stringify([taskId, worker])}`;
}

// FIX-2080, FIX-2083.
/**
 * The `session` setting of the row the board is handing over, and the
 * workstream session its filing resolved, read off the row on its own board:
 * server-written at filing, never input.
 */
async function sessionSettingOf(ctx: BlockContext, taskId: string): Promise<Pick<Task, "session" | "targetSessionId">> {
  const ref = await conversationLedgerAt(ctx);
  const row = ref?.get(taskId);
  return {
    ...(row?.session !== undefined ? { session: row.session } : {}),
    ...(row?.targetSessionId !== undefined ? { targetSessionId: row.targetSessionId } : {})
  };
}

// FIX-2881.
/**
 * The title a task's session is born with, so a reader names it by its task:
 * the task's title, else its goal, read off its own board.
 */
async function handedTitleOf(ctx: BlockContext, taskId: string): Promise<Record<string, string>> {
  const ref = await conversationLedgerAt(ctx);
  const task = ref?.get(taskId);
  const title = (task === undefined ? undefined : taskTitle(task));
  return typeof title === "string" && title.length > 0 ? { [TASK_TITLE_STATE_KEY]: title } : {};
}

// FIX-2161; FIX-3099.
/**
 * The project a row filed here runs in, as the stamp to write on
 * the row and the address to write over a project its input names, so a
 * guess is not refused `other-project`: a follow-up's root row's project,
 * then the session's own, then the one the filing inherits (a held task's
 * stamp in a delegate's ongoing session), then the one a root row's `input`
 * names. A follow-up keeps its root's, so it can't name its way into another
 * project; the run checks the user may work in the stamped one.
 */
async function filedProjectFor(ctx: BlockContext, root?: Task, input?: unknown): Promise<{ stamp: string | null; own: ProjectAddressRef | undefined }> {
  if (root !== undefined && !isStamped(root)) {
    const legacy = legacyProjectOf(ctx.session.state, root);
    return { stamp: legacy === undefined ? null : projectRef(legacy), own: legacy };
  }
  const named = root === undefined ? projectNamedIn(input) : undefined;
  const stamp = isStamped(root) ? (filedProjectOf(root) ?? null) : ((await filingProjectStampOf(ctx)) ?? (named === undefined ? null : projectRef(named)));
  const inherited = stamp === null ? undefined : parseProjectRef(stamp);
  const own = isStamped(root) ? inherited : (filingProjectAddressOf(ctx.session.state) ?? inherited);
  return { stamp, own };
}

/** The project an `input` names in `project`, by visibility and id, or `undefined` for none or a malformed one. */
function projectNamedIn(input: unknown): ProjectAddressRef | undefined {
  const named = projectAddressSchema.safeParse((input as { project?: unknown } | null | undefined)?.project);
  return named.success ? named.data : undefined;
}

// FIX-2161.
/**
 * The project a row filed before rows carried the stamp was filed in:
 * its conversation's as it stood then, before a user could set
 * one (`workProjectId`), else the one its input names, which its session's
 * run read. `undefined` for none.
 */
function legacyProjectOf(state: unknown, row: Pick<Task, "input">): ProjectAddressRef | undefined {
  const conversation = filingProjectAddressOf(stateBeforeWorkProject(state));
  return conversation ?? projectNamedIn(row.input);
}

// FIX-2161; BP-030.
/**
 * The project a task's session is handed: the one its row was
 * stamped with when it was filed, so a task waiting on the board keeps it
 * when its conversation's project changes; none for a row filed with none.
 * A row filed before rows carried the stamp is handed what it was handed
 * then, its conversation's project before a user could set one.
 * Not the project its input names, as `legacyProjectOf` falls back to: the
 * run reads that one itself, and the task's session may already exist,
 * created with this value in its readonly `filingProjectId`, so handing a
 * follow-up any other would be refused.
 */
async function handedProjectOf(ctx: BlockContext, taskId: string): Promise<string | undefined> {
  const ref = await conversationLedgerAt(ctx);
  const row = ref?.get(taskId);
  if (isStamped(row)) return filedProjectOf(row);
  return filingProjectOf(stateBeforeWorkProject(ctx.session.state));
}

/**
 * The claim the board's dispatch holds while it addresses a task: on its
 * worker body's state, or in the claimed worker's async scope. Server-derived:
 * minted from the row the board just claimed.
 */
function claimOf(ctx: BlockContext): { assignee?: string; followUpOf?: string } | undefined {
  const onState = (ctx.sequencer?.state as { currentClaim?: { assignee?: string; followUpOf?: string } } | undefined)
    ?.currentClaim;
  return onState ?? currentWorkerClaim(ctx);
}

// FIX-2080; FIX-2083; FIX-2111.
/**
 * The session a row runs in, as the one-open-task rule keys it:
 * a task's own session (its root's, for a follow-up), or, filed `session:
 * "ongoing"`, the delegate's ongoing session for the conversation, or the
 * workstream session its filing resolved. A follow-up's row
 * carries its root's setting, so it keys where its root ran.
 */
function sessionKeyOf(task: Pick<Task, "id" | "assignee" | "followUpOf" | "session" | "targetSessionId">): string | undefined {
  if (task.assignee === undefined) return undefined;
  if (task.session === "ongoing") {
    return task.targetSessionId !== undefined ? `id:${task.targetSessionId}` : `delegate:${delegateKey({ worker: task.assignee })}`;
  }
  return taskSessionKey(task.followUpOf ?? task.id, task.assignee);
}

// FIX-2383.
/**
 * Whether the row holds its session: started and unfinished, a retry
 * waiting to run again included. A held row hasn't started, and a row a
 * user's retry reopened waits like a new one until it is claimed.
 */
function holdsSession(task: Task): boolean {
  return !isTerminalStatus(task.status) && task.status !== "held" && task.retryPending !== true && hasStarted(task);
}

// FIX-1875 S6, FIX-2080.
/**
 * The board's one test for "may start": the row names
 * a delegate, and no other started, unfinished row holds the session it runs
 * in (one open task per session). Every start path reads it: the claim, the
 * drain's exit, and the wakes after a filing, an assign, an answer, a release
 * and a touch. Claimability (status, deps, lease) is the substrate's, read
 * beside it; a held row is never claimable.
 *
 * @param rows The board's rows, as the claim write reads them.
 */
function isStartable(task: Task, rows: readonly Task[]): boolean {
  if (task.assignee === undefined) return false;
  const key = sessionKeyOf(task);
  if (key === undefined) return true;
  return !rows.some((other) => other.id !== task.id && holdsSession(other) && sessionKeyOf(other) === key);
}

/**
 * Whether a pending task on this one board will start because a finished
 * task released its session. A startable task with no finished sibling was
 * never handed to the dispatcher. The test host's quiet check reads this,
 * so it does not keep a second copy of the start rule.
 *
 * @param tasks One board's tasks: one session's board.
 */
export function owesStartAfterRelease(tasks: readonly Task[], now = Date.now()): boolean {
  const lookup = (id: string): Task | undefined => tasks.find((task) => task.id === id);
  return tasks.some((task) => {
    if (task.status !== "pending" || !isClaimable(task, lookup, now) || !isStartable(task, tasks)) return false;
    const key = sessionKeyOf(task);
    if (key === undefined) return false;
    return tasks.some((other) => other.id !== task.id && isTerminalStatus(other.status) && sessionKeyOf(other) === key);
  });
}


/**
 * The sessions by id another board's routed task holds now, by board, as this
 * process last read them (`./routed-session`). A hint only, for the checks
 * that decide whether a pass is owed without a read of their own (a release,
 * a touch, the drain's exit): what starts a routed task is the claim's own
 * hold, written in one compare-and-swap on the session's record, never this.
 * Dropped once a board's read finds none held.
 */
const heldElsewhere = new Map<string, ReadonlySet<string>>();

const heldKeyOf = (collection: TaskCollectionRef): string => `${collection.collectionId}\u0000${collection.session ?? ""}`;

/** Keep what a board's pass just read: the sessions held elsewhere, or none. */
function noteHeldElsewhere(collection: TaskCollectionRef, held: ReadonlySet<string>): void {
  if (held.size === 0) heldElsewhere.delete(heldKeyOf(collection));
  else heldElsewhere.set(heldKeyOf(collection), held);
}

/** Whether `task` would run in a session another board's routed task holds. */
function heldByAnotherBoard(task: Task, held: ReadonlySet<string> | undefined): boolean {
  return task.targetSessionId !== undefined && held?.has(task.targetSessionId) === true;
}

// FIX-2083 rule 5.
/**
 * Take each session by id a startable row here would start in (the
 * one-routed-task rule, across boards): for each, the one row of this board that may start
 * there now, or none while another board's routed task holds it. The rows
 * for one session are taken earliest filed first; this board's own rule 5
 * starts one of them at a time anyway.
 */
async function takeTargetSessions(ctx: BlockContext, collection: TaskCollectionRef): Promise<ReadonlyMap<string, string | undefined>> {
  const now = collection.now();
  const lookup = (taskId: string): Task | undefined => collection.get(taskId);
  const rows = collection.list();
  const first = new Map<string, Task>();
  for (const task of rows) {
    const target = task.targetSessionId;
    if (target === undefined || (task.status !== "pending" && task.status !== "in_progress")) continue;
    if (!isStartable(task, rows) || !isClaimable(task, lookup, now)) continue;
    const seen = first.get(target);
    if (seen === undefined || task.createdAt < seen.createdAt) first.set(target, task);
  }
  const taken = new Map<string, string | undefined>();
  for (const [target, task] of first) taken.set(target, await holdRoutedSession(ctx, collection, target, task.id));
  return taken;
}

/**
 * Claims only rows that may start: an unassigned row, or one whose session is
 * busy, on this board or (a session by id) on another, waits on the board. A
 * row for a session by id is claimed only once this board holds that session
 * for it. A claimed row's filed hop count is kept until a user's line in the
 * filer's conversation ({@link keepFiledHopInChain}).
 */
const startableOnly: ClaimOrder = {
  claim: async (collection, workerId, ctx) => {
    const taken = await takeTargetSessions(ctx, collection);
    noteHeldElsewhere(collection, new Set([...taken].filter(([, id]) => id === undefined).map(([target]) => target)));
    const claimed = await collection.claim(workerId, {
      eligibility: (task, rows) =>
        isStartable(task, rows) && (task.targetSessionId === undefined || taken.get(task.targetSessionId) === task.id)
    });
    return claimed === null ? null : keepFiledHopInChain(ctx, collection, claimed);
  }
};

// FIX-2106.
/**
 * At the claim, in the filer's own pass: a row's filed hop count
 * (`FILED_HOP`) stands until a user's line in the filer's conversation. The
 * record keeps how many user's lines the filer's session had taken at the
 * filing; one more since, and the record is cleared, server-side, and the
 * task's turn runs as a row with none would: at its born-with count, which
 * is the filer's now, or its session's. A message from another chain that
 * moved the filer's session elsewhere is no user's line, and leaves it.
 */
async function keepFiledHopInChain(ctx: BlockContext, collection: TaskCollectionRef, task: Task): Promise<Task> {
  const mark = hopMarkOf(task.metadata?.[FILED_HOP]);
  if (mark === undefined || sessionUserLinesOf(ctx.session.state) <= mark.lines) return task;
  await collection.patchMetadata(task.id, { [FILED_HOP]: null });
  return collection.get(task.id) ?? task;
}

// FIX-2238.
/**
 * A row held before its first start: its filed mark becomes a
 * fresh chain, as {@link heldFromFiling}'s filing writes, keeping the filer's
 * user lines the mark counted. A started row's hold is midway, and keeps its
 * budget; a row with no mark runs at its session's count anyway.
 */
async function freshenFiledHop(ctx: BlockContext, collection: TaskCollectionRef, id: string): Promise<void> {
  const task = collection.get(id);
  const mark = hopMarkOf(task?.metadata?.[FILED_HOP]);
  if (task === undefined || mark === undefined || hasStarted(task)) return;
  await collection.patchMetadata(id, { [FILED_HOP]: { ...freshHopMark(ctx), lines: mark.lines } });
}

// FIX-2238.
/** The filing session's worker, for a session the hand-over opens: where a message to it from there lands. */
function filingWorkerOf(state: unknown): Record<string, string> {
  const worker = (state as Record<string, unknown> | undefined)?.[WORKER_ID_STATE_KEY];
  return typeof worker === "string" && worker.length > 0 ? { [FILING_WORKER_STATE_KEY]: worker } : {};
}

/**
 * Whether a row this board can start is waiting: startable ({@link isStartable})
 * and claimable now (a dead run's row included). Such a row is owed a run of
 * the board; this is the whole of a start's debt (`./ledger`). With `id`, only
 * that row. A row for a session another board's routed task holds, as this
 * ledger's pass last read it, isn't, unless `heldToo`.
 */
function hasStartable(collection: TaskCollectionRef, id?: string, heldToo = false): boolean {
  const now = collection.now();
  const lookup = (taskId: string): Task | undefined => collection.get(taskId);
  const rows = collection.list();
  const held = heldToo ? undefined : heldElsewhere.get(heldKeyOf(collection));
  return rows.some(
    (task) =>
      (task.status === "pending" || task.status === "in_progress") &&
      (id === undefined || task.id === id) &&
      isStartable(task, rows) &&
      !heldByAnotherBoard(task, held) &&
      isClaimable(task, lookup, now)
  );
}

/**
 * A task's ending, heard on its board: the pass, when a row is startable now
 * (a follow-up whose session just freed included). Never fails the caller.
 *
 * A write's trigger, not a touch: the ending was written in the task's own
 * session, after a pass running here may have read the board, so it must not
 * be skipped while that pass runs.
 */
export async function wakeIfStartable(ctx: BlockContext, collection: TaskCollectionRef): Promise<void> {
  if (hasStartable(collection)) await triggerPass(ctx);
}

// FIX-2078.
/**
 * Owe the running session's pass a wake, due in seconds: before a
 * write that owes a start, so a crash after the write leaves the debt a due
 * time. A host that keeps no wakes has the fast path only. Never fails.
 */
async function owePass(ctx: BlockContext): Promise<void> {
  try {
    await requestHostOf(ctx)?.wakes?.owe({ entry: DISPATCH_ENTRY, dueAt: Date.now() + NOTICE_DUE_MS });
  } catch {
    // The fast path still runs.
  }
}

/**
 * The passes this process sent that haven't started, and the ones running, by
 * session, with when. A pass reads the board when it starts, after it waited
 * its turn, so:
 *
 * - **Any trigger skips while a pass waits to start**: that pass reads every
 *   write made before it starts, this one's included. Without this, a burst of
 *   filings lines up a pass each, run one after another.
 * - **A touch that found only startable rows also skips while one runs**: a
 *   touch writes nothing, and every write that made a row startable sent its
 *   own trigger after it, so the running pass read it, or a waiting one will.
 *   A write's trigger doesn't skip for a running pass, which may have read the
 *   board before it landed; nor does a touch that found a debt past due, which
 *   no write sends a pass for.
 *
 * Only where the pass runs in this process (`RequestHost.dispatchRunsHere`):
 * on a host whose passes run on a queue's worker, this process never sees one
 * start, so nothing is skipped there. A write skipped behind a pass that then
 * never starts is still paid: by the wake it owed first, or, on a host that
 * keeps none, by a trigger sent again once {@link PASS_START_GRACE_MS} lapses
 * with that pass still not started.
 *
 * Module state, unlike the pass's own read of its wake and its rounds, which
 * live in its request's state: this is a saving shared by the requests of one
 * process, not something a pass needs to be correct. A lost entry costs one
 * repeated pass; a stale one lapses.
 */
const waitingPasses = new Map<string, number>();
const runningPasses = new Map<string, number>();

/** How long a sent pass counts as waiting to start. */
const PASS_START_GRACE_MS = 5_000;

/** How long a started pass counts as running. */
const PASS_RUN_GRACE_MS = 30_000;

const waitingPassKey = (ctx: BlockContext): string =>
  `${(ctx.session.identity as { tenantId?: string }).tenantId ?? ""}\u0000${ctx.session.identity.id}`;

/**
 * Run the session's pass: dispatch `dispatch` into the running session, as
 * a request of its own, owing its wake first. Never waits for it, and never
 * fails the caller: while a pass runs it waits its turn (one at a time), and
 * past the line's cap the wake covers what it would have done. Skipped while a
 * pass this process sent waits to start, and a touch that found only startable
 * rows (`touch`) also while one runs (see {@link waitingPasses}).
 */
export async function triggerPass(ctx: BlockContext, options: { touch?: boolean } = {}): Promise<void> {
  await owePass(ctx);
  const key = waitingPassKey(ctx);
  const now = Date.now();
  const sent = waitingPasses.get(key);
  const running = runningPasses.get(key);
  const here = requestHostOf(ctx)?.dispatchRunsHere === true;
  const waiting = here && sent !== undefined && now - sent < PASS_START_GRACE_MS;
  if (waiting) {
    // No wake backs this write: if that pass never starts, send again.
    if (options.touch !== true && requestHostOf(ctx)?.wakes === undefined) resendIfNeverStarted(ctx, key, sent!);
    return;
  }
  if (here && options.touch === true && running !== undefined && now - running < PASS_RUN_GRACE_MS) return;
  waitingPasses.set(key, now);
  try {
    const outcome = await dispatchThroughSeam(ctx, {
      type: "internal",
      action: DISPATCH_ENTRY,
      session: { id: ctx.session.identity.id },
      payload: {},
      from: "conversation-board-wake"
    });
    if (!outcome.ok) await notSent(ctx, key, now);
  } catch {
    await notSent(ctx, key, now);
  }
}

/**
 * The pass sent at `sent` never went out (refused, or the send failed). The
 * next trigger tries again; and a write already skipped behind it on a host
 * that keeps no wakes, which no wake backs, gets that trigger now.
 */
async function notSent(ctx: BlockContext, key: string, sent: number): Promise<void> {
  if (waitingPasses.get(key) !== sent) return;
  waitingPasses.delete(key);
  const check = `${key}\u0000${sent}`;
  if (!resendChecks.has(check)) return;
  resendChecks.delete(check);
  await triggerPass(ctx);
}

/** The running session's pass has started: a write's trigger from here on asks for the next one. */
export function notePassStarted(ctx: BlockContext): void {
  const key = waitingPassKey(ctx);
  waitingPasses.delete(key);
  runningPasses.set(key, Date.now());
}

/** The running session's pass has ended. */
export function notePassEnded(ctx: BlockContext): void {
  runningPasses.delete(waitingPassKey(ctx));
}

/** Sends that will check, once the start grace lapses, that the pass sent at `sent` began. */
const resendChecks = new Set<string>();

/**
 * Once the pass sent at `sent` has had {@link PASS_START_GRACE_MS} to start,
 * send another if it still hasn't (its entry is unchanged): the backstop for a
 * write skipped behind it on a host that keeps no wakes. One check per pass.
 */
function resendIfNeverStarted(ctx: BlockContext, key: string, sent: number): void {
  const check = `${key}\u0000${sent}`;
  if (resendChecks.has(check)) return;
  resendChecks.add(check);
  const timer = setTimeout(() => {
    if (!resendChecks.delete(check)) return;
    if (waitingPasses.get(key) !== sent) return;
    waitingPasses.delete(key);
    void triggerPass(ctx).catch(() => undefined);
  }, Math.max(0, sent + PASS_START_GRACE_MS - Date.now()));
  (timer as { unref?: () => void }).unref?.();
}

/** Whether any debt on the board is past its due time: the touch runs the pass for it. */
function hasPastDue(rows: readonly Task[], now: number): boolean {
  return rows.some((row) => {
    const notice = noticeDueAt(row);
    if (notice !== undefined && notice <= now) return true;
    if (row.cascadeOwed != null && row.cascadeOwed.due <= now) return true;
    if ((row.resumeOwed === true || row.cancelOwed === true) && row.updatedAt + NOTICE_DUE_MS <= now) return true;
    // A held question past a deadline the host set (FIX-2133): the pass closes it.
    const held = nextHoldDue(row);
    return held !== undefined && held <= now;
  });
}

// FIX-2894.
/** Told to a filing turn whose delegates include ones whose flows declare what their tasks take, by name. */
const declaredInputLine = (workers: readonly string[]): string =>
  `Before you file a task for ${workers.map((worker) => JSON.stringify(worker)).join(", ")}, call listDelegates first and read that delegate's \`inputSchema\`: ` +
  "a JSON Schema of the fields its tasks take. Send the task's `input` in exactly that shape, using the field descriptions to choose each value. " +
  "A task that doesn't fit is refused, naming the field.";

/** The most rounds of drain and repair one pass runs. */
const MAX_PASS_ROUNDS = 3;

// FIX-2083.
/**
 * How long a routed task waits before its board looks again at a session
 * another board's routed task holds: that board, not this one,
 * hears the holder end.
 */
const HELD_ELSEWHERE_RETRY_MS = 5_000;

/**
 * What one pass keeps between its steps, in its own request's state (so a
 * failed or aborted pass leaves nothing behind, and a pass resumed elsewhere
 * reads it back): the wake as read at its start, settled at its end against
 * that version, the rounds run so far, and when the plan ledger's next debt
 * falls due (a resume owed to a drain parked on a step in its own session),
 * which the settle keeps. Correctness rests on this. The
 * process-wide record of passes sent and running ({@link notePassStarted})
 * is only a saving, and lives in module state for that reason.
 */
const passStateSchema = z.object({
  passWake: z.object({ dueAt: z.number(), landBy: z.number(), version: z.number() }).optional(),
  passRounds: z.number().optional(),
  passPlanDue: z.number().optional(),
  passMessagesDue: z.number().optional()
});

/**
 * Build a conversation's task board and everything a flow carrying it
 * declares: the drain behind the run entry, the tools for the model's turn,
 * the actions, and the ledger.
 */
export function defineConversationBoard(options: ConversationBoardOptions) {
  const heldAsTurnSays = <T extends TaskInit>(ctx: BlockContext, init: T): T => heldAs(options.holdsFiling, ctx, init);
  /** The roster the task tools and actions check an assignee against: the delegates. */
  const roster: AssigneeRosterSource = async (ctx) => rosterOf(await options.delegates(ctx));

  // FIX-1802 D1.
  /**
   * Whether the running session files for a delegate now: one
   * of its delegates takes a task, read from its list as it stands. A worker
   * that works steps files them whatever its delegates (`turnFiles`).
   */
  const files = async (ctx: BlockContext): Promise<boolean> => (await options.delegates(ctx)).available.size > 0;

  // FIX-2894; FIX-2333.
  /**
   * What the filing check reads in the running session, for one write: a
   * worker's flow is its flow as this session's delegates have it, and the
   * project rule is the one `runProjectOf` reads, in the same order (its
   * `no-project` stays the backstop: a change to one belongs in the other).
   * A project is the filer's workstream; a `target`'s (a target names a
   * workstream a delegate leads, and a workstream is always in a project);
   * the one the row is stamped with (a follow-up's root's, or an edited
   * row's own); or one the task names, whose shape and existence the run
   * checks.
   *
   * @param subject The filing, or the row an edit changes, the project rule reads.
   * @param own The session's project, written over one the input names before the parse.
   */
  const inputLookup = (
    ctx: BlockContext,
    ref: TaskCollectionRef,
    subject: Pick<TaskInit, "target" | "followUpOf"> & { readonly task?: Task },
    own?: ProjectAddressRef,
    self?: string
  ): InputLookup => ({
    // One snapshot of the worker: a delegate of this session now, on the flow its record names. A step's worker is
    // the session's own, on this flow. A record whose flow isn't the one the session's delegates have is moving
    // under the check: it resolves to nothing, so the write is refused rather than checked against two answers.
    worker: async (assignee) => {
      const delegateFlow = assignee === self ? options.flowKind : (await options.delegates(ctx)).available.get(assignee);
      if (delegateFlow === undefined) return undefined;
      const record = await options.workerOf?.(ctx, assignee);
      if (record !== undefined && record.flow !== delegateFlow) return undefined;
      return { id: assignee, flow: delegateFlow, config: record?.config ?? {} };
    },
    declarationOf: (flow) => options.taskInputOf?.(flow),
    hasProject: async (input) => {
      if (subject.target !== undefined) return true;
      // A follow-up runs where its root ran, with its worker and its target (`withFollowUpPlacement`).
      const named = subject.followUpOf === undefined ? undefined : ref.get(subject.followUpOf);
      const root = named?.followUpOf === undefined ? named : ref.get(named.followUpOf);
      if (root?.target !== undefined) return true;
      if (filingWorkstreamOf(ctx.session.state) !== undefined) return true;
      if (subject.task !== undefined && isStamped(subject.task)) {
        if (filedProjectOf(subject.task) !== undefined) return true;
      } else if ((await filedProjectFor(ctx, named)).stamp !== null) return true;
      return namesProject(input);
    },
    noProject: (assignee) =>
      `"${assignee}" works in a project's files, and this conversation has no project for it to work in. Nothing was filed. ${SET_THE_FILERS_PROJECT}`,
    ...(own === undefined ? {} : { rewrite: (input: TaskInputRecord) => ownProjectIn(input, own) as TaskInputRecord })
  });

  /**
   * The filing check for `init`, filed for `assignee` (a follow-up's is its
   * root's worker): its checked input and stamp, or `undefined` for a task
   * that waits unassigned or is for a flow that declares nothing.
   */
  const checkInitInput = async (ctx: BlockContext, ref: TaskCollectionRef, init: TaskInit, assignee: string | undefined, self?: string): Promise<CheckedInput | undefined> => {
    if (assignee === undefined) return undefined;
    const root = init.followUpOf === undefined ? undefined : ref.get(init.followUpOf);
    const { own } = await filedProjectFor(ctx, root);
    return checkFiledInput(inputLookup(ctx, ref, init, own, self), ctx, assignee, init.input, undefined, followUpIn(ref, init));
  };

  // FIX-2082 D2.
  /**
   * The hand-over of a step filed `session: "new"`: to the
   * worker's own `work` entry, in a session keyed by the step and the worker,
   * born naming the worker, the conversation its steps are filed in, this
   * flow, the step, and its place in the chain, one board deeper. All
   * server-written: the claim the plan board took, and this session's state.
   */
  const stepAddress: DispatchAddress = {
    type: "task",
    action: WORKER_TASK_ENTRY,
    session: {
      by: async (task) => ({ key: taskSessionKey(task.taskId, task.assignee) })
    },
    state: async (task, ctx) => {
      const filing = await filingSessionIdOf(ctx.session);
      const workstream = filingWorkstreamOf(ctx.session.state);
      // The session's project, or, in a delegate's ongoing session, the held task's (FIX-2161).
      const project = (await filingProjectStampOf(ctx)) ?? undefined;
      return {
        [WORKER_ID_STATE_KEY]: task.assignee,
        [FILING_SESSION_STATE_KEY]: filing,
        [FILING_FLOW_STATE_KEY]: options.flowKind,
        ...filingWorkerOf(ctx.session.state),
        [TASK_ID_STATE_KEY]: task.taskId,
        [TASK_CHAIN_STATE_KEY]: chainOfFiling(ctx, filing, task.taskId).birth,
        ...carriedHopState(ctx.session.state),
        [TASK_FLOW_STATE_KEY]: options.flowKind,
        ...(workstream === undefined ? {} : { [FILING_WORKSTREAM_STATE_KEY]: workstream }),
        ...(project === undefined ? {} : { [FILING_PROJECT_STATE_KEY]: project }),
        ...carriedSessionFields(options.sessionFields ?? {}, ctx.session.state)
      };
    }
  };
  const stepToOwnSession = markDispatcher(
    handler({
      name: "plan-step-dispatch",
      inputSchema: z.unknown(),
      outputSchema: z.unknown(),
      execute: () => {
        throw new Error("A step's hand-over runs through its plan board, never on its own.");
      }
    }),
    stepAddress
  );

  // FIX-2076.
  /** The flow's planning: its turns, wrapped so the steps they file run in their request. */
  // FIX-2113.
  /**
   * After a request worked its plan and answered: the notices this
   * session turned away while that turn waited on its own step
   * (`anotherTurnWaitsOnItsPlan`) are sent now, past their backoff, by the
   * session's pass. After the task's check, so they run after this turn,
   * one turn at a time.
   */
  const sendWaitingNotices = handler({
    name: "conversation-plan-send-waiting-notices",
    inputSchema: z.unknown(),
    resources: { ...conversationLedgerResources },
    execute: async (_input, ctx) => {
      await afterTaskCheck(ctx, async () => {
        const own = await conversationLedgerAt(ctx);
        const owed = (own?.list() ?? []).filter((row) => noticeDueAt(row) !== undefined);
        if (own === undefined || owed.length === 0) return;
        for (const row of owed) {
          const patch = resendNowPatch(row);
          if (Object.keys(patch).length > 0) await own.patchMetadata(row.id, patch);
        }
        await triggerPass(ctx);
      });
    }
  });

  const planning = definePlanning({ newSession: stepToOwnSession, afterPlan: sendWaitingNotices });

  /** The worker this request's turn was verified to run as, when steps are worked on this flow. */
  const stepper = (ctx: BlockContext): string | undefined => (planning.wired() ? verifiedWorkerOf(ctx.session) : undefined);

  /** A turn's roster: the board's, with the worker itself when it works steps. */
  const turnRoster: AssigneeRosterSource = async (ctx) => {
    const base = await roster(ctx);
    const self = stepper(ctx);
    return self === undefined ? base : withSelf(base, self);
  };

  // FIX-2076 D1.
  /** Whether a turn gets the task tools: it files for a delegate, or it works steps for itself. */
  const turnFiles = async (ctx: BlockContext): Promise<boolean> => stepper(ctx) !== undefined || (await files(ctx));

  // The hand-over: every row to `work` on its delegate's flow, in a task
  // session keyed by the task and the worker. Built as an address rather than
  // through `dispatcher()`, whose per-task target is held to a "per-task"
  // session, keyed by the task alone: a reassign would then re-enter a session
  // named for the first worker, and run as it. Keying by the worker too keeps
  // one session to one task and one worker, which is the rule's own reason.
  const handedFlowOf = handoverFlowReader((ctx) => options.delegates(ctx));
  const address: DispatchAddress = {
    type: "task",
    // Every row, a routed task's included, goes to `work`.
    action: WORKER_TASK_ENTRY,
    session: {
      // The board's dispatch computes it while the claim it took is still on
      // its worker body's state: the assignee is the one the row was claimed
      // with, which the board freezes while an attempt holds it.
      by: async (task, ctx) => {
        const claim = claimOf(ctx);
        const worker = claim?.assignee;
        if (worker === undefined) {
          throw new Error(`Task "${task.taskId}" names no delegate, so it has no session to run in.`);
        }
        // A task filed `session: "ongoing"` runs in the delegate's session for
        // this conversation (FIX-2080), or in the workstream session its
        // filing resolved (FIX-2083), read off the row the board claimed.
        const setting = await sessionSettingOf(ctx, task.taskId);
        if (setting.session === "ongoing") {
          return setting.targetSessionId !== undefined
            ? { id: setting.targetSessionId }
            : { key: `delegate:${delegateKey({ worker })}` };
        }
        // A follow-up runs in the session of the task it follows (FIX-1817):
        // keyed by that root task, from the claim, never from input.
        return { key: taskSessionKey(claim?.followUpOf ?? task.taskId, worker) };
      }
    },
    // Re-run the check at hand-over: a delegate (or, for a task session's
    // pieces, a roster worker) fired, removed or moved to a flow that takes
    // no tasks since the filing is refused here, with the claim held, so the
    // task fails and the conversation hears it.
    // One read of the delegates per hand-over gives both the flow dispatched to and the flow the session opened
    // is born naming (`state` below), so the two can't disagree (FIX-2894).
    flowKind: async (task, ctx) => handedFlowOrRefuse(await handedFlowOf(ctx, task.taskId, task.assignee), task.taskId, task.assignee),
    // The task session is born naming its worker, the task, the session
    // that filed it and the flow that session runs on, its own flow, and its
    // place in the chain (the board its task is on, and the chain's top),
    // each a readonly field the worker flow's create check confirms; all
    // from server-written data. A filer that works for a workstream (its
    // lead's session, or a task filed from one) passes the workstream down,
    // so a coding run in the task session finds its project (FIX-1793 S6);
    // one that belongs to a project (a project's conversation, or a task
    // filed from one) passes the project down the same way. A workstream's
    // session, by id, is never created.
    state: async (task, ctx) => {
      const filing = await filingSessionIdOf(ctx.session);
      // Always written: a hand-over that resolves no flow is refused by name, so no session is born without `taskFlow`.
      const flow = handedFlowOrRefuse(await handedFlowOf(ctx, task.taskId, task.assignee), task.taskId, task.assignee);
      // The delegate's ongoing session for the conversation works no one
      // task (FIX-2080): born naming its worker, the worker, conversation and
      // flow that filed into it, and no task or task-chain place. It counts
      // its messages on in its filer's budget (FIX-2238), so its notices,
      // steers and posts never start a fresh one. One that exists keeps its
      // own state.
      if ((await sessionSettingOf(ctx, task.taskId)).session === "ongoing") {
        return {
          [WORKER_ID_STATE_KEY]: task.assignee,
          [FILING_SESSION_STATE_KEY]: filing,
          [FILING_FLOW_STATE_KEY]: options.flowKind,
          ...filingWorkerOf(ctx.session.state),
          ...carriedHopState(ctx.session.state),
          [TASK_FLOW_STATE_KEY]: flow,
          ...carriedSessionFields(options.sessionFields ?? {}, ctx.session.state)
        };
      }
      // The session's task: a follow-up's root, though the root's own
      // hand-over has already opened it, so this is only ever the root.
      const taskId = claimOf(ctx)?.followUpOf ?? task.taskId;
      const workstream = filingWorkstreamOf(ctx.session.state);
      const project = await handedProjectOf(ctx, taskId);
      return {
        [WORKER_ID_STATE_KEY]: task.assignee,
        [FILING_SESSION_STATE_KEY]: filing,
        [FILING_FLOW_STATE_KEY]: options.flowKind,
        ...filingWorkerOf(ctx.session.state),
        [TASK_ID_STATE_KEY]: taskId,
        ...(await handedTitleOf(ctx, taskId)),
        [TASK_CHAIN_STATE_KEY]: chainOfFiling(ctx, filing, taskId).birth,
        // The filer's worker-message hop count and chain (FIX-1989): a
        // message from the task counts on in the exchange of the turn that
        // filed it. Never the task chain's.
        ...carriedHopState(ctx.session.state),
        [TASK_FLOW_STATE_KEY]: flow,
        ...(workstream === undefined ? {} : { [FILING_WORKSTREAM_STATE_KEY]: workstream }),
        ...(project === undefined ? {} : { [FILING_PROJECT_STATE_KEY]: project }),
        ...carriedSessionFields(options.sessionFields ?? {}, ctx.session.state)
      };
    }
  };
  const dispatchToDelegate = markDispatcher(
    handler({
      name: "conversation-board-dispatch",
      inputSchema: z.unknown(),
      outputSchema: z.unknown(),
      execute: () => {
        throw new Error("The conversation board's dispatch runs through the board, never on its own.");
      }
    }),
    address
  );

  const board = taskBoard({
    name: "conversation-tasks",
    boardId: CONVERSATION_LEDGER_ID,
    // Every row goes to a delegate's session; the run doesn't wait on one.
    mode: "delegation",
    collection: conversationLedger,
    workers: {},
    defaultWorker: dispatchToDelegate as never,
    claimOrder: startableOnly,
    // Exit once nothing this run can start is waiting. An unassigned row
    // waits on the board for `updateTask({ assignee })`, so a run must not wait on it.
    onIdle: "wait",
    shouldExit: (collection) => !hasStartable(collection)
  });

  /**
   * The chain's half of a filing, shared by a task for a delegate and a step:
   * the row's id, minted now so its place is reserved first, and its entry
   * reserved under the chain's top. A filing that opens a session (a task for
   * a delegate) is refused one board past the deepest; a step opens none, so
   * it adds no depth and skips that check. Call `markAdded` once the add lands.
   */
  const reserveFiling = async (
    ctx: BlockContext,
    ledger: TaskCollectionRef,
    filing: string,
    init: TaskInit,
    opensSession: boolean
  ): Promise<{ id: string; markAdded: () => Promise<void> }> => {
    const id = init.id ?? newTaskId();
    const chain = chainOfFiling(ctx, filing, id);
    if (opensSession && chain.depth > MAX_TASK_DEPTH) {
      // The board one past the deepest takes no task.
      throw new TaskCapExceededError({ cap: "total", limit: MAX_TASK_DEPTH, attempted: chain.depth, collectionId: ledger.collectionId });
    }
    const entry = chainEntryKey(filing, id);
    const top = chain.top;
    if (top !== undefined) {
      await reserveInChain(ctx, {
        top,
        entry,
        limit: options.chainLimit?.() ?? DEFAULT_TASK_CHAIN_LIMIT,
        now: ledger.now(),
        collectionId: ledger.collectionId
      });
    }
    return { id, markAdded: async () => (top === undefined ? undefined : markAddedInChain(ctx, top, [entry])) };
  };

  /**
   * The ledger the tools and actions write through: the running session's
   * own board, guarded. A filing past the chain's limits is refused before
   * anything is written. A filing or an assign that leaves a row startable
   * wakes the board, and a retried one wakes it again; so does an answer. No
   * caller write reaches a notice marker or a split marker. A write that ends
   * a split task cancels its open pieces, down the chain.
   */
  const guarded = (ctx: BlockContext, ref: TaskCollectionRef, filing: string): TaskCollectionRef => {
    // The worker itself is no delegate: its step is a plan row (`withSteps`,
    // which takes such a filing before it reaches here), never a child session
    // of itself (FIX-2076).
    const self = verifiedWorkerOf(ctx.session);
    const fromTaskSession = typeof ctx.session.state[TASK_ID_STATE_KEY] === "string";
    // FIX-2080.
    /**
     * Every check a row passes before anything is written: the
     * worker isn't its own delegate, a task's session asks for neither
     * conversation setting, and the board takes the settings asked for. A
     * batch runs these for every row before its first add, and passes its
     * rows as `filedWith`: a follow-up's root filed in the same batch has
     * never run.
     */
    const checkFiling = (init: TaskInit, filedWith?: ReadonlyMap<string, TaskInit & { id: string }>): void => {
      if (self !== undefined && init.assignee === self) throw stepFromItsOwnTurn(self);
      assertFilingCallerContext(init, { fromTaskSession });
      assertFilingSettings(init, CONVERSATION_BOARD_SETTINGS, ref.collectionId);
      assertFollowUpHasRun(init, (id) => filedWith?.get(id) ?? ref.get(id));
    };
    // FIX-2083.
    /**
     * A workstream's record: a task naming a target names one of
     * the filer's records with it; a worker that is only a workstream here
     * takes no task without one. Then the target's session, resolved now and
     * written on the row, server-side. Read per filing, from the list as it
     * stands.
     */
    const withTarget = async (init: TaskInit): Promise<TaskInit> => {
      // A follow-up runs where its root ran, and the ledger writes the root's
      // workstream on it (FIX-2111): there is no target to choose or resolve.
      if (init.followUpOf !== undefined) return init;
      const { records } = await options.delegates(ctx);
      // The assignee the row will have: the one named, or the one the board
      // gives a row with none (the conversation's only task-taking delegate).
      const assignee = init.assignee ?? (await soleDelegate());
      if (init.target === undefined) {
        assertTargetFits(records, assignee, undefined, "filed");
        return init;
      }
      if (!records.some((record) => record.target !== undefined)) {
        throw new TaskWriteRefusedError(
          "target_unavailable",
          `target names a workstream a delegate leads here, and none of this conversation's delegates leads one. Leave target out. Nothing was filed.`
        );
      }
      if (assignee === undefined || !records.some((record) => record.worker === assignee && record.target === init.target)) {
        throw new TaskWriteRefusedError(
          "target_not_a_delegate",
          `no delegate here is "${assignee ?? "(no assignee)"}" for workstream "${init.target}". ` +
            `Read your delegates with listDelegates, and name an assignee with the target its record names. Nothing was filed.`
        );
      }
      const resolved = await resolveWorkstreamTarget(ctx, { worker: assignee, target: init.target });
      if ("problem" in resolved) {
        throw new TaskWriteRefusedError("target_unreachable", `workstream "${init.target}" can't take it now: ${resolved.problem}. Nothing was filed.`);
      }
      return { ...init, assignee, targetSessionId: resolved.sessionId };
    };
    // FIX-2894.
    /**
     * The filing check for a row about to be filed here: against the flow
     * of the worker it goes to (a follow-up's root's, the one named, or the
     * conversation's only task-taking delegate), before anything is reserved
     * or written.
     */
    const checkedFor = async <T extends TaskInit>(init: T): Promise<{ init: T; checked: CheckedInput | undefined }> => {
      // The worker the task goes to is read once and written on it: the one it is checked for is the one it is
      // stored for, whatever the conversation's delegates become while the flow's hooks run. A follow-up's is its
      // root's, and one naming another is refused.
      const followed = withRootWorker(ref, init);
      const assignee = followed.assignee ?? (followed.followUpOf === undefined ? await soleDelegate() : undefined);
      const pinned = assignee !== undefined && followed.assignee === undefined ? { ...followed, assignee } : followed;
      return { init: pinned, checked: await checkInitInput(ctx, ref, pinned, assignee) };
    };
    // FIX-2894.
    /** An edit of a row's settings: its input and worker through the filing check, on one revision of the row. */
    const checkedEdit = (id: string, patch: Parameters<TaskCollectionRef["patchSettings"]>[1]): Promise<TaskWriteOutcome> => {
      const edited = ref.get(id);
      return checkedPatch(inputLookup(ctx, ref, { target: edited?.target, followUpOf: edited?.followUpOf, ...(edited === undefined ? {} : { task: edited }) }), ctx, ref, id, patch, (i, p) =>
        ref.patchSettings(i, p)
      );
    };
    /** The conversation's only task-taking delegate, which a row filed with no assignee goes to; none with none or several. */
    const soleDelegate = async (): Promise<string | undefined> => {
      return soleTaskDelegate(await options.delegates(ctx));
    };
    // FIX-2083.
    /**
     * A reassign (`setAssignee`) keeps the row's workstream rule: a row naming a
     * target goes only to that target's lead, and a row naming none to no
     * worker that is only a workstream here.
     */
    const assertReassignable = async (id: string, assignee: string): Promise<void> => {
      const row = ref.get(id);
      if (row === undefined || row.assignee === assignee) return;
      const { records } = await options.delegates(ctx);
      assertTargetFits(records, assignee, row.target, "reassigned");
    };
    // FIX-2129.
    /**
     * In a task session, refuse a filing once the task it would be a piece of
     * is cancelled, before anything is reserved or written.
     */
    const refuseUnderCancelledTask = async (): Promise<void> => {
      const owner = await pieceOwnerOf(ctx);
      if (owner !== undefined) await refuseIfParentCancelled(ctx, owner, conversationLedgerAt);
    };
    /** Add one checked row under its chain reservation, with its checked input and stamp when its flow declares one. */
    const fileReserved = async (init: TaskInit, reserved: { id: string; markAdded: () => Promise<void> }, checked?: CheckedInput): Promise<Task> => {
      const { id, markAdded } = reserved;
      // The worker was read once, before the check (`checkedFor`): an unassigned task went to the
      // conversation's only delegate then, or, with none or several, waits on the board until it is
      // assigned. It is never read again here, after the awaits since (FIX-2894).
      const assignee = init.assignee;
      // In a task session, the row is a piece of the task it was filed for:
      // server-written, so the task's cascade reaches only its own pieces.
      const owner = await pieceOwnerOf(ctx);
      const given = callerMetadata(init.metadata);
      // A follow-up runs in its root's session, so it keeps the root's
      // project even after the conversation's changes (FIX-2161).
      const root = init.followUpOf === undefined ? undefined : ref.get(init.followUpOf);
      const { stamp: project, own } = await filedProjectFor(ctx, root, init.input);
      // The filing turn's hop count, which the task's turn starts at
      // (FIX-2106); a task held from its filing starts a fresh chain (FIX-2238).
      const metadata = {
        ...(given ?? {}),
        ...heldMarker(options.holdsFiling, ctx, init),
        ...(owner === undefined ? {} : { [PIECE_OF]: owner }),
        [FILED_HOP]: heldFromFiling(init) ? freshHopMark(ctx) : turnHopMark(ctx),
        [FILED_PROJECT]: project,
        ...(await serverFieldsStamp(ctx, options.sessionFields ?? {})),
        // The links the user typed on this turn, for a coding run's replies (FIX-2831 D2).
        ...operatorLinksStamp(ctx),
        ...(checked === undefined ? {} : { [FILLED_FOR]: checked.filledFor })
      };
      // A checked input had the session's project written over a named one before its parse.
      const input = checked === undefined ? ownProjectIn(init.input, own) : checked.input;
      // The task this piece is for learns where its session is first, so its
      // ending's cascade can reach the piece (FIX-2080 D2).
      if (owner !== undefined) await stampFiledMarker(ctx, owner, conversationLedgerAt);
      // A start owed has a due time before the row exists (FIX-2078).
      await owePass(ctx);
      const added = await ref.createTask({
        ...init,
        ...(input !== undefined ? { input } : {}),
        id,
        // A conversation-result task has one attempt (FIX-2080).
        maxAttempts: init.maxAttempts ?? (init.resultTo === "conversation" ? 1 : TASK_ATTEMPTS),
        ...(assignee !== undefined ? { assignee } : {}),
        metadata,
        // The task this piece is for, server-written (FIX-2081): `listTasks({ filedByTask })` reads it.
        ...(owner !== undefined ? { filedByTask: owner } : {})
      });
      await markAdded();
      if (owner !== undefined && (await cancelIfParentEnded(ctx, owner, ref, added.id, conversationLedgerAt))) {
        return ref.get(added.id) ?? added;
      }
      if (added.status !== "held" && isStartable(added, ref.list())) await triggerPass(ctx);
      return added;
    };
    const createTask: TaskCollectionRef["createTask"] = async (asFiled) => {
      // A caller never writes the session a target resolved to.
      const { targetSessionId: _resolved, ...asked } = asFiled;
      const init = heldAsTurnSays(ctx, asked);
      checkFiling(init);
      // On a turn routing a message, a filing whose result goes to the
      // conversation is a routed task: its layer attaches the message.
      // One at a time: a batch on such a turn files plain tasks.
      if (init.resultTo === "conversation" && options.routes?.routing(ctx) === true) return writeTaskLine(ctx, await options.routes.file(ctx, init));
      const { init: targeted, checked } = await checkedFor(await withTarget(init));
      await refuseUnderCancelledTask();
      return writeTaskLine(ctx, await fileReserved(targeted, await reserveFiling(ctx, ref, filing, targeted, true), checked));
    };
    /**
     * The options a write on this board presents: a claim the running
     * session holds on a row of another board (a task session's own task)
     * asks nothing of this one, so it is left off.
     */
    const ownClaim = (guards: unknown): unknown => {
      const claim = (guards as { claim?: { session?: string; collectionId?: string } } | undefined)?.claim;
      // A step's claim, held by its inline turn (FIX-2076), is on another ledger too.
      return claim !== undefined && (claim.session !== ref.session || claim.collectionId !== ref.collectionId)
        ? { ...(guards as object), claim: undefined }
        : guards;
    };
    /** A write that may end a top task: its chain's count goes with it. */
    const ending =
      (write: (id: string, ...rest: any[]) => Promise<TaskWriteOutcome>) =>
      async (id: string, ...rest: any[]): Promise<TaskWriteOutcome> => {
        const before = ref.get(id);
        const last = rest.length - 1;
        const args = last >= 0 && rest[last] !== null && typeof rest[last] === "object" ? [...rest.slice(0, last), ownClaim(rest[last])] : rest;
        const outcome = await write(id, ...args);
        // A top task ended here takes its chain's count with it.
        const after = ref.get(id);
        if (taskChainOf(ctx) === undefined && after !== undefined && isTerminalStatus(after.status) && before?.status !== after.status) {
          await deleteChain(ctx, { partition: filing, taskId: id });
        }
        return outcome;
      };
    // FIX-2086; FIX-2133 D3.
    /**
     * After an answer or a deadline closed a question on `id`: a running row
     * that now owes its turn has that turn started in its session (a wake,
     * the steer turn), and a row now startable starts the board, whose
     * claim takes either. Whichever claims first wins.
     */
    const goOnAfterAnswer = async (id: string): Promise<void> => {
      const after = ref.get(id);
      if (after?.turnOwed === true && after.assignee !== undefined) {
        await startOwedSteerTurn(ctx, after, (await options.delegates(ctx)).available.get(after.assignee));
      }
      if (hasStartable(ref, id)) await triggerPass(ctx);
    };
    return {
      ...ref,
      createTask,
      complete: ending(ref.complete.bind(ref)) as TaskCollectionRef["complete"],
      fail: ending(ref.fail.bind(ref)) as TaskCollectionRef["fail"],
      cancel: ending(ref.cancel.bind(ref)) as TaskCollectionRef["cancel"],
      // A release or a settings change that leaves a row startable starts the board.
      async release(id) {
        await owePass(ctx);
        const outcome = await ref.release(id);
        if (outcome.outcome !== "declined" && hasStartable(ref, id)) await triggerPass(ctx);
        return outcome;
      },
      // A retry (FIX-2383) leaves the row waiting again: one now startable starts the board, as a release does.
      ...(ref.retry === undefined
        ? {}
        : {
            async retry(id: string) {
              // A retry of a cancelled inferred task the user never said yes to would start work its
              // confirm never released (a No cancels before any answer is kept). Filed again, it waits on their yes.
              const task = ref.get(id);
              if (task?.status === "cancelled" && task.metadata?.[INFERRED_FORWARD_METADATA] !== undefined && !saidYes(task)) {
                throw new TaskWriteRefusedError(
                  "inferred_needs_a_yes",
                  `task "${id}" was inferred from an event nobody asked about, and was cancelled before the user said yes, so it can't be retried. File it again; it waits on their yes. Nothing was changed.`
                );
              }
              await owePass(ctx);
              const outcome = await ref.retry!(id);
              if (outcome.outcome === "recorded" && hasStartable(ref, id)) await triggerPass(ctx);
              return outcome;
            }
          }),
      // A steer (FIX-2086), a routed task's included (FIX-2083): one that
      // leaves the task waiting on it (it ran nothing, waiting on its filed
      // work), or that answered its external wait (FIX-2578), starts the turn
      // it is owed, in the task's session, as a line's does (`./steer`).
      ...(ref.steer === undefined
        ? {}
        : {
            async steer(id: string, steer: Parameters<NonNullable<TaskCollectionRef["steer"]>>[1]) {
              const outcome = await ref.steer!(id, steer);
              const after = ref.get(id);
              if (outcome.outcome === "recorded" && (after?.keptOpenBy === "steer" || after?.turnOwed === true) && after.assignee !== undefined) {
                // Kept, but no turn runs it: say so, so the sender isn't told it is under way. Only this path has a
                // sender to tell: an answer's turn (`goOnAfterAnswer`) has none, and a line in the task's own session
                // (`./steer`) is in the session the turn starts in.
                if (!(await startOwedSteerTurn(ctx, after, (await options.delegates(ctx)).available.get(after.assignee)))) {
                  return { outcome: "recorded" as const, note: STEER_TURN_NOT_STARTED };
                }
              }
              return outcome;
            }
          }),
      // An answer (FIX-2133): the last one lets the work go on. A task that
      // hasn't started is startable, which starts the board; a running one
      // owes its next turn on the same attempt, which the claim takes (D3),
      // and the turn's own start in its session only takes it sooner.
      ...(ref.answer === undefined
        ? {}
        : {
            async answer(id: string, answer: Parameters<NonNullable<TaskCollectionRef["answer"]>>[1]) {
              await owePass(ctx);
              const outcome = await ref.answer!(id, answer);
              if (outcome.outcome === "recorded") await goOnAfterAnswer(id);
              return outcome;
            }
          }),
      ...(ref.payHoldDeadlines === undefined
        ? {}
        : {
            async payHoldDeadlines() {
              const paid = await ref.payHoldDeadlines!();
              // Only the rows whose questions just closed go on.
              for (const id of paid) await goOnAfterAnswer(id);
              return paid;
            }
          }),
      // The one guarded edit (FIX-2080, FIX-2081): the field table holds inside
      // the write. An assignee is a delegate, never the worker itself;
      // metadata keeps its server-written keys. An edit that leaves a row
      // startable starts the board.
      async patchSettings(id, patch) {
        if (self !== undefined && patch.assignee === self) throw filedApart(id);
        const metadata = patch.metadata === undefined ? undefined : (callerMetadata(patch.metadata) ?? {});
        await owePass(ctx);
        // An edit of a row's input or worker is the filing check, on one revision of the row (FIX-2894).
        const outcome = await checkedEdit(id, metadata === undefined ? patch : { ...patch, metadata });
        // Held before its first start, a task is held from its filing: released,
        // it starts a fresh chain, as one filed held does (FIX-2238).
        if (outcome.outcome !== "declined" && patch.held === true) await freshenFiledHop(ctx, ref, id);
        if (outcome.outcome !== "declined" && hasStartable(ref, id)) await triggerPass(ctx);
        return outcome;
      },
      async createTasks(inits) {
        // A refused batch files nothing (FIX-2080): every row's checks, the
        // batch's ids (unique, and none already filed), its dependencies (its
        // own ids count) and every row's place in the chain come first. A
        // reservation a later refusal strands lapses with its lease. Then each
        // row is added after the rows it depends on.
        assertUniqueIds(inits);
        assertIdsFree(inits, (id) => ref.get(id));
        // A caller never writes the session a target resolved to.
        const unresolved = inits.map(({ targetSessionId: _resolved, ...init }) => ({ ...heldAsTurnSays(ctx, init), id: init.id ?? newTaskId() }));
        const ordered = dependencyOrder(unresolved);
        const filedWith = new Map(ordered.map((init) => [init.id, init]));
        for (const init of ordered) checkFiling(init, filedWith);
        const batch: Array<TaskInit & { id: string }> = [];
        const targeted: Array<TaskInit & { id: string }> = [];
        for (const init of ordered) targeted.push({ ...(await withTarget(init)), id: init.id });
        // Every row's input is checked before the first add: one that doesn't fit files none of them.
        const checked = new Map<string, CheckedInput | undefined>();
        for (const init of targeted) {
          const done = await checkedFor(init);
          batch.push(done.init);
          checked.set(init.id, done.checked);
        }
        // As stored now, so one another request ended is refused before reserveFiling (FIX-2114).
        // A backing with no `refresh` must serve `get` committed across requests.
        const filed = new Set(batch.map((init) => init.id));
        for (const depId of new Set(batch.flatMap((init) => init.deps ?? []))) {
          if (!filed.has(depId)) await ref.refresh?.(depId);
        }
        assertDepsFileable(batch, (id) => ref.get(id));
        await refuseUnderCancelledTask();
        const reserved: Array<{ id: string; markAdded: () => Promise<void> }> = [];
        for (const init of batch) reserved.push(await reserveFiling(ctx, ref, filing, init, true));
        const added: Task[] = [];
        for (const [i, init] of batch.entries()) added.push(await fileReserved(init, reserved[i]!, checked.get(init.id)));
        return added;
      },
      async setAssignee(id, assignee) {
        if (self !== undefined && assignee === self) throw filedApart(id);
        await assertReassignable(id, assignee);
        await owePass(ctx);
        // Every move of a task on the board is the checked edit (FIX-2894 D2), onto an open flow too, where its stamp is cleared.
        const outcome = ref.get(id) !== undefined ? await checkedEdit(id, { assignee }) : await ref.setAssignee(id, assignee);
        // `unchanged` too: an assign retried after a lost wake starts the row.
        if (outcome.outcome !== "declined" && hasStartable(ref, id)) await triggerPass(ctx);
        return outcome;
      },
      async patchMetadata(id, patch) {
        return ref.patchMetadata(id, callerMetadata(patch) ?? {});
      }
    };
  };

  // FIX-2076.
  /**
   * The board as the tools see it, with the session's plan ledger beside it:
   * a filing naming the worker itself goes on the plan ledger as a
   * step, any other to the board; both are listed; a write by id goes to the
   * ledger holding the row. A step counts toward the chain's breadth as a
   * piece does, and adds no depth: it runs in this session.
   *
   * @param routesSelf Whether this caller is the worker's own turn, which may
   *   file a step. Anywhere else a filing naming the worker is refused.
   */
  const withSteps = (
    ctx: BlockContext<PlanRequestState>,
    board: TaskCollectionRef,
    plan: TaskCollectionRef,
    filing: string,
    self: string,
    routesSelf: boolean
  ): TaskCollectionRef => {
    /** Every check a step passes before anything is written. */
    const checkStep = (init: TaskInit): void => {
      if (!routesSelf) throw stepFromItsOwnTurn(self);
      // A step runs in this request, so nothing could confirm it: work a turn's filings wait on goes to a delegate.
      if (options.holdsFiling?.(ctx, init) !== undefined) {
        throw new TaskWriteRefusedError(
          "step_needs_a_yes",
          "what you file on this turn waits on the user's yes, and a step for yourself runs now, so it can't. File it for a delegate; it starts once they say yes. Nothing was filed."
        );
      }
      if (ctx.request?.state?.planStepping === true) {
        throw new TaskWriteRefusedError(
          "no_step_while_stepping",
          "you are working a step, and a step files no step for itself: do this step, and say in your answer what is left. Nothing was filed."
        );
      }
      if (ctx.request?.state?.planAnswering === true) {
        throw new TaskWriteRefusedError(
          "no_step_while_answering",
          "your steps have ended and this turn gives your answer: do the work yourself, or answer. A task for a delegate is still dispatched. Nothing was filed."
        );
      }
      if (init.followUpOf !== undefined) {
        throw new TaskWriteRefusedError(
          "step_follows_nothing",
          "a step for yourself runs here, in this request, and follows up no task. File it without followUpOf. Nothing was filed."
        );
      }
      // A step runs here, or, filed `session: "new"`, in a new session of this
      // worker (FIX-2082 D2): never in an ongoing one.
      if (init.session === "ongoing") {
        throw new TaskWriteRefusedError(
          "step_session_ongoing",
          'a step for yourself runs in this session, or, filed session: "new", in a new session of yours: never in an ongoing one. Nothing was filed.'
        );
      }
      if (init.session === "new" && options.takesOwnTasks?.() !== true) {
        throw new TaskWriteRefusedError(
          "step_session_new_unsupported",
          'a step filed session: "new" runs in a new session of yours, through the entry your flow takes tasks through, and your flow declares none. File it without session to run it here. Nothing was filed.'
        );
      }
      // A step runs in this request, after this turn, so nothing would answer
      // one filed on questions (FIX-2133), as nothing would release one held.
      if (init.questions !== undefined && init.questions.length > 0) {
        throw new TaskWriteRefusedError(
          "step_cannot_hold_questions",
          "a step for yourself runs after this turn, in this request, so it can't wait on the user's answers. Ask them in your answer, or file the task for a delegate with its questions. Nothing was filed."
        );
      }
      // A step runs in this request, after this turn, so nothing would release
      // one filed held (FIX-2080).
      if (init.held === true) {
        throw new TaskWriteRefusedError(
          "step_cannot_be_held",
          "a step for yourself runs after this turn, in this request, so it can't be filed held. File it without held, or file it later. Nothing was filed."
        );
      }
    };
    // FIX-2894.
    /** A step filed `session: "new"`, checked as a filing for the worker's own flow; an inline step stays open. */
    const newSessionStepInput = async (init: TaskInit): Promise<CheckedInput | undefined> =>
      init.session === "new" ? checkInitInput(ctx, plan, init, self, self) : undefined;
    /** Add one checked step under its chain reservation. */
    const fileReservedStep = async (init: TaskInit, reserved: { id: string; markAdded: () => Promise<void> }, checked?: CheckedInput): Promise<Task> => {
      const { id, markAdded } = reserved;
      const given = callerMetadata(init.metadata);
      // A step carries its filer's server fields as a delegate's task does: its own session reads them off it.
      const server = await serverFieldsStamp(ctx, options.sessionFields ?? {});
      const metadata =
        checked === undefined && Object.keys(server).length === 0 ? given : { ...(given ?? {}), ...server, ...(checked === undefined ? {} : { [FILLED_FOR]: checked.filledFor }) };
      // The project the step's own session is handed, so a guess in its input
      // matches it (FIX-2161).
      const input = checked !== undefined ? checked.input : ownProjectIn(init.input, (await filedProjectFor(ctx)).own);
      // A step a task session plans is that task's, server-written (FIX-2081).
      const owner = await pieceOwnerOf(ctx);
      const added = await plan.createTask({
        ...init,
        ...(input !== undefined ? { input } : {}),
        ...(owner !== undefined ? { filedByTask: owner } : {}),
        id,
        assignee: self,
        maxAttempts: init.maxAttempts ?? STEP_ATTEMPTS,
        ...(metadata !== undefined ? { metadata } : {})
      });
      await markAdded();
      return added;
    };
    const fileStep: TaskCollectionRef["createTask"] = async (init) => {
      checkStep(init);
      // A step in a session of its own runs through the worker's own `work` entry, so its input is checked against the worker's own flow (FIX-2894).
      const checked = await newSessionStepInput(init);
      // A step in a session of its own is one board deeper (FIX-2082 D2).
      return fileReservedStep(init, await reserveFiling(ctx, plan, filing, init, init.session === "new"), checked);
    };
    /**
     * Each ledger resolves `deps` only among its own rows, so a dep on the
     * other ledger would never be met: neither a step waiting on a delegate's
     * task nor a delegate's task waiting on a step would ever start. Refused
     * at filing, before anything is written.
     */
    const depsOnOneLedger = (init: TaskInit, step: boolean, otherInBatch: ReadonlySet<string> = new Set()): void => {
      const other = step ? board : plan;
      const across = (init.deps ?? []).filter((dep) => other.get(dep) !== undefined || otherInBatch.has(dep));
      if (across.length === 0) return;
      throw new TaskWriteRefusedError(
        "deps_across_ledgers",
        step
          ? `a step for yourself can depend only on your other steps, and ${across.map((dep) => `"${dep}"`).join(", ")} is a task for a delegate. ` +
              "Do the step after that task ends, from the turn its ending wakes. Nothing was filed."
          : `a task for a delegate can depend only on other tasks for delegates, and ${across.map((dep) => `"${dep}"`).join(", ")} is a step for yourself. ` +
              "Dispatch it once that step has ended, or give the delegate what it needs in the task. Nothing was filed."
      );
    };
    const isStepFiling = (init: TaskInit): boolean => init.assignee !== undefined && init.assignee === self;
    const createTask: TaskCollectionRef["createTask"] = async (init) => {
      const step = isStepFiling(init);
      depsOnOneLedger(init, step);
      return step ? fileStep(init) : board.createTask(init);
    };
    /** The ledger holding `id`: the plan ledger for a step, the board for anything else. */
    const holder = (id: string): TaskCollectionRef => (board.get(id) === undefined && plan.get(id) !== undefined ? plan : board);
    const isStep = (id: string): boolean => holder(id) === plan;
    /** A write by id, sent to the ledger holding the row. */
    const byRow =
      <K extends keyof TaskCollectionRef>(method: K) =>
      (id: string, ...rest: any[]) =>
        (holder(id)[method] as (...args: any[]) => any)(id, ...rest);
    /** A settle a step never takes from a call: its turn's answer is its result. */
    const notOnAStep =
      <K extends "complete" | "fail">(method: K) =>
      (id: string, ...rest: any[]) => {
        if (isStep(id)) {
          throw new TaskWriteRefusedError(
            "step_settles_itself",
            `task "${id}" is a step you filed for yourself: it ends when its turn answers, so do the step and answer with its result. Nothing was written.`,
            id
          );
        }
        return (board[method] as (...args: any[]) => any)(id, ...rest);
      };
    return {
      ...board,
      createTask,
      async createTasks(inits) {
        // A refused batch files nothing (FIX-2080). Before the first add: the
        // batch's ids (unique, and none already on either ledger), each row's
        // ledger (the batch's rows for the other ledger count), and for the
        // steps everything the plan ledger's own add would check (the step
        // rules, the settings, the dependencies, where the batch's steps
        // count) and every step's place in the chain. The delegates' tasks go
        // to the board as one batch, which checks them whole before its first
        // add; then the steps are added, each after the steps it depends on.
        // A reservation a later refusal strands lapses with its lease.
        assertUniqueIds(inits);
        assertIdsFree(inits, (id) => plan.get(id) ?? board.get(id));
        const batch = inits.map((init) => ({ ...init, id: init.id ?? newTaskId() }));
        const stepIds = new Set(batch.filter(isStepFiling).map((init) => init.id));
        const taskIds = new Set(batch.filter((init) => !isStepFiling(init)).map((init) => init.id));
        for (const init of batch) {
          const step = isStepFiling(init);
          depsOnOneLedger(init, step, step ? taskIds : stepIds);
          if (step) checkStep(init);
        }
        const stepInits = dependencyOrder(batch.filter(isStepFiling));
        for (const init of stepInits) assertFilingSettings(init, undefined, plan.collectionId);
        assertDepsFileable(stepInits, (id) => plan.get(id));
        const stepInputs: Array<CheckedInput | undefined> = [];
        for (const init of stepInits) stepInputs.push(await newSessionStepInput(init));
        const reserved: Array<{ id: string; markAdded: () => Promise<void> }> = [];
        for (const init of stepInits) reserved.push(await reserveFiling(ctx, plan, filing, init, init.session === "new"));
        const tasks = await board.createTasks(batch.filter((init) => !isStepFiling(init)));
        const steps: Task[] = [];
        for (const [i, init] of stepInits.entries()) steps.push(await fileReservedStep(init, reserved[i]!, stepInputs[i]));
        const byId = new Map([...tasks, ...steps].map((row) => [row.id, row]));
        return batch.map((init) => byId.get(init.id)!);
      },
      // Merged reads rely on task ids being unique across the two ledgers: both mint `task_<random>` ids.
      get: (id) => board.get(id) ?? plan.get(id),
      list: (filter) => [...board.list(filter), ...plan.list(filter)],
      count: (filter) => board.count(filter) + plan.count(filter),
      complete: notOnAStep("complete") as TaskCollectionRef["complete"],
      fail: notOnAStep("fail") as TaskCollectionRef["fail"],
      cancel: byRow("cancel") as TaskCollectionRef["cancel"],
      // The drain works a step in this request and doesn't wait on a held one.
      async hold(id) {
        if (isStep(id)) throw stepNotHeld(id);
        return board.hold(id);
      },
      release: byRow("release") as TaskCollectionRef["release"],
      ...(board.retry === undefined
        ? {}
        : {
            async retry(id: string) {
              if (isStep(id)) throw stepNotRetried(id);
              return board.retry!(id);
            }
          }),
      // A step runs after this turn, in this request: a wait on it would never end.
      ...(board.markWait === undefined
        ? {}
        : {
            async markWait(id: string, slot: Parameters<NonNullable<TaskCollectionRef["markWait"]>>[1]) {
              if (isStep(id)) throw stepCannotWait(id);
              return board.markWait!(id, slot);
            }
          }),
      ...(board.refresh === undefined && plan.refresh === undefined
        ? {}
        : {
            async refresh(id: string) {
              await board.refresh?.(id);
              await plan.refresh?.(id);
            }
          }),
      // A question is answered on the ledger holding its row (FIX-2133).
      ...(board.answer === undefined ? {} : { answer: byRow("answer") as NonNullable<TaskCollectionRef["answer"]> }),
      ...(board.ask === undefined ? {} : { ask: byRow("ask") as NonNullable<TaskCollectionRef["ask"]> }),
      // A step takes no message: its task's steers reach it (FIX-2086).
      async steer(id, steer) {
        if (isStep(id)) {
          throw new TaskWriteRefusedError(
            "step_takes_no_message",
            `task "${id}" is a step of the task its worker is running: steer the task this step belongs to. Nothing was written.`,
            id
          );
        }
        if (board.steer === undefined) return { outcome: "declined", reason: "disallowed", status: board.get(id)?.status ?? "pending" };
        return board.steer(id, steer);
      },
      setPriority: byRow("setPriority") as TaskCollectionRef["setPriority"],
      addLabel: byRow("addLabel") as TaskCollectionRef["addLabel"],
      removeLabel: byRow("removeLabel") as TaskCollectionRef["removeLabel"],
      patchMetadata: async (id, patch) => holder(id).patchMetadata(id, callerMetadata(patch) ?? {}),
      async setAssignee(id, assignee) {
        // A step is the worker's, and a delegate's task a delegate's: the two are filed apart.
        if (isStep(id) !== (assignee === self)) throw filedApart(id);
        return holder(id).setAssignee(id, assignee);
      },
      async patchSettings(id, patch) {
        // A step is the worker's, and a delegate's task a delegate's: the two are filed apart.
        if (patch.assignee !== undefined && isStep(id) !== (patch.assignee === self)) throw filedApart(id);
        if (!isStep(id)) return board.patchSettings(id, patch);
        // The drain works a step in this request and doesn't wait on a held one, in any state.
        if (patch.held !== undefined) throw stepNotHeld(id);
        const metadata = patch.metadata === undefined ? undefined : (callerMetadata(patch.metadata) ?? {});
        const edit = metadata === undefined ? patch : { ...patch, metadata };
        // A step in a session of its own runs through the worker's own `work` entry: its input is checked against the worker's own flow (FIX-2894).
        const step = plan.get(id);
        if (step?.session !== "new" || patch.input === undefined) return plan.patchSettings(id, edit);
        const lookup = inputLookup(ctx, plan, { target: step.target, followUpOf: step.followUpOf, task: step }, undefined, self);
        return checkedPatch(lookup, ctx, plan, id, edit, (i, p) => plan.patchSettings(i, p));
      },
    };
  };

  // FIX-2076.
  /**
   * The board as `routesSelf`'s caller reaches it, after its touch: the
   * session's own board, guarded, with its steps beside it when the worker
   * works steps. `undefined` while the caller may file nothing.
   */
  const reachBoard = async (ctx: BlockContext, routesSelf: boolean, touch = true): Promise<TaskCollectionRef | undefined> => {
    const filing = await filingSessionIdOf(ctx.session);
    const ref = await conversationLedgerAt(ctx);
    if (ref === undefined) return undefined;
    // A touch runs the pass when something is startable or past due (FIX-2078):
    // the pass pays it, one at a time. A touch resends nothing itself. Don't
    // narrow it to writes, or to a session that files now: rows filed before
    // it lost its last task-taking delegate still run and are heard (FIX-1802 BR-5).
    // A read never touches (FIX-2286 D2): the pass writes, and a row's start is
    // owed by the wake its writer sent, not by a look.
    if (touch && hasPastDue(ref.list(), ref.now())) await triggerPass(ctx);
    else if (touch && hasStartable(ref)) await triggerPass(ctx, { touch: true });
    // No board to act on while the session doesn't file: none of its
    // delegates takes a task now, so an action answers `no_delegation_board`.
    // A turn of a worker that works steps files them whatever its delegates.
    if (!(await (routesSelf ? turnFiles(ctx) : files(ctx)))) return undefined;
    const board = guarded(ctx, ref, filing);
    const self = verifiedWorkerOf(ctx.session);
    const plan = planning.wired() && self !== undefined ? await planLedgerAt(ctx) : undefined;
    return plan === undefined || self === undefined ? board : withSteps(ctx, board, plan, filing, self, routesSelf);
  };

  /** Every action on the board reaches it here: a caller's move, which files no step for the worker. */
  const resolver: TaskCollectionResolver = (ctx) => reachBoard(ctx, false);

  /** The model's every tool call reaches the board here: the worker's own turn, which may file its steps. */
  const turnResolver: TaskCollectionResolver = (ctx) => reachBoard(ctx, true);

  // FIX-2286 D2.
  /** A read reaches the board here: an action's reach, with no touch. */
  const readResolver: TaskCollectionResolver = (ctx) => reachBoard(ctx, false, false);

  /** The repairs a pass runs before its drain, and again after (`payBoardDebts`). */
  const delivery = conversationDelivery(CONVERSATION_LEDGER_ID);
  const repairs = async (ctx: BlockContext, ref: TaskCollectionRef, filing: string, resend = true): Promise<number | undefined> => {
    const debts = await payBoardDebts(ctx, ref, {
      noticeEntry: delivery.noticeEntry!,
      onUndeliverable: delivery.onUndeliverable!,
      filerOf: taskFiler,
      resend
    });
    const rows = ref.list();
    let next = debts.nextDue;
    const later = (at: number) => {
      next = next === undefined ? at : Math.min(next, at);
    };
    // The last ready check: a row still startable is a start owed. One whose
    // session another board's routed task holds is looked at again later:
    // nothing on this board hears that task end.
    const held = await sessionsHeldElsewhere(ctx, ref);
    if (held !== undefined) noteHeldElsewhere(ref, held);
    if (hasStartable(ref)) later(Date.now() + NOTICE_DUE_MS);
    else if (hasStartable(ref, undefined, true)) later(Date.now() + HELD_ELSEWHERE_RETRY_MS);
    return next;
  };

  /** The pass's first half: read its wake, then repair, before the drain. */
  const beforeDrain = handler({
    name: "conversation-board-before-drain",
    inputSchema: z.unknown(),
    outputSchema: z.object({}),
    resources: { ...conversationLedgerResources, ...taskChainResources, ...routedSessionResources, ...(options.messages?.resources ?? {}) },
    requestStateSchema: passStateSchema,
    execute: async (_input, ctx) => {
      notePassStarted(ctx);
      const wake = await requestHostOf(ctx)?.wakes?.read(DISPATCH_ENTRY);
      await ctx.request.patchState({ passWake: wake === undefined ? undefined : { dueAt: wake.dueAt, landBy: wake.landBy, version: wake.version }, passRounds: 0 });
      const filing = await filingSessionIdOf(ctx.session);
      const ref = await conversationLedgerAt(ctx);
      if (ref !== undefined) await repairs(ctx, ref, filing);
      // A step handed to a session of its own resumes the drain that waits on
      // it from here (FIX-2082 D2): the plan ledger owes no notice, only that.
      const plan = planning.wired() ? await planLedgerAt(ctx) : undefined;
      // A resume it couldn't pay (the drain still parking reads `busy`) stays
      // owed: the settle keeps its due time, or nothing would retry it before
      // the wait's deadline.
      if (plan !== undefined) {
        const planDebts = await payBoardDebts(ctx, plan, { filerOf: taskFiler, resend: false });
        if (planDebts.nextDue !== undefined) await ctx.request.patchState({ passPlanDue: planDebts.nextDue });
      }
      // The messages this session sent that haven't landed (FIX-2240), in
      // any session that sends, filing or not: sent again, or ended and told.
      if (options.messages !== undefined) {
        const messagesDue = await options.messages.payDebts(ctx);
        if (messagesDue !== undefined) await ctx.request.patchState({ passMessagesDue: messagesDue });
      }
      return {};
    }
  });

  /**
   * A round's last half: repair again (what the drain's own endings owe),
   * mark each of this board's pieces added in its chain (a crash between an
   * add and its mark leaves it reserved, and the lease must never drop a
   * piece that landed), and the last ready check: a row startable now (one
   * this pass's own drain or repairs made ready) runs another round, up to
   * {@link MAX_PASS_ROUNDS}.
   */
  const afterRound = handler({
    name: "conversation-board-after-run",
    inputSchema: z.unknown(),
    outputSchema: z.object({ again: z.boolean(), nextDue: z.number().optional() }),
    resources: { ...conversationLedgerResources, ...taskChainResources, ...routedSessionResources },
    requestStateSchema: passStateSchema,
    execute: async (_input, ctx) => {
      const filing = await filingSessionIdOf(ctx.session);
      const ref = await conversationLedgerAt(ctx);
      if (ref === undefined) return { again: false };
      const nextDue = await repairs(ctx, ref, filing, false);
      const top = taskChainOf(ctx)?.top;
      if (top !== undefined) await markAddedInChain(ctx, top, ref.list().map((row) => chainEntryKey(filing, row.id)));
      const rounds = (ctx.request.state.passRounds ?? 0) + 1;
      await ctx.request.patchState({ passRounds: rounds });
      const again = hasStartable(ref) && rounds < MAX_PASS_ROUNDS;
      return nextDue === undefined ? { again } : { again, nextDue };
    }
  });

  /** The pass's last step: move the session's wake to the next debt's due time, or clear it. */
  const settleWake = handler({
    name: "conversation-board-settle-wake",
    inputSchema: z.object({ again: z.boolean(), nextDue: z.number().optional() }),
    outputSchema: z.object({ nextDue: z.number().optional() }),
    requestStateSchema: passStateSchema,
    execute: async (round, ctx) => {
      notePassEnded(ctx);
      const { passWake, passPlanDue, passMessagesDue } = ctx.request.state;
      const dues = [round.nextDue, passPlanDue, passMessagesDue].filter((at): at is number => at !== undefined);
      const due = dues.length === 0 ? undefined : Math.min(...dues);
      await settlePassWake(ctx, DISPATCH_ENTRY, passWake, due);
      return round.nextDue === undefined ? {} : { nextDue: round.nextDue };
    }
  });

  /** One round of a pass: claim and hand over what can start, then repair. */
  const round = sequencer({ name: "conversation-run-board-round", inputSchema: z.unknown() })
    .step(board.drain)
    .step(afterRound);

  /** One pass of the board, in its own conversation, as its owner: repair, rounds of drain and repair, settle the wake. */
  const runBoard: BlockDefinition<any, any> = sequencer({ name: "conversation-run-board", inputSchema: z.unknown() })
    .tap(beforeDrain)
    .doWhile((value: { again?: boolean }) => value.again === true, round)
    .step(settleWake);

  /**
   * The task tools for the model's turn: one capability instance, whose
   * tools are on a turn only while the session files, read before each model
   * call. Orchestration's own tools over this board's resolver and roster;
   * `controlTools`, as Orchestration's capability carries them, so a worker's
   * `tools:` line doesn't fence them out.
   */
  // Chosen per turn: `getTask`'s wait is offered only where the host can hold
  // one (FIX-1816, FIX-2082). This board resumes waits: its pass resumes the
  // requests owed a resume when their task ends. A task session's request may
  // wait too, up to five deep. And it dispatches (FIX-1875): its ref's filings
  // wake a run of it, so a `createTask` starts work now.
  // On a turn routing a message, a `createTask` with its result to the
  // conversation files a routed task (FIX-2083), through `options.routes`.
  const eight = taskToolsForTurn(turnResolver, turnRoster, {
    resumesWaits: true,
    dispatches: true
  });
  const routes = options.routes;
  const tools = defineCapability({
    name: "taskTools",
    resources: { ...conversationLedgerResources, ...planLedgerResources, ...taskChainResources },
    presets: {
      tools: {
        controlTools: async (ctx) => ((await turnFiles(ctx)) ? eight(ctx) : []),
        // The session's project, read from its server-written fields (BP-031),
        // so a filer in a workstream or a project's conversation never has to
        // guess one: the board writes it on every task filed here anyway. On
        // a turn routing a message, how to hand it on (FIX-2083).
        context: async (_input, ctx) => {
          const filing = await files(ctx);
          const routing = routes !== undefined && routes.routing(ctx) && filing ? routes.description : undefined;
          // A delegate whose flow declares what its tasks take (FIX-2894): the filer reads it before filing.
          const takers = filing
            ? [...(await options.delegates(ctx)).available].filter(([, flow]) => options.taskInputOf?.(flow) !== undefined).map(([worker]) => worker)
            : [];
          const declared = takers.length === 0 ? undefined : declaredInputLine(takers);
          const own = filingProjectAddressOf(ctx.session.state);
          // A project id is its creator's text and may hold quotes, so it goes
          // in as a JSON string: it can't close the name and start a sentence.
          const project =
            own === undefined || !filing
              ? undefined
              : `This conversation works in the ${own.visibility} project ${JSON.stringify(own.id)}. ` +
                "Every task you file here works in that project, so leave `project` out of a task's `input`.";
          const lines = [project, declared, routing].filter((line): line is string => line !== undefined);
          return lines.length === 0 ? undefined : lines.join("\n\n");
        }
      },
      default: ["tools"]
    }
  });

  // FIX-2083.
  /**
   * File a routed task on the running conversation's board, and start it:
   * the write under a coordinator's one filing step, for every
   * policy, every round and a judgment turn's filing. Not through the
   * caller-facing guard: its filer has checked it, its brief is server-written,
   * and it is in no chain. A wake lost after the add leaves the row startable
   * for the next touch, as any filing's.
   *
   * @param init The task, with the id derived from its message, round and
   *   delegate record, so a repeat finds it.
   * @returns `exists` when a task with that id is already on the board: the
   *   delegate was already handed this message in this round.
   * @throws when the conversation keeps no board, or the add is refused (a
   *   full board): the message wasn't handed on.
   */
  const fileRouted = async (ctx: BlockContext, filing: TaskInit & { id: string }): Promise<"filed" | "exists"> => {
    const ref = await conversationLedgerAt(ctx);
    if (ref === undefined) throw new Error("this conversation keeps no board to hand the message on through");
    if (ref.get(filing.id) !== undefined) return "exists";
    // What a model asked beside the message is a caller's, as on any filing:
    // no board marker in its metadata, and the session's own project in its input.
    // The filing turn's hop count, which the task's turn starts at (FIX-2106).
    const { stamp, own } = await filedProjectFor(ctx, undefined, filing.input);
    // The routed filing goes through the same filing check as every other writer (FIX-2894).
    const checked = await checkInitInput(ctx, ref, filing, filing.assignee);
    const metadata = {
      ...callerMetadata(filing.metadata),
      ...heldMarker(options.holdsFiling, ctx, filing),
      [FILED_HOP]: heldFromFiling(filing) ? freshHopMark(ctx) : turnHopMark(ctx),
      [FILED_PROJECT]: stamp,
      ...(await serverFieldsStamp(ctx, options.sessionFields ?? {})),
      ...operatorLinksStamp(ctx),
      ...(checked === undefined ? {} : { [FILLED_FOR]: checked.filledFor })
    };
    const input = checked === undefined ? ownProjectIn(filing.input, own) : checked.input;
    const { metadata: _metadata, input: _input, ...rest } = heldAsTurnSays(ctx, filing);
    const init: TaskInit & { id: string } = {
      ...rest,
      metadata,
      ...(input !== undefined ? { input } : {})
    };
    await owePass(ctx);
    let added: Task;
    try {
      added = await ref.createTask(init);
    } catch (error) {
      // Two routings of one message at once: the other's add landed first.
      if (ref.get(init.id) !== undefined) return "exists";
      throw error;
    }
    // A second message to a busy delegate waits on the board (FIX-2080's one
    // open task per session): the pass that frees its session starts it.
    if (isStartable(added, ref.list())) await triggerPass(ctx);
    return "filed";
  };

  return {
    board,
    roster,
    resolver,
    // FIX-2076.
    /**
     * The board as the worker's own turn files through it: the model's task
     * tools read it, and a step for itself goes on its plan ledger.
     * `resolver` is the actions', which file no step.
     */
    turnResolver,
    runBoard,
    // FIX-2078.
    /**
     * A block that runs the board's pass through its entry, one at a time:
     * for a door that wants the board run, never the pass inline.
     */
    triggerPass: handler({
      name: "conversation-board-trigger-pass",
      inputSchema: z.unknown(),
      outputSchema: z.object({}),
      execute: async (_input, ctx) => {
        await triggerPass(ctx);
        return {};
      }
    }),
    fileRouted,
    files,
    tools,
    // FIX-2076 D1, D2.
    /**
     * Wrap a turn (`{ message }` in, the answer out) so the steps it files for
     * itself are worked in its request, then answered once more. Wrap every turn the flow runs as the worker: its door, its task
     * entry's turn and the turn `entries` wakes. A worker is offered its steps
     * only on a flow that wraps one.
     */
    planned: planning.planned,
    /** The task tools as public actions, `<tool>_tasks`. */
    actions: taskToolActions(CONVERSATION_LEDGER_ID, resolver, roster, { dispatches: true }),
    // FIX-2623.
    /** The task list as a session view, `listTasks_tasks`: the same rows, watched with `useView`. For the flow's `views`. */
    views: taskToolViews(CONVERSATION_LEDGER_ID, readResolver),
    /** The ledger, the plan ledger, the chain records and the routed-session records, for the flow's `resources`. */
    resources: { ...conversationLedgerResources, ...planLedgerResources, ...taskChainResources, ...routedSessionResources }
  };
}


