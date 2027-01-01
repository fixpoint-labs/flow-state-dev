/**
 * What a task's run changed, read live from its checkout through
 * harness-manager's run changes view: under the work while it runs, and in
 * the result once it finished.
 */
import type { ViewValueOf } from "@flow-state-dev/client";
import { CODER_FLOW, runChangesViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useView } from "@flow-state-dev/react";
import { useAppClient } from "../app";

/** The files a run changed with their lines, and its commits. */
export type RunChangesAnswer = ViewValueOf<ReturnType<typeof runChangesViewRef>>;

/**
 * `uncommitted` reads the working tree too, for a run still working. `readable` is false for a task with no run on the
 * coding worker flow, whose view this is; nothing is read then, or while `enabled` is false.
 */
export function useRunChanges(task: CodingBoardTask | undefined, { uncommitted = false, pollMs, enabled = true }: { uncommitted?: boolean; pollMs: number; enabled?: boolean }) {
  const { client } = useAppClient();
  const sessionId = task?.run?.sessionId;
  const readable = sessionId !== undefined && task?.runFlow === CODER_FLOW;
  const read = useView(
    runChangesViewRef(),
    { taskId: task?.id ?? "", ...(uncommitted ? { uncommitted: true } : {}) },
    { client, sessionId, pollIntervalMs: pollMs, enabled: readable && enabled },
  );
  return { readable, value: read.value as RunChangesAnswer | undefined, refresh: read.refresh };
}
