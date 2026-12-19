/**
 * The id a worker session's task board goes by: the collection its rows are
 * kept in, and the board id its tasks are handed over under. A leaf, so a
 * browser bundle reads it without the board's server code.
 */

/**
 * The board id of every worker session's task board, the one `workerFlow`
 * installs: an app names a session's board `<sessionId>.${WORKER_TASK_BOARD_ID}`,
 * and reads its rows from that collection. **Pinned**: the task actions are
 * named for it (`updateTask_tasks`).
 */
export const WORKER_TASK_BOARD_ID = "tasks";
