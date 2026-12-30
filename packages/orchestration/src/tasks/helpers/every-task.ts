/**
 * Every task on a board, history included: the tasks a request reads, then every page of its
 * finished ones, in filing order. A whole-board read, for the one caller that needs every result
 * (a goal-seek loop's judge, a pattern combining every result); a request reads a durable board's
 * open work and a page of history.
 */
import { MAX_TASK_PAGE, type TaskCollectionRef, type TaskHandle } from "../collection/types";

/**
 * Every task on `ref`, oldest filed first. On a board in memory, its `list()`, in its own order. On
 * a durable board, history (read newest first) is put oldest first ahead of the tasks in play, and
 * the sort on filing time is stable, so tasks filed in one tick keep that order rather than an id
 * order (`task-10` before `task-2`).
 */
export async function readEveryTask<TInput, TOutput>(ref: TaskCollectionRef<TInput, TOutput>): Promise<TaskHandle<TInput, TOutput>[]> {
  const listed = ref.list();
  if (ref.listPage === undefined) return listed;
  const inPlay = new Set(listed.map((task) => task.id));
  const history: TaskHandle<TInput, TOutput>[] = [];
  let cursor: string | undefined;
  do {
    const page = await ref.listPage(undefined, { limit: MAX_TASK_PAGE, ...(cursor !== undefined ? { cursor } : {}) });
    for (const task of page.tasks) if (!inPlay.has(task.id)) history.push(task);
    cursor = page.next;
  } while (cursor !== undefined);
  return [...history.reverse(), ...listed].sort((a, b) => a.createdAt - b.createdAt);
}
