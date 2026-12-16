// FIX-1791; FIX-1794 S3; FIX-2078; FIX-2080 D2.
/**
 * The ledger a conversation's task board keeps its rows in.
 *
 * One durable, session-scoped collection: each conversation keeps its own
 * board. A task session, on any flow, reads and settles the row it was handed
 * on the board of the session that filed it, by naming that session
 * (`ctx.resources.at`), never through its own.
 *
 * ## What a row owes, and how durably
 *
 * - **A notice** is a marker the ending's own write puts on the row:
 *   orchestration records it for every row a board hands out, so the ending
 *   and the debt to tell its filer land together or not at all, and delivers
 *   it (`./delivery`). Only the filer's delivery clears it.
 * - **A report** the Error Reporter is owed for a task that failed for good
 *   rides that notice (Workforce's `taskSettled` fill): no marker of its own.
 * - **A start** is no marker at all: it is the row's own state. A row that is
 *   pending, assigned and claimable is owed a board run, so whatever wrote it
 *   that way (an add, an assign, a retry, an answered park) wrote the debt in
 *   that same write. The run that claims it pays it. Nothing can strand a
 *   start between two writes, because there is no second write.
 *
 * - **A cascade** a task's ending owes: its open dependents on
 *   this board, and the open tasks its session filed (`./cascade`), recorded
 *   by orchestration in the ending's own write and paid by the ending's own
 *   pass, or by the board's next touch once past due.
 *
 * Each is a debt with a due time: the ending's writer owes the filer's wake
 * first, and the filer's pass pays what its fast path missed (`./board`).
 */
import type { AcrossSessionsCollection, AcrossSessionsEntry, AcrossSessionsWhere, BlockContext } from "@flow-state-dev/core/types";
import { runningSessionOf } from "@flow-state-dev/core/internal";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  resolveResourceCollection,
  type Task,
  type TaskCollectionRef,
  type TaskSettingsSupport,
} from "@flow-state-dev/orchestration/tasks";
import {
  hasFrozenLedgerAssignee,
  midwayQuestionAskedHook,
  taskLedgerResources,
  taskUndeliverableHook,
  withoutNoticeMarkers,
} from "@flow-state-dev/orchestration/internal";
import { FILED_HOP, FILED_MARKER, FILED_PROJECT, FILED_SERVER_FIELDS, OPERATOR_LINKS, PIECE_OF, SPLIT_MARKER } from "./board-entries";
import { filedCascadeOver } from "./cascade";
import { boardSessionFromBirthState, sessionTaskOf } from "./birth-state-board";
import { conversationDelivery } from "./delivery";
import { INFERRED_FORWARD_METADATA } from "../messages/hop";
import { FILLED_FOR } from "../task-input/filing-check";

/**
 * The ledger's id: its resource key, and the board id its tasks are handed
 * over under. **Pinned**: the task actions are named for it (`updateTask_tasks`).
 */
export const CONVERSATION_LEDGER_ID = "tasks";

// BP-015; FIX-2133.
/**
 * The fields of a row a browser reads: what a task screen or a board column
 * draws, and nothing a run keeps for itself (its input, output, metadata and
 * write log stay on the server). What holds a row for the user is
 * `holds`, with the `steers` that answer its questions: the one
 * thing that says what waits on the user. `spend` is what its runs spent, so
 * a task's tokens and cost read from the row.
 */
export const CONVERSATION_BOARD_CLIENT_FIELDS = [
  "id",
  "title",
  "goal",
  // The rest of the brief, beside the goal: a re-file from a browser's row copies it (FIX-2381 D3).
  "context",
  // The brief's files, as references (FIX-2522): a task screen draws them through the read route.
  "attachments",
  "status",
  "assignee",
  "run",
  "priority",
  "attempts",
  "maxAttempts",
  "deps",
  "labels",
  "error",
  "feedback",
  // What holds a task for the user (FIX-2133): the Inbox lists the task's item from its open holds,
  // and a question is open while no steer carries its id.
  "holds",
  "steers",
  // What its runs spent (FIX-2398): the stored ledger, which a reader folds with `taskView`.
  "spend",
  "createdAt",
  "updatedAt",
  "startedAt",
  "completedAt"
] as const;

/**
 * The ledger's one declaration. Every flow that keeps a conversation's board,
 * or works its tasks, declares this object under {@link CONVERSATION_LEDGER_ID}.
 *
 * A browser reads it through a view: each conversation's board is its
 * session's own, and a user-scope view reads one conversation's, or all of
 * them, across the user's sessions (`acrossSessions`).
 */
// FIX-2080.
/**
 * The settings a conversation's board honours: a task can run in the
 * delegate's ongoing session for the conversation, and send its result to the
 * conversation. The board's guarded add takes both only from a conversation.
 */
export const CONVERSATION_BOARD_SETTINGS = {
  session: ["new", "ongoing"],
  resultTo: ["filer", "conversation"]
} as const satisfies TaskSettingsSupport;

export const conversationLedger = Object.assign(
  defineTaskCollection({
    id: CONVERSATION_LEDGER_ID,
    scope: "session",
    // Each ending reaches the session that filed it (FIX-2078): orchestration
    // records the notice in the ending's write and delivers it.
    delivery: conversationDelivery(),
    // A failure no conversation hears, and a task's midway question, raised by
    // orchestration from any block that writes the ledger; Workforce fills both
    // on `installation.session()` (FIX-3143).
    carries: [taskUndeliverableHook, midwayQuestionAskedHook],
    settings: CONVERSATION_BOARD_SETTINGS,
    // The tasks a task's session filed are cancelled with its failure, retry
    // or cancel (FIX-2080 D2).
    cascadeFiled: filedCascadeOver(conversationLedgerAt)
  }),
  { client: { state: { read: true }, expose: CONVERSATION_BOARD_CLIENT_FIELDS } }
);

/** The flow resources that install the ledger. */
export const conversationLedgerResources = taskLedgerResources(conversationLedger);

/**
 * Ledger `ledgerId`'s board in session `session`, the running session's own
 * when omitted, or `undefined` when the running flow doesn't declare it.
 * Another session's board is reached through `ctx.resources.at`, which admits
 * only the running owner's sessions.
 */
export async function ledgerIn(ctx: BlockContext, ledgerId: string, session?: string): Promise<TaskCollectionRef | undefined> {
  const named = session !== undefined && session !== runningSessionOf(ctx)?.id ? session : undefined;
  const resources = named === undefined ? ctx.resources : (ctx.resources.at({ session: named }) as BlockContext["resources"]);
  const collection = resolveResourceCollection({ resources }, ledgerId);
  if (collection === undefined) return undefined;
  return getOrCreateTaskCollection({
    ctx,
    backing: "resource",
    collectionId: ledgerId,
    collection,
    ...(named !== undefined ? { session: named } : {}),
    ...(ledgerId === CONVERSATION_LEDGER_ID ? { immutableAssignee: hasFrozenLedgerAssignee(conversationLedger) } : {})
  });
}

/**
 * Session `session`'s conversation board, the running session's own when
 * omitted, or `undefined` when the running flow doesn't declare the ledger.
 */
export async function conversationLedgerAt(ctx: BlockContext, session?: string): Promise<TaskCollectionRef | undefined> {
  return ledgerIn(ctx, CONVERSATION_LEDGER_ID, session);
}

/**
 * The board this session's task is on, in a turn with or without a claim:
 * the session its birth state names (`./birth-state-board`), checking that
 * session's plan board too for a step filed `session: "new"`. `undefined` in
 * a session that works no conversation's task.
 */
export async function ledgerFromBirthState(ctx: BlockContext): Promise<TaskCollectionRef | undefined> {
  const session = boardSessionFromBirthState(ctx);
  if (session === undefined) return undefined;
  const conversation = await conversationLedgerAt(ctx, session);
  const taskId = sessionTaskOf(ctx);
  const sessionId = ctx.session.identity.id;
  const ownsTask = (ref: TaskCollectionRef | undefined): boolean =>
    ref !== undefined &&
    ((taskId !== undefined && ref.get(taskId) !== undefined) ||
      ref.list({ status: "in_progress" }).some((task) => task.run?.sessionId === sessionId));
  if (ownsTask(conversation)) return conversation;
  const plan = await ledgerIn(ctx, "plan", session);
  if (ownsTask(plan)) return plan;
  return conversation;
}

/**
 * Ledger `ledgerId`'s rows across the running owner's sessions, each with the
 * session whose board holds it: one store query a page
 * (`ctx.resources.acrossSessions()`), admitted as `ctx.resources.at` admits,
 * and in a view heard on the owner's change topic. `where` narrows it in the
 * store's query; `enough` stops paging once that many rows are read.
 */
export async function boardEntriesAcrossSessions(
  ctx: BlockContext,
  ledgerId: string,
  where?: AcrossSessionsWhere,
  enough = Number.POSITIVE_INFINITY
): Promise<AcrossSessionsEntry[]> {
  const across = (ctx.resources.acrossSessions() as Record<string, AcrossSessionsCollection | undefined>)[ledgerId];
  if (across === undefined) return [];
  const entries: AcrossSessionsEntry[] = [];
  let after: string | undefined;
  do {
    const page = await across.list({ ...(where !== undefined ? { where } : {}), ...(after !== undefined ? { after } : {}) });
    entries.push(...page.entries);
    after = page.next;
  } while (after !== undefined && entries.length < enough);
  return entries;
}

/**
 * Every row of session `session`'s board of ledger `ledgerId`, as a user view reads one conversation's board.
 * Read across sessions, not through `ledgerIn`: its callers are views, which `ctx.resources.at` refuses, and a
 * view hears this read on the owner's change topic.
 */
export async function boardTasksIn(ctx: BlockContext, ledgerId: string, session: string): Promise<Task[]> {
  return (await boardEntriesAcrossSessions(ctx, ledgerId, { session })).map((entry) => entry.value as unknown as Task);
}

// By design it walks the owner's sessions: no index maps a task id to its board
// (specs/issues/FIX-2946/DECISIONS.md, "The task-id lookup filters at the store by the row's key").
/**
 * The sessions whose board of ledger `ledgerId` holds task `taskId`: filtered
 * by the row's key, which the store answers by its key, across the owner's
 * sessions. Stops after the first page that holds two: a caller that needs one
 * refuses an id held twice. A caller that knows its board reads that board.
 */
export async function sessionsHoldingTask(ctx: BlockContext, ledgerId: string, taskId: string): Promise<string[]> {
  if (taskId.length === 0) return [];
  return (await boardEntriesAcrossSessions(ctx, ledgerId, { key: `${ledgerId}/${taskId}` }, 2)).map((entry) => entry.session);
}

// FIX-1802 S4; FIX-2080; FIX-2106; FIX-2161; FIX-2894.
/**
 * Metadata a caller hands in, without any marker this board keeps: a filing
 * or a patch can't forge an owed notice, or clear one, or
 * make a row a piece of a task, or point a row at a
 * session as its split or as the session that filed its work,
 * or set the hop count its turn starts at, or the
 * project it was filed in, or the app's server session fields it was filed with, or the links its user typed, or set or clear the forward a task filed on an
 * inferred turn was inferred from (the mark its approval guards read), or the
 * flow and declaration its input was filled for.
 */
export function callerMetadata(
  metadata: Readonly<Record<string, unknown>> | undefined
): Record<string, unknown> | undefined {
  const unmarked = withoutNoticeMarkers(metadata);
  if (unmarked === undefined) return unmarked;
  const { [SPLIT_MARKER]: _split, [PIECE_OF]: _piece, [FILED_MARKER]: _filed, [FILED_HOP]: _hop, [FILED_PROJECT]: _project, [FILED_SERVER_FIELDS]: _serverFields, [OPERATOR_LINKS]: _links, [INFERRED_FORWARD_METADATA]: _inferred, [FILLED_FOR]: _filledFor, ...rest } = unmarked;
  return rest;
}
