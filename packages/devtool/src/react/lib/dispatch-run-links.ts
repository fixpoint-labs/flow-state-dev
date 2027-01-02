/**
 * Decodes a dispatch run's two server-stamped labels, and pairs runs with the board tasks
 * they are doing. The engine (`resolveDispatchRunSession`) stamps both; either may be absent.
 *
 * A pairing is best-effort, a link to follow rather than proof of ownership. A run's key names
 * a board, but no task event carries the board's id, so a single wrong claimant can't be
 * detected. It is also judged only among the runs loaded, which may be one page.
 */
// From the `types` subpath: the package root reaches the model resolver, which imports
// `node:module` and breaks a browser bundle.
import { readFramed as readFramedField } from "@flow-state-dev/core/types";
import type { ChildSessionSummary } from "@flow-state-dev/client";
import type { CollectionView, Task } from "./task-collection-state";

/** A dispatch run's `topic` label, decoded as the session key a task board's dispatch writes. */
export type DispatchRunKey =
  | {
      policy: "per-task";
      /** The declaring board's stable id. */
      boardId: string;
      /** The one row this run runs. */
      taskId: string;
    }
  | {
      policy: "per-worker";
      /** The declaring board's stable id. */
      boardId: string;
      /** The assignee whose every row this run runs. */
      assignee: string;
    };

/** A dispatch run's `coordinate` label, split into the entry it was dispatched for. */
export type DispatchRunEntry = {
  /** The dispatch type — `task` for a board's dispatch, `internal` otherwise. */
  type: string;
  /** The entry name on that type's map, e.g. `implement`. */
  action: string;
};

/**
 * Read one length-framed field with core's codec, refusing an empty value: the envelope
 * requires every field of a task key to be non-empty.
 */
function readFramed(input: string, at: number): { value: string; next: number } | null {
  const field = readFramedField(input, at);
  return field === null || field.value.length === 0 ? null : field;
}

/**
 * Decode a `topic` label as a task board's session key: `task|framed(boardId)|framed(taskId)`
 * or `worker|framed(boardId)|framed(assignee)`, where `framed(v)` is `<length>:<v>`, with
 * nothing trailing. `null` for anything else, such as a `{ key }` policy's own string. A
 * custom key spelled like a preset can't be told apart from one.
 */
export function decodeDispatchRunKey(
  topic: string | undefined | null
): DispatchRunKey | null {
  // A store may hand back an absent key as `null` or `undefined`.
  if (topic == null || topic.length === 0) return null;

  const tag = topic.startsWith("task|")
    ? "per-task"
    : topic.startsWith("worker|")
      ? "per-worker"
      : null;
  if (tag === null) return null;

  const board = readFramed(topic, topic.indexOf("|") + 1);
  if (board === null) return null;
  if (topic[board.next] !== "|") return null;

  const second = readFramed(topic, board.next + 1);
  if (second === null || second.next !== topic.length) return null;

  return tag === "per-task"
    ? { policy: "per-task", boardId: board.value, taskId: second.value }
    : { policy: "per-worker", boardId: board.value, assignee: second.value };
}

/**
 * Split a `coordinate` label, `<type>:<target>`, at its first `:`; a dispatch type never
 * contains one. `null` for an absent label or one with no separator. For display only.
 */
export function decodeDispatchRunEntry(
  coordinate: string | undefined | null
): DispatchRunEntry | null {
  if (coordinate == null || coordinate.length === 0) return null;
  const separator = coordinate.indexOf(":");
  if (separator <= 0 || separator === coordinate.length - 1) return null;
  return { type: coordinate.slice(0, separator), action: coordinate.slice(separator + 1) };
}

/** A task and the board it was rendered under, so a link can name both. */
export type LinkedTask = {
  /** The board's `collectionId`, as the Tasks panel shows it. */
  collectionId: string;
  task: Task;
};

/**
 * Whether a task fits the decoded key: by id for `per-task`, by assignee for `per-worker`. An
 * unassigned row fits no assignee. A store may hand back an absent assignee as `null`.
 */
function fits(key: DispatchRunKey, task: Task): boolean {
  if (key.policy === "per-task") return task.id === key.taskId;
  return task.assignee != null && task.assignee === key.assignee;
}

/** Pair the session's dispatch runs with the board tasks their keys name, leaving ambiguous pairings out. */
export function linkDispatchRunsToTasks(
  dispatchRuns: readonly ChildSessionSummary[],
  collections: readonly CollectionView[]
): {
  /** Dispatch run for a task, keyed by {@link taskLinkKey}. */
  byTask: Map<string, ChildSessionSummary>;
  /** Every task one dispatch run covers, keyed by dispatch run id. */
  byDispatchRun: Map<string, LinkedTask[]>;
} {
  // Every task in every collection that fits a run's key.
  const claims: Array<{ collectionId: string; task: Task; dispatchRun: ChildSessionSummary }> = [];
  for (const dispatchRun of dispatchRuns) {
    const key = decodeDispatchRunKey(dispatchRun.topic);
    if (key === null) continue;
    for (const collection of collections) {
      for (const entry of collection.tasks) {
        if (!fits(key, entry.task)) continue;
        claims.push({ collectionId: collection.id, task: entry.task, dispatchRun });
      }
    }
  }

  // A run belongs to one board, and nothing on a task says which board that is. So link
  // nothing when tasks in several collections fit one run, or several runs fit one task: at
  // most one of them is right.
  const boardsClaimedBy = new Map<string, Set<string>>();
  const runsClaiming = new Map<string, Set<string>>();
  for (const claim of claims) {
    add(boardsClaimedBy, claim.dispatchRun.id, claim.collectionId);
    add(runsClaiming, taskLinkKey(claim.collectionId, claim.task.id), claim.dispatchRun.id);
  }

  const byTask = new Map<string, ChildSessionSummary>();
  const byDispatchRun = new Map<string, LinkedTask[]>();
  for (const claim of claims) {
    const key = taskLinkKey(claim.collectionId, claim.task.id);
    if ((boardsClaimedBy.get(claim.dispatchRun.id)?.size ?? 0) > 1) continue;
    if ((runsClaiming.get(key)?.size ?? 0) > 1) continue;
    byTask.set(key, claim.dispatchRun);
    const linked = byDispatchRun.get(claim.dispatchRun.id);
    const value: LinkedTask = { collectionId: claim.collectionId, task: claim.task };
    if (linked === undefined) byDispatchRun.set(claim.dispatchRun.id, [value]);
    else linked.push(value);
  }

  return { byTask, byDispatchRun };
}

/** Add `value` to the set at `key`, creating the set on first sight. */
function add(index: Map<string, Set<string>>, key: string, value: string): void {
  const bucket = index.get(key);
  if (bucket === undefined) index.set(key, new Set([value]));
  else bucket.add(value);
}

/**
 * The `byTask` key. Joined on NUL because both ids are free-form. Keep it as the escape
 * sequence: a literal NUL byte makes git show this file as binary.
 */
export function taskLinkKey(collectionId: string, taskId: string): string {
  return `${collectionId}\u0000${taskId}`;
}

/**
 * How a session list describes a dispatch run: work the dispatcher `spawned`, or a session it
 * `re-used`. Read from the key alone. A `per-worker` session is re-entered by every row its
 * assignee runs, so it reads `re-used`; everything else reads `spawned`, including a retried
 * `per-task` run, because the session doesn't record re-entry.
 */
export type DispatchRunOrigin = "spawned" | "re-used";

/** {@link DispatchRunOrigin}, read off the run's derivation key. */
export function dispatchRunOrigin(topic: string | undefined | null): DispatchRunOrigin {
  return decodeDispatchRunKey(topic)?.policy === "per-worker" ? "re-used" : "spawned";
}
