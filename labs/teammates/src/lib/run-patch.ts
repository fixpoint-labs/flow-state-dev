/**
 * One changed file's diff, read from a coding task's run: what the review's
 * Files list opens a file with. Read in the run's own session through
 * harness-manager's run changes view, which answers only for the task that
 * session ran and refuses a path the run didn't change. A read that doesn't
 * answer in time fails, so the file says so and offers Retry, rather than
 * reading forever: a browser queues a request behind its held connections
 * without sending it.
 */
import type { Client } from "@flow-state-dev/client";
import { CODER_FLOW, runChangesViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { RunChangesPatch } from "@flow-state-dev/ui/components/run-changes.tsx";

/** How long a patch read may take before the file says it failed. The read answers in about a second. */
export const PATCH_READ_TIMEOUT_MS = 20_000;

/**
 * The reader of `task`'s file diffs, or `undefined` for a task with no run
 * session, or one not run on the coding worker flow (whose view this is).
 * `uncommitted` reads the working tree's diff, for a run still working.
 * `timeoutMs` (default {@link PATCH_READ_TIMEOUT_MS}) is how long a read may
 * take before it rejects; the request itself is left to land or not.
 */
export function runPatchReader(
  client: Pick<Client, "view">,
  task: CodingBoardTask | undefined,
  options: { uncommitted?: boolean; timeoutMs?: number } = {},
): ((path: string) => Promise<RunChangesPatch>) | undefined {
  const taskId = task?.id;
  const sessionId = task?.run?.sessionId;
  if (taskId === undefined || sessionId === undefined || task?.runFlow !== CODER_FLOW) return undefined;
  const timeoutMs = options.timeoutMs ?? PATCH_READ_TIMEOUT_MS;
  return async (path) => {
    const read = client.view(runChangesViewRef(), { taskId, path, ...(options.uncommitted === true ? { uncommitted: true } : {}) }, { sessionId });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the server didn't answer in ${Math.round(timeoutMs / 1000)} s.`)), timeoutMs);
    });
    try {
      const { patch } = (await Promise.race([read, late])).value;
      if (patch === null) throw new Error("The run's changes view answered no patch.");
      return patch;
    } finally {
      clearTimeout(timer);
    }
  };
}
