/**
 * Where a finished run's worktree is made again once it was removed.
 *
 * A run's worktree is the host's to remove when its task has ended
 * (`./kit/remove-worktrees`); its branch stays. A later attempt or follow-up
 * provisions as any run does. What works outside an attempt (a talk turn, the
 * changes view) starts from the run record instead, through here.
 */
import { existsSync } from "node:fs";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { RunSourceAnswer, WorkspaceHost } from "@flow-state-dev/workspace";
import type { RunRecordState } from "./run-record";
import { ASK_MARKER_IGNORED, refuseUnusablePlace, worktreesOf } from "./workspace";

/** What a recorded run's worktree is provisioned from, and as. */
export interface RecordedCheckout {
  readonly answer: RunSourceAnswer;
  readonly place: string[];
  readonly branch: string;
}

/**
 * How `host` would make the worktree `record` names again, from the record
 * alone; `undefined` when it wouldn't come back in the same directory: the
 * user's own checkout, a run with kept files beside its checkout or with held
 * work, or a run of another host.
 */
export function recordedCheckout(host: WorkspaceHost, record: RunRecordState): RecordedCheckout | undefined {
  const { remote, branch, workspacePath, baseRef } = record;
  if (remote == null || branch == null || workspacePath == null || record.filesOnly === true || record.held != null) return undefined;
  const answer: RunSourceAnswer = { kind: "repo", repo: remote, ...(baseRef == null ? {} : { baseRef }) };
  // A run's place is its name, which its branch ends with (`branchFor`).
  const place = [branch.slice(branch.lastIndexOf("/") + 1)];
  try {
    return host.locate(answer, { place }).cwd === workspacePath ? { answer, place, branch } : undefined;
  } catch {
    // A repository this host no longer takes.
    return undefined;
  }
}

/**
 * Make `record`'s worktree again, from its branch, when it was removed. The
 * caller holds the checkout. Answers whether the worktree is there.
 */
export async function restoreCheckout(ctx: BlockContext, host: WorkspaceHost, record: RunRecordState): Promise<boolean> {
  if (record.workspacePath == null) return false;
  if (existsSync(record.workspacePath)) return true;
  const recorded = recordedCheckout(host, record);
  if (recorded === undefined) return false;
  const { answer, place, branch } = recorded;
  const worktrees = worktreesOf(ctx);
  refuseUnusablePlace(
    await host.provision(answer, {
      place,
      branch,
      ignored: ASK_MARKER_IGNORED,
      ...(worktrees === undefined ? {} : { worktrees: { collection: worktrees, owner: { kind: "run" as const, id: record.taskId ?? place[0]! }, name: place[0]! } }),
      onSetup: () => ctx.emit.status("Setting up the worktree…"),
    }),
  );
  return true;
}
