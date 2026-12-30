// FIX-2085.
/**
 * The names a clock routine pins: where a user's schedules are
 * stored, the accessor the roster flow declares them under, the two schedule
 * handlers Workforce keeps (a row's `kind`), and the internal entries a
 * fire files its task through. A leaf module with no imports, so the session
 * board and the roster flow share one spelling of each.
 */

/**
 * Where a user's schedules are stored, one row per schedule, at user scope
 * (per organization). **Pinned**: persisted, and part of each schedule's
 * dispatch id (`<orgId>/<userId>/<key>`, the key relative to this pattern).
 */
export const SCHEDULES_PATTERN = "workforce/schedules/*";

/** The accessor the roster flow declares the user's schedule collection under. */
export const SCHEDULES_RESOURCE = "workforceSchedules";

/**
 * The schedule handler of a routine the user or the app made, a row's `kind: "task"`: a fire files an
 * ordinary task on the board of the worker its `input.filer` names. **Pinned**:
 * persisted on each row.
 */
export const TASK_SCHEDULE_HANDLER = "task";

/**
 * {@link TASK_SCHEDULE_HANDLER} for a routine a worker made: its fires file as
 * that worker's own turn does, so what the assignee's flow has the user
 * confirm waits for their yes. Written by the server, from who saved it.
 * **Pinned**: persisted on each row.
 */
export const WORKER_TASK_SCHEDULE_HANDLER = "worker-task";

/**
 * The internal entry on a worker flow that files a scheduled task in the
 * user's conversation with the flow's worker, through the board's own filing.
 * Reached only by a fire's dispatch, never by a caller.
 */
export const FILE_SCHEDULED_TASK_ENTRY = "fileScheduledTask";

/** {@link FILE_SCHEDULED_TASK_ENTRY} for a routine a worker made. */
export const FILE_WORKER_SCHEDULED_TASK_ENTRY = "fileWorkerScheduledTask";

/** The request-state field saying this request files a task a worker scheduled: the board's filing check reads it. */
export const FILED_BY_WORKER_STATE = "workforceFiledByWorker";
