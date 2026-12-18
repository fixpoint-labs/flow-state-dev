/**
 * The child-finished signal: how a delegated task's ending becomes one notice to the session that
 * filed it. Pure functions over a row; a test fails if this imports from outside orchestration's
 * task types.
 *
 * The row is the outbox: every ending write on a board that hands rows out runs
 * {@link recordEnding} in that write, putting a notice-owed marker (per attempt and ending, with
 * a due time) in the row's metadata. Ending and debt land together, so a crash before sending
 * leaves the marker for the filer's pass (`./delivery`). Only the filer's delivery clears one
 * marker ({@link clearNotice}).
 *
 * Owe a notice: completion, final failure, a park that asks someone, and a cancel unless the
 * filer already knows (its own model's tool cancel, or a cascade whose cause shares the filer and
 * names it). A retry owes none; a waited-on row resumes its parked request instead; a row that
 * ended before the filer's wait owes one that the wait drops ({@link deliveredByWait}).
 *
 * `onTaskSettled` takes a notice ({@link takenNoticePatch}) before running, and a wait's drop is
 * conditional on no take (and vice versa), so exactly one delivers. A taken marker is still owed:
 * a resend runs nothing while the taker runs and takes it over once the taker ended uncleared.
 *
 * A lapsed wait slot holds an ending's notice for the request that waited: no send while it runs;
 * its next read delivers it ({@link droppedHeldNotices}), or its end releases it
 * ({@link releasedHeldNotices}).
 *
 * {@link decideNotice} is the one choice of what an ending does; {@link noticeKey} is the dedupe key.
 */
import type { Task } from "../schema/task";
import type { TaskEnding } from "../collection/ending";
import { taskTitle } from "../derived-title";

/** The endings a filer hears about. `retried` appears only on markers an older build stored. */
export type NoticeEnding = "completed" | "errored" | "retried" | "cancelled";

/** One notice, the same whether the ending's writer or the filer's pass sends it. */
export interface TaskNotice {
  /** The ledger the task is on, by id. */
  readonly boardId: string;
  readonly taskId: string;
  /** The attempt that ended. */
  readonly attempt: number;
  readonly ending: NoticeEnding;
  readonly output?: unknown;
  readonly error?: string;
  /** The row is waited on: a turn is parked on its ending (read off a marker stored by an older version). */
  readonly waitedOn?: true;
  /** On a failure or cancel: the dependents it cancelled that share its filer (they owe none). */
  readonly cancelled?: readonly string[];
}

/** How long after its ending's write a notice falls due: the fast path pays it first. */
export const NOTICE_DUE_MS = 2_000;

/**
 * How often the filer's pass first re-checks a wait slot lapsed for a still-running request, for
 * when that request's process is gone: 30 s, when a dead process's request is marked
 * interrupted. Later looks back off to {@link LAPSED_SLOT_CHECK_CAP_MS}.
 */
export const LAPSED_SLOT_CHECK_MS = 30_000;

/** The longest gap between the pass's looks at a lapsed slot: one hour. */
export const LAPSED_SLOT_CHECK_CAP_MS = 3_600_000;

/** The marker each owed notice is kept under, in the row's metadata. */
const OWED_PREFIX = "noticeOwed:";

/**
 * Where a pass records resending an owed notice (when, how many times). Beside the marker, never
 * in it, so a resend can't bring back a marker cleared meanwhile.
 */
const RESENT_PREFIX = "noticeResent:";

/**
 * Where a busy session records turning a notice away (`taskSettledEntry`'s `defer`). Not a failed
 * delivery, so the notice's age counts from then. Beside the marker, as a resend record is.
 */
const DEFERRED_PREFIX = "noticeDeferred:";

/** The longest a pass waits between two resends of one notice or message: 5 minutes. */
export const NOTICE_RESEND_CAP_MS = 300_000;

/** What a marker holds: enough to rebuild the notice from the row it is on. */
interface OwedMarker {
  readonly attempt: number;
  readonly ending: NoticeEnding;
  readonly error?: string;
  readonly question?: string;
  /** When it falls due (epoch ms). Absent on a marker stored by an older version: due at once. */
  readonly due?: number;
  /** Held for the request whose wait lapsed: sent by nothing until released. */
  readonly held?: true;
}

/**
 * Where the `onTaskSettled` request delivering a notice records its take (request id, when).
 * Beside the marker and left when it clears: a wait reads it to tell the deliverer still runs.
 */
const TAKEN_PREFIX = "noticeTaken:";

function markerKey(attempt: number, ending: NoticeEnding): string {
  return `${OWED_PREFIX}${attempt}:${ending}`;
}

/** What the ending's write knows that its row can't say. */
export interface NoticeRecording {
  /** The filer made this cancel itself, through its model's task tool in its own turn. */
  readonly ownCancel?: boolean;
  /** For a cascaded cancel: whether the row whose ending caused it shares this row's filer. */
  readonly causeSharesFiler?: boolean;
}

/** The marker an ending owes, or `undefined` when it owes none (see the module header). */
function markerFor(row: Task, ending: TaskEnding, recording: NoticeRecording = {}): OwedMarker | undefined {
  // A waited-on row's request is resumed instead; a lapsed wait's ending is held for its request.
  if (row.wait != null && row.wait.lapsed !== true) return undefined;
  const marker = plainMarkerFor(row, ending, recording);
  return marker === undefined || row.wait == null ? marker : { ...marker, held: true };
}

function plainMarkerFor(row: Task, ending: TaskEnding, recording: NoticeRecording): OwedMarker | undefined {
  const due = row.updatedAt + NOTICE_DUE_MS;
  switch (ending.kind) {
    case "completed":
      return { attempt: row.attempts, ending: "completed", due };
    case "errored":
      return { attempt: row.attempts, ending: "errored", error: ending.error, due };
    case "retried":
      return undefined;
    case "cancelled":
      if (recording.ownCancel === true) return undefined;
      if (row.causedBy !== undefined && recording.causeSharesFiler === true) return undefined;
      return { attempt: row.attempts, ending: "cancelled", due };
  }
}

/**
 * Record an ending: the row to write, with the notice it owes marked (unchanged when none).
 * Orchestration's own recorder, run inside every ending write on a board that hands rows out.
 */
export function recordEnding(row: Task, ending: TaskEnding, recording?: NoticeRecording): Task {
  const marker = markerFor(row, ending, recording);
  if (marker === undefined) return row;
  return { ...row, metadata: { ...(row.metadata ?? {}), [markerKey(marker.attempt, marker.ending)]: marker } };
}

function isMarker(key: string, value: unknown): value is OwedMarker {
  return key.startsWith(OWED_PREFIX) && value !== null && typeof value === "object";
}

/** A marker a sender may send: owed, and not held for a request that waited. */
function isSendable(key: string, value: unknown): value is OwedMarker {
  return isMarker(key, value) && value.held !== true;
}

/** The request that took a notice; anything but a well-formed record reads as none. */
function takerOf(row: Task, attempt: number, ending: NoticeEnding): string | undefined {
  const taken = (row.metadata ?? {})[`${TAKEN_PREFIX}${attempt}:${ending}`] as { by?: unknown } | null | undefined;
  return taken != null && typeof taken.by === "string" ? taken.by : undefined;
}

/** The request that took `notice`, or `undefined` when not owed or not taken. */
export function noticeTakenBy(row: Task, notice: Pick<TaskNotice, "attempt" | "ending">): string | undefined {
  const key = markerKey(notice.attempt, notice.ending);
  return isSendable(key, (row.metadata ?? {})[key]) ? takerOf(row, notice.attempt, notice.ending) : undefined;
}

/**
 * The patch taking `notice` for `take.by`. Empty when not owed or held by another request (other
 * than `take.replacing`, a taker found ended). Run inside the committing write.
 */
export function takenNoticePatch(
  row: Task,
  notice: Pick<TaskNotice, "attempt" | "ending">,
  take: { readonly by: string; readonly at: number; readonly replacing?: string }
): Record<string, { by: string; at: number }> {
  const key = markerKey(notice.attempt, notice.ending);
  if (!isSendable(key, (row.metadata ?? {})[key])) return {};
  const taker = takerOf(row, notice.attempt, notice.ending);
  if (taker !== undefined && taker !== take.by && taker !== take.replacing) return {};
  return { [`${TAKEN_PREFIX}${notice.attempt}:${notice.ending}`]: { by: take.by, at: take.at } };
}

/**
 * Another request's take of the ending's notice, and whether it is still owed; `undefined` when
 * none. A wait answers `arrivesAsNotice` while that notice is being delivered (owed, or cleared
 * by a taker that still runs or is parked); once cleared and its taker ended, it answers with the row.
 */
export function noticeTakenByAnother(row: Task, requestId: string): { readonly by: string; readonly owed: boolean } | undefined {
  const ending = noticeEndingOf(row);
  if (ending === undefined) return undefined;
  const by = takerOf(row, row.attempts, ending);
  if (by === undefined || by === requestId) return undefined;
  const key = markerKey(row.attempts, ending);
  return { by, owed: isMarker(key, (row.metadata ?? {})[key]) };
}

/** Whether `row` owes a notice no request has taken (what its filing request sends as it ends). */
export function owesUntakenNotice(row: Task): boolean {
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (isSendable(key, value) && takerOf(row, value.attempt, value.ending) === undefined) return true;
  }
  return false;
}

/** The patch dropping every held marker: the request it was held for read the row. */
export function droppedHeldNotices(row: Task): Record<string, null> {
  const patch: Record<string, null> = {};
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (isMarker(key, value) && value.held === true) patch[key] = null;
  }
  return patch;
}

/**
 * The patch dropping the ending's notice when a wait found the row already ended (the wait's
 * answer delivered it). Leaves held markers ({@link droppedHeldNotices}) and taken ones.
 */
export function deliveredByWait(row: Task): Record<string, null> {
  const ending = noticeEndingOf(row);
  if (ending === undefined) return {};
  const key = markerKey(row.attempts, ending);
  return isSendable(key, (row.metadata ?? {})[key]) && takerOf(row, row.attempts, ending) === undefined ? { [key]: null } : {};
}

/** The notice ending an ended row's status names: the words an ending's notice is kept under. */
function noticeEndingOf(task: Pick<Task, "status">): NoticeEnding | undefined {
  switch (task.status) {
    case "done":
      return "completed";
    case "failed":
      return "errored";
    case "cancelled":
      return "cancelled";
    default:
      return undefined;
  }
}

/** The patch releasing every held marker, due `dueAt`: its request ended without reading the row. */
export function releasedHeldNotices(row: Task, dueAt: number): Record<string, OwedMarker> {
  const patch: Record<string, OwedMarker> = {};
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (!isMarker(key, value) || value.held !== true) continue;
    const { held: _held, ...marker } = value;
    patch[key] = { ...marker, due: dueAt };
  }
  return patch;
}

/**
 * The patch dropping resend records of every owed notice, so the next pass sends each past its
 * backoff: for a session free again after turning notices away.
 */
export function resendNowPatch(row: Task): Record<string, null> {
  const patch: Record<string, null> = {};
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (!isSendable(key, value)) continue;
    const resent = `${RESENT_PREFIX}${value.attempt}:${value.ending}`;
    if ((row.metadata ?? {})[resent] != null) patch[resent] = null;
  }
  return patch;
}

/** Whether `row` holds an ending for the request whose wait on it lapsed. */
export function holdsAnEnding(row: Task): boolean {
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (isMarker(key, value) && value.held === true) return true;
  }
  return false;
}

/**
 * The notices a row still owes, oldest attempt first, rebuilt from markers and the row.
 *
 * @param rows The board's rows, to name a failure's or cancel's cancelled dependents.
 * @param filerOf The board's filer resolver (see {@link cancelledDependents}).
 */
export function owedNotices(
  row: Task,
  boardId: string,
  rows?: readonly Task[],
  filerOf?: (row: Task) => string | undefined
): TaskNotice[] {
  const notices: TaskNotice[] = [];
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (!isSendable(key, value)) continue;
    const cancelled =
      rows !== undefined && (value.ending === "errored" || value.ending === "cancelled")
        ? cancelledDependents(row, rows, filerOf)
        : [];
    notices.push({
      boardId,
      taskId: row.id,
      attempt: value.attempt,
      ending: value.ending,
      ...(value.ending === "completed" ? { output: row.output } : {}),
      ...(value.error !== undefined ? { error: value.error } : {}),
      ...(row.wait != null ? { waitedOn: true as const } : {}),
      ...(cancelled.length > 0 ? { cancelled } : {})
    });
  }
  return notices.sort((a, b) => a.attempt - b.attempt);
}

/**
 * Whether `row` still owes any notice, held ones included: {@link owedNotices} as a boolean,
 * asked of every filed row at every request's end.
 */
export function owesAnyNotice(row: Task): boolean {
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (isMarker(key, value)) return true;
  }
  return false;
}

/** When the earliest owed notice falls due (an old marker without one: at once). */
export function noticeDueAt(row: Task): number | undefined {
  let due: number | undefined;
  for (const [key, value] of Object.entries(row.metadata ?? {})) {
    if (!isSendable(key, value)) continue;
    const at = nextSendAt(row, value);
    due = due === undefined ? at : Math.min(due, at);
  }
  return due;
}

/** A notice's resend record, when a pass has sent it again. */
function resentOf(row: Task, attempt: number, ending: NoticeEnding): { at: number; n: number } | undefined {
  const value = (row.metadata ?? {})[`${RESENT_PREFIX}${attempt}:${ending}`] as { at?: unknown; n?: unknown } | null | undefined;
  return value != null && typeof value.at === "number" && typeof value.n === "number" ? { at: value.at, n: value.n } : undefined;
}

/** When a marker's notice is next sent: {@link nextResendAt} of its due time. */
function nextSendAt(row: Task, marker: OwedMarker): number {
  return nextResendAt(resentOf(row, marker.attempt, marker.ending), marker.due ?? 0);
}

/**
 * Resend backoff: `due` until resent, then last resend + `NOTICE_DUE_MS · 2^n`, capped at
 * {@link NOTICE_RESEND_CAP_MS}. Shared by task notices and worker messages.
 */
export function nextResendAt(resent: { readonly at: number; readonly n: number } | undefined, due: number): number {
  if (resent === undefined) return due;
  return resent.at + Math.min(NOTICE_DUE_MS * 2 ** resent.n, NOTICE_RESEND_CAP_MS);
}

/**
 * When `notice` first fell due, is next sent, and its age's start (due time or last deferral).
 * `undefined` when no longer owed.
 */
export function noticeTimes(
  row: Task,
  notice: Pick<TaskNotice, "attempt" | "ending">
): { due: number; next: number; since: number } | undefined {
  const key = markerKey(notice.attempt, notice.ending);
  const value = (row.metadata ?? {})[key];
  if (!isSendable(key, value)) return undefined;
  const due = value.due ?? 0;
  const deferred = (row.metadata ?? {})[`${DEFERRED_PREFIX}${notice.attempt}:${notice.ending}`] as { at?: unknown } | null | undefined;
  const deferredAt = deferred != null && typeof deferred.at === "number" ? deferred.at : 0;
  return { due, next: nextSendAt(row, value), since: Math.max(due, deferredAt) };
}

/**
 * The patch recording a busy session turning `notice` away at `now`. With `whileRunning`, the
 * filing request: once it stops running the pass sends past backoff ({@link heldWhileRunning}).
 */
export function deferredNoticePatch(
  row: Task,
  notice: Pick<TaskNotice, "attempt" | "ending">,
  now: number,
  whileRunning?: string
): Record<string, { at: number; whileRunning?: string }> {
  if (!isSendable(markerKey(notice.attempt, notice.ending), (row.metadata ?? {})[markerKey(notice.attempt, notice.ending)])) return {};
  return { [`${DEFERRED_PREFIX}${notice.attempt}:${notice.ending}`]: { at: now, ...(whileRunning !== undefined ? { whileRunning } : {}) } };
}

/**
 * The running filing request `notice` was last turned away for, when not resent since: once it
 * parks or ends the notice is due at once.
 */
export function heldWhileRunning(row: Task, notice: Pick<TaskNotice, "attempt" | "ending">): string | undefined {
  const key = markerKey(notice.attempt, notice.ending);
  if (!isSendable(key, (row.metadata ?? {})[key])) return undefined;
  const deferred = (row.metadata ?? {})[`${DEFERRED_PREFIX}${notice.attempt}:${notice.ending}`] as
    | { at?: unknown; whileRunning?: unknown }
    | null
    | undefined;
  if (deferred == null || typeof deferred.at !== "number" || typeof deferred.whileRunning !== "string") return undefined;
  const resent = resentOf(row, notice.attempt, notice.ending);
  return resent === undefined || deferred.at >= resent.at ? deferred.whileRunning : undefined;
}

/** The metadata patch that records one more resend of `notice` at `now`. */
export function resentRecord(row: Task, notice: Pick<TaskNotice, "attempt" | "ending">, now: number): Record<string, unknown> {
  const n = (resentOf(row, notice.attempt, notice.ending)?.n ?? 0) + 1;
  return { [`${RESENT_PREFIX}${notice.attempt}:${notice.ending}`]: { at: now, n } };
}

/**
 * The dependents `row`'s ending cancelled that share its filer, transitively (`causedBy`). They
 * owe no notice, so this one names them.
 *
 * @param filerOf The same filer rule the cascade used. Default: `Task.filer`.
 */
export function cancelledDependents(
  row: Task,
  rows: readonly Task[],
  filerOf: (row: Task) => string | undefined = (task) => task.filer?.sessionId
): string[] {
  const filer = filerOf(row);
  const found: string[] = [];
  const seen = new Set([row.id]);
  for (let level = [row.id]; level.length > 0; ) {
    const causes = new Set(level);
    level = [];
    for (const other of rows) {
      if (seen.has(other.id) || other.status !== "cancelled" || other.causedBy === undefined || !causes.has(other.causedBy)) continue;
      if (filerOf(other) !== filer) continue;
      seen.add(other.id);
      found.push(other.id);
      level.push(other.id);
    }
  }
  return found;
}

/** Whether `row` still owes `notice`: its marker is there and not cleared. */
export function isNoticeOwed(row: Task, notice: Pick<TaskNotice, "attempt" | "ending">): boolean {
  const value = (row.metadata ?? {})[markerKey(notice.attempt, notice.ending)];
  return value !== null && value !== undefined;
}

/** The patch clearing one notice's marker only, so a later ending's marker survives. */
export function clearNotice(notice: Pick<TaskNotice, "attempt" | "ending">): Record<string, null> {
  return { [markerKey(notice.attempt, notice.ending)]: null };
}

/** The dedupe key a notice is acted on once by: task, attempt, ending. */
export function noticeKey(notice: Pick<TaskNotice, "taskId" | "attempt" | "ending">): string {
  return `${notice.taskId}:${notice.attempt}:${notice.ending}`;
}

/** How the conversation routes: by its coordinator's judgment, or by a fixed policy. */
export type NoticePolicy = "judgment" | "fixed";

/** What an ending does in the conversation that filed the task. */
export type NoticeDecision =
  /** A retried attempt: run the board again, so the next attempt starts. No turn. */
  | { readonly act: "run-board" }
  /** An ending: the coordinator's judgment turn reads it and decides. */
  | { readonly act: "wake-turn" }
  /** An ending, under a fixed policy: a line in the conversation. */
  | { readonly act: "line" }
  /** A waited-on row's ending from an old marker: resume the parked turn in the filer's pass. */
  | { readonly act: "resume-wait" };

/** The one choice of what a notice does. */
export function decideNotice(notice: Pick<TaskNotice, "ending" | "waitedOn">, policy: NoticePolicy): NoticeDecision {
  if (notice.ending === "retried") return { act: "run-board" };
  if (notice.waitedOn === true) return { act: "resume-wait" };
  return policy === "judgment" ? { act: "wake-turn" } : { act: "line" };
}

/** The longest output summary a notice's text carries. */
const SUMMARY_LIMIT = 500;

function summary(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
  return text.length > SUMMARY_LIMIT ? `${text.slice(0, SUMMARY_LIMIT)}…` : text;
}

/** A notice in words, for the turn it wakes or the line it lands as. */
export function noticeText(
  notice: TaskNotice,
  task: { readonly goal: string; readonly title?: string; readonly assignee?: string }
): string {
  const named = `Task "${taskTitle(task)}" (${notice.taskId})`;
  const worker = task.assignee ?? "its worker";
  // The dependents its ending cancelled, which owe no notice of their own.
  const cascade =
    notice.cancelled !== undefined && notice.cancelled.length > 0
      ? `; it cancelled the tasks that depended on it: ${notice.cancelled.join(", ")}`
      : "";
  switch (notice.ending) {
    case "completed":
      return `${named} completed by ${worker}: ${summary(notice.output ?? null)}`;
    case "errored":
      return `${named} failed for good with ${worker}: ${notice.error ?? "no error was recorded"}${cascade}`;
    case "retried":
      return `${named} failed with ${worker} and runs again: ${notice.error ?? "no error was recorded"}`;
    case "cancelled":
      return `${named} was cancelled${cascade}`;
  }
}

/** The message-item metadata key a notice line's structured form lives under. */
export const NOTICE_ITEM_KEY = "taskNotice";

/** A notice as its line's item carries it, for a client to read instead of the words. */
export interface NoticeLine {
  /** The ledger the task is on, by id. Absent on a line read off its text alone. */
  readonly boardId?: string;
  readonly taskId: string;
  /** The attempt that ended. Absent on a line read off its text alone. */
  readonly attempt?: number;
  readonly ending: NoticeEnding;
  /** The row's title, or its goal when it has none. */
  readonly title: string;
  /** What came back: a completion's output summary, a failure's error. Absent on a cancel. */
  readonly detail?: string;
  /** On a failure or a cancel: the dependents it cancelled that share its filer, by id. */
  readonly cancelled?: readonly string[];
}

/**
 * The `metadata` a notice line is emitted with:
 * `ctx.emit.message(noticeText(notice, task), { metadata: noticeMetadata(notice, task) })`.
 */
export function noticeMetadata(
  notice: TaskNotice,
  task: { readonly goal: string; readonly title?: string }
): { [NOTICE_ITEM_KEY]: NoticeLine } {
  const detail =
    notice.ending === "completed"
      ? summary(notice.output ?? null)
      : notice.ending === "cancelled"
        ? undefined
        : notice.error ?? "no error was recorded";
  return {
    [NOTICE_ITEM_KEY]: {
      boardId: notice.boardId,
      taskId: notice.taskId,
      attempt: notice.attempt,
      ending: notice.ending,
      title: taskTitle(task),
      ...(detail !== undefined ? { detail } : {}),
      ...(notice.cancelled !== undefined && notice.cancelled.length > 0 ? { cancelled: [...notice.cancelled] } : {})
    }
  };
}

const ENDINGS: readonly NoticeEnding[] = ["completed", "errored", "retried", "cancelled"];

function lineOf(value: unknown): NoticeLine | undefined {
  if (value === null || typeof value !== "object") return undefined;
  const line = value as Record<string, unknown>;
  if (typeof line.taskId !== "string" || typeof line.title !== "string" || !ENDINGS.includes(line.ending as NoticeEnding)) return undefined;
  const cancelled = Array.isArray(line.cancelled) ? line.cancelled.filter((id): id is string => typeof id === "string") : [];
  return {
    ...(typeof line.boardId === "string" ? { boardId: line.boardId } : {}),
    taskId: line.taskId,
    ...(typeof line.attempt === "number" ? { attempt: line.attempt } : {}),
    ending: line.ending as NoticeEnding,
    title: line.title,
    ...(typeof line.detail === "string" ? { detail: line.detail } : {}),
    ...(cancelled.length > 0 ? { cancelled } : {})
  };
}

/**
 * The notice a message item is the line of, read off its `metadata`; a line without metadata is
 * no notice. Clients read this, never {@link noticeText}'s wording.
 */
export function parseNotice(item: {
  readonly type?: string;
  readonly role?: string;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  readonly content?: readonly { readonly type: string; readonly text?: string }[] | undefined;
}): NoticeLine | undefined {
  if (item.type !== undefined && item.type !== "message") return undefined;
  if (item.role === "user") return undefined;
  // A line says what it is in its data, never in its words.
  if (item.metadata === undefined) return undefined;
  return lineOf(item.metadata[NOTICE_ITEM_KEY]);
}

/** The metadata key a notice settled undeliverable is recorded under, on its row. */
export const UNDELIVERABLE_PREFIX = "noticeUndeliverable:";

/**
 * Caller metadata without notice markers or undeliverable records: a filing or patch can't forge,
 * clear or settle a debt.
 */
export function withoutNoticeMarkers(
  metadata: Readonly<Record<string, unknown>> | undefined
): Record<string, unknown> | undefined {
  if (metadata === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(metadata).filter(
      ([key]) =>
        !key.startsWith(OWED_PREFIX) &&
        !key.startsWith(UNDELIVERABLE_PREFIX) &&
        !key.startsWith(RESENT_PREFIX) &&
        !key.startsWith(DEFERRED_PREFIX) &&
        !key.startsWith(TAKEN_PREFIX)
    )
  );
}
