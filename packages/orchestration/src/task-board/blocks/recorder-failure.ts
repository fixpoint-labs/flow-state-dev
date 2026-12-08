/**
 * What a board says when it saved a task's result and then could not announce it. Both backings
 * announce a change after the durable write resolves, so an announcement that throws rejects a
 * call whose write already committed. That is the board's bookkeeping failing, not a task going
 * wrong, so `onError` is not consulted: the run fails.
 *
 * `didWriteLand` answers `true`, `false` or *cannot tell* (permanent for a caller-supplied store
 * and for rows that predate write provenance). Only `false` is routine; the other two are
 * reported, under the verdicts below.
 *
 * The report is a persisted data item, emitted through `ctx._emitDataAwaited`, which rejects
 * rather than dropping its promise (`ctx.emit.data` would let it fail silently). It is stamped
 * with its task, so `task-attribution.ts` excludes this type from that worker's output, and
 * `{ client: false, history: false }`, so it reaches no client and no model.
 */
import { TASK_BOARD_RECORDER_FAILURE_DATA_TYPE } from "@flow-state-dev/contracts/items/task-attribution";
import type { BlockContext } from "@flow-state-dev/core/types";
import { errorText } from "@flow-state-dev/core/helpers";

/**
 * What the board could establish about the write it could not announce: `committed` (only the
 * announcement failed) or `undetermined`. Never collapsed: `undetermined` is the permanent answer
 * for every custom store. A write that committed nothing produces no report.
 */
export type RecorderWriteVerdict = "committed" | "undetermined";

/**
 * Which recorder hit this: a completion, a failure, or the cancel the claim
 * gate writes when a person stopped the request working the task.
 */
export type RecorderKind = "complete" | "fail" | "cancel";

/** The report's payload, as it appears on the emitted item's `value`. */
export interface RecorderFailureReport {
  collectionId: string;
  taskId: string;
  recorder: RecorderKind;
  verdict: RecorderWriteVerdict;
  /** The announcement failure's message, verbatim. */
  error: string;
  /**
   * The drain run this belongs to. Reports accumulate per request and a request can drain a board
   * more than once, so the tail filters on this. Absent where there is no batch (the dispatch gate
   * raises at once).
   */
  runId?: string;
}

/**
 * Emit one recorder-failure report and wait for it to land.
 *
 * @throws {TaskBoardReportFailureError} when the emission rejects or the awaited seam is absent (a
 *   hand-built context): fatal at once, never swallowed by `onError` or a rescue, and never
 *   silently downgraded to `ctx.emit.data`.
 */
export async function reportRecorderFailure(
  ctx: BlockContext,
  report: RecorderFailureReport
): Promise<void> {
  const emit = ctx._emitDataAwaited;
  if (emit === undefined) {
    throw new TaskBoardReportFailureError(
      report,
      new Error(
        "this execution context provides no awaited emission seam, and the " +
          "fire-and-forget emitter cannot confirm the report was delivered"
      )
    );
  }
  try {
    await emit.call(
      ctx,
      TASK_BOARD_RECORDER_FAILURE_DATA_TYPE,
      { ...report },
      {
        // Persisted: the entry must survive the run. For the drain's tail and tooling only.
        transient: false,
        itemVisibility: { client: false, history: false },
      }
    );
  } catch (err) {
    throw new TaskBoardReportFailureError(report, err);
  }
}

/**
 * Read one drain's recorder-failure reports off a request's item buffer. Package-internal: only
 * the board's own run state can supply a usable `runId`. Filtered by `runId` alone, which already
 * identifies the board and the run (a nested board's reports carry its own stamp); collection id
 * would drop every report on a factory board, which reports under the ref's own id.
 */
export function recorderFailuresForRun(
  items: readonly unknown[],
  runId: string
): RecorderFailureReport[] {
  const found: RecorderFailureReport[] = [];
  for (const raw of items) {
    const item = raw as {
      type?: string;
      dataType?: string;
      value?: Partial<RecorderFailureReport>;
    };
    if (item.type !== "data") continue;
    if (item.dataType !== TASK_BOARD_RECORDER_FAILURE_DATA_TYPE) continue;
    const data = item.value;
    if (data?.runId !== runId) continue;
    found.push(data as RecorderFailureReport);
  }
  return found;
}

/**
 * The board could not even report that it had failed to record something. Fatal where it happens:
 * the deferral works by leaving a report for the tail, and that is what failed. Every recorder
 * rethrows it, whatever `onError` says.
 */
export class TaskBoardReportFailureError extends Error {
  readonly code = "task-board-report-failure";
  readonly report: RecorderFailureReport;

  constructor(report: RecorderFailureReport, cause: unknown) {
    super(
      `task board could not report a recorder failure on task ` +
        `"${report.taskId}" (${report.recorder}, ${report.verdict}): ` +
        errorText(cause)
    );
    this.name = "TaskBoardReportFailureError";
    this.report = report;
    this.cause = cause;
  }
}

/**
 * The error a run fails with once its reports are in; its own class so the error recorder never
 * lets `onError` swallow it when it arrives rescued (the dispatch gate's raise).
 */
export class TaskBoardRecorderFailureError extends Error {
  readonly code = "task-board-recorder-failure";
  readonly reports: readonly RecorderFailureReport[];

  constructor(reports: readonly RecorderFailureReport[]) {
    super(describeReports(reports));
    this.name = "TaskBoardRecorderFailureError";
    this.reports = reports;
  }
}

/** Name every task whose bookkeeping failed, not just the first. */
function describeReports(reports: readonly RecorderFailureReport[]): string {
  const each = reports
    .map(
      (r) =>
        `task "${r.taskId}" (${r.recorder}, ${r.verdict}): ${r.error}`
    )
    .join("; ");
  const subject =
    reports.length === 1 ? "1 task's result" : `${reports.length} tasks' results`;
  return (
    `task board could not record ${subject} — the write was saved, or may have ` +
    `been, and the change could not be announced: ${each}`
  );
}

/**
 * A plan drain failed after it handed `taskId` to a session of its own (see
 * `dispatch-task.ts`). The row is that session's, so this is never recorded on
 * it: every recorder rethrows it, whatever `onError` says, and the drain's
 * request fails.
 */
export class HandedOverTaskError extends Error {
  constructor(boardId: string, taskId: string, cause: unknown) {
    super(
      `[task-board] "${boardId}" handed task "${taskId}" to a session of its own and then failed, so the plan ` +
        `fails: ${errorText(cause)}`
    );
    this.name = "HandedOverTaskError";
    this.cause = cause;
  }
}
