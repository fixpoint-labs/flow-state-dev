/**
 * Every task on a board, history included: the tasks a request reads, then every page of its
 * finished ones, in filing order. A whole-board read, for the one caller that needs every result
 * (a goal-seek loop's judge, a pattern combining every result); a request reads a durable board's
 * open work and a page of history.
 */
import { MAX_TASK_PAGE, type TaskCollectionRef, type TaskHandle } from "../collection/types";

/** Every task on `ref`, oldest filed first. On a board in memory, its `list()`. */
export async function readEveryTask<TInput, TOutput>(ref: TaskCollectionRef<TInput, TOutput>): Promise<TaskHandle<TInput, TOutput>[]> {
  const byId = new Map(ref.list().map((task) => [task.id, task]));
  if (ref.listPage !== undefined) {
    let cursor: string | undefined;
    do {
      const page = await ref.listPage(undefined, { limit: MAX_TASK_PAGE, ...(cursor !== undefined ? { cursor } : {}) });
      for (const task of page.tasks) if (!byId.has(task.id)) byId.set(task.id, task);
      cursor = page.next;
    } while (cursor !== undefined);
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
