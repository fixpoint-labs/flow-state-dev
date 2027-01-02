/**
 * Removes the worktrees of coding tasks that ended, as other tasks end.
 *
 * Each coding run gets a worktree, a full checkout plus whatever its setup
 * installed, and nothing else takes one back. When one of a user's tasks
 * ends, this looks at that user's worktrees and removes each one that holds
 * nothing its branch doesn't:
 *
 * - every task that ran there, and every follow-up of it, ended at least
 *   `afterMs` ago (a plugin or the user still reads a fresh one);
 * - its branch merged (workspace's `workMerged`), or has no commit of its own;
 * - nothing in it is uncommitted, no run or talk is in it, and git ignores
 *   nothing there but output a build or an install makes again (`node_modules`,
 *   `dist`, `.next`). A mockup in an ignored folder keeps it.
 *
 * Anything it can't tell is kept. The branch and the coding agent's
 * conversation stay, so a retry, a follow-up or a message makes the worktree
 * again in the same place and goes on. The selection, the proof and the
 * removal are workspace's `removeMergedWorktrees`; this only knows the tasks.
 *
 * Two parts, as `./drop-screenshots` has: a fill of Workforce's `taskSettled`
 * point, and the coding flow's internal entry it sends the ended run's session to, so the
 * conversation that hears the ending never waits on git or GitHub.
 */
import { existsSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { handler } from "@flow-state-dev/core";
import { dispatchThroughSeam, entriesAcrossSessions, heldSessionReach, requestHostOf } from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { TASK_FOLLOW_UP_INDEX, TASK_RUN_SESSION_INDEX, taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration/internal";
import { isTerminalStatus, type Task } from "@flow-state-dev/orchestration/tasks";
import { CONVERSATION_LEDGER_ID, conversationLedgerResources } from "@flow-state-dev/workforce/internal";
import { removeMergedWorktrees, WORKTREES, worktreesCollection, type ListedWorktree, type WorkspaceHost } from "@flow-state-dev/workspace";
import { z } from "zod";
import { RUNS, runRecordCollection, type RunRecordState } from "../run-record";
import { CODER_FLOW } from "../coder-flow-name";
import { recordedCheckout } from "../restore-checkout";
import { RUN_FILES_DIR } from "../run-files";
import { singleFlight } from "../single-flight";
import { worktreesOf } from "../workspace";

/** The coding flow's internal entry that removes a user's finished worktrees. */
export const REMOVE_WORKTREES = "removeFinishedWorktrees";

/** Whether every task of `record`'s run, its follow-ups included, ended by `before`. Read from the store each time. */
async function runEnded(ctx: BlockContext, record: RunRecordState, before: number): Promise<boolean> {
  if (record.childSessionId == null || record.chainRoot == null) return false;
  const reach = heldSessionReach(ctx);
  const read = (index: string, value: string) => entriesAcrossSessions(reach, CONVERSATION_LEDGER_ID, { index, value });
  const [ran, followUps] = await Promise.all([read(TASK_RUN_SESSION_INDEX, record.childSessionId), read(TASK_FOLLOW_UP_INDEX, record.chainRoot)]);
  // No task left to ask: nothing says the run is over.
  if (ran.length === 0) return false;
  return [...ran, ...followUps].every(({ value }) => {
    const task = value as unknown as Task;
    return isTerminalStatus(task.status) && task.completedAt !== undefined && task.completedAt <= before;
  });
}

/** Remove the finished worktrees of the request's user on `host`. */
async function removeFinished(ctx: BlockContext, host: WorkspaceHost, afterMs: number): Promise<void> {
  const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);
  const records = new Map<string, RunRecordState[]>();
  const collection = ctx.resources[RUNS] as { list(): Promise<ReadonlyArray<{ state: unknown }>> };
  for (const ref of await collection.list()) {
    const record = ref.state as RunRecordState;
    if (record.workspacePath == null) continue;
    const at = real(record.workspacePath);
    records.set(at, [...(records.get(at) ?? []), record]);
  }
  const finished = async (worktree: ListedWorktree): Promise<boolean> => {
    // Another user's, or one no board run made: not this user's to judge.
    const runs = records.get(worktree.cwd) ?? [];
    if (runs.length === 0) return false;
    for (const record of runs) {
      // Only on the run's own branch, and only where it would be made again.
      if (record.branch !== worktree.branch || recordedCheckout(host, record) === undefined) return false;
      if (!(await runEnded(ctx, record, Date.now() - afterMs))) return false;
    }
    return true;
  };
  const worktrees = worktreesOf(ctx);
  const report = await removeMergedWorktrees(host, {
    finished,
    takeUnchanged: true,
    // The run's own files are the host's, read while it ran: they go with the worktree.
    rebuildable: [RUN_FILES_DIR.split(sep).join("/")],
    removal: { keepHarnessState: true, ...(worktrees === undefined ? {} : { worktrees }) },
  });
  for (const { outcome, worktree, reason } of report.worktrees) {
    if (outcome === "removed") console.log(`[harness-manager] removed the finished worktree ${worktree.cwd} (${reason}); its branch ${worktree.branch} is kept.`);
    if (outcome === "failed") console.warn(`[harness-manager] the finished worktree ${worktree.cwd} wasn't removed: ${reason}`);
  }
}

/** The entry's definition, for the coding flow's `internal.actions`. It touches nothing of the session it runs in, so it runs beside a run there. */
export function removeWorktreesEntry(host: WorkspaceHost, afterMs: number) {
  // Tasks that end together share one sweep.
  const shared = singleFlight<void>();
  return {
    inputSchema: z.object({}),
    concurrency: "allow" as const,
    block: handler({
      name: "coder-remove-worktrees",
      inputSchema: z.object({}),
      outputSchema: z.object({}),
      resources: { ...conversationLedgerResources, [RUNS]: runRecordCollection, [WORKTREES]: worktreesCollection },
      execute: async (_input, ctx) => {
        await shared(ctx.user!.identity.id, () => removeFinished(ctx, host, afterMs));
        return {};
      },
    }),
  };
}

/** The fill. A sweep that can't be sent leaves every worktree kept, for the next task that ends. */
export const removeWorktreesFill = handler({
  name: "harnesses-remove-worktrees",
  inputSchema: taskSettledHook.inputSchema,
  execute: async ({ task }: TaskSettledValue, ctx) => {
    const run = task.run?.sessionId;
    if (run === undefined) return {};
    try {
      const ran = await requestHostOf(ctx)?.sessions?.read(run);
      // A plain worker's task made no worktree, and its flow has no such entry.
      if (ran === undefined || ran.flowKind !== CODER_FLOW) return {};
      const sent = await dispatchThroughSeam(ctx, {
        type: "internal",
        action: REMOVE_WORKTREES,
        flowKind: ran.flowId ?? ran.flowKind,
        session: { id: run },
        payload: {},
        from: "harnesses-remove-worktrees",
      });
      if (!sent.ok) console.warn(`[harness-manager] finished worktrees weren't looked at: ${sent.detail}`);
    } catch (error) {
      console.warn(`[harness-manager] finished worktrees weren't looked at: ${errorText(error)}`);
    }
    return {};
  },
});
