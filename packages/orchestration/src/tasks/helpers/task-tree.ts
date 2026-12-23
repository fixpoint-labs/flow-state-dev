/**
 * A task's tree across the boards its sessions filed on: the children of each task, read through
 * the ledger's `parent` index across the owner's sessions (`ctx.resources.acrossSessions()`), one
 * level at a time, so a tree a task's session split onto its own board reads whole.
 */
import type { AcrossSessionsCollection, BlockContext } from "@flow-state-dev/core/types";
import { TASK_PARENT_INDEX } from "../collection/define-task-collection";
import type { Task } from "../schema/task";

/**
 * The tasks under `id` on ledger `collectionId`, at every level, across the owner's sessions;
 * `undefined` where the running context reads no ledger across sessions.
 */
export async function tasksUnderAcrossSessions(ctx: BlockContext, collectionId: string, id: string): Promise<Task[] | undefined> {
  const across = (ctx.resources.acrossSessions?.() as Record<string, AcrossSessionsCollection | undefined> | undefined)?.[collectionId];
  if (across === undefined) return undefined;
  const found: Task[] = [];
  // A parent is fixed at filing and names a task already filed, so no cycle is written; the seen set guards the read.
  const seen = new Set<string>([id]);
  for (let level = [id]; level.length > 0; ) {
    const next: Task[] = [];
    for (const parent of level) {
      let after: string | undefined;
      do {
        const page = await across.list({ where: { index: TASK_PARENT_INDEX, value: parent }, ...(after !== undefined ? { after } : {}) });
        for (const entry of page.entries) {
          const task = entry.value as unknown as Task;
          if (task.parent !== parent || seen.has(task.id)) continue;
          seen.add(task.id);
          next.push(task);
        }
        after = page.next;
      } while (after !== undefined);
    }
    found.push(...next);
    level = next.map((task) => task.id);
  }
  return found;
}

/**
 * The tasks under `id` on one board, at every level, read one level at a time by `parent`. A
 * cycle can't be filed (a parent is fixed at filing and names a task already there); the seen set
 * guards the read anyway.
 */
export function tasksUnderOnBoard(board: readonly Task[], id: string): Task[] {
  const found: Task[] = [];
  const seen = new Set<string>([id]);
  for (let level = [id]; level.length > 0; ) {
    const next = board.filter((t) => t.parent !== undefined && level.includes(t.parent) && !seen.has(t.id));
    for (const t of next) seen.add(t.id);
    found.push(...next);
    level = next.map((t) => t.id);
  }
  return found;
}

