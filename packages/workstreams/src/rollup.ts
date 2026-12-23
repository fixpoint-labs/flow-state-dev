/**
 * How a set of workstreams stands, worked out from their progress entries each time it is read:
 * how many are open, done and ended, how many wait on a person, where the open ones are, and which
 * went quiet. Nothing is stored: a total kept beside the entries would drift from them, and every
 * owner's publish would contend on it.
 *
 * A pure function over entries the caller already read (one prefix read on the server, the
 * resource route in a browser), so both answer the same way. It imports only types.
 */
import type { WorkstreamProgress, WorkstreamStatus } from "./progress";

/** How long an open workstream can go without a publish before it reads as quiet: seven days. */
export const QUIET_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** The fields of an entry the rollup reads. A caller may pass more, a storage key among them. */
export type RollupEntry = Pick<WorkstreamProgress, "milestone" | "status" | "question" | "updatedAt">;

/** Options for {@link rollupWorkstreams}. */
export interface RollupOptions {
  /** The time to judge quiet against, in milliseconds. Defaults to the clock's. */
  readonly now?: number;
  /** How long without a publish reads as quiet. Defaults to {@link QUIET_AFTER_MS}. */
  readonly quietAfterMs?: number;
}

/** How a set of workstreams stands. */
export interface WorkstreamRollup<T extends RollupEntry> {
  /** How many workstreams the set has, finished ones included. */
  readonly workstreams: number;
  /** How many carry each status. `open` includes the ones waiting on a person. */
  readonly byStatus: Record<WorkstreamStatus, number>;
  /** How many open workstreams wait on a person's answer. */
  readonly waiting: number;
  /** How many open workstreams are at each milestone, for the milestones present. */
  readonly byMilestone: Record<string, number>;
  /** The open workstreams with no publish for the threshold, oldest first, as the caller passed them. */
  readonly quiet: T[];
}

/**
 * Roll up `entries`. A done or ended workstream is counted but never quiet and never at a
 * milestone: it needs no one. An open one waiting on a person can be quiet, since that person is
 * who to chase.
 */
export function rollupWorkstreams<T extends RollupEntry>(entries: readonly T[], options: RollupOptions = {}): WorkstreamRollup<T> {
  const now = options.now ?? Date.now();
  const quietAfterMs = options.quietAfterMs ?? QUIET_AFTER_MS;
  const byStatus: Record<WorkstreamStatus, number> = { open: 0, done: 0, ended: 0 };
  // No prototype: a milestone name is the config's own word, `__proto__` included.
  const byMilestone = Object.create(null) as Record<string, number>;
  let waiting = 0;
  const quiet: { entry: T; at: number }[] = [];
  for (const entry of entries) {
    byStatus[entry.status] += 1;
    if (entry.status !== "open") continue;
    byMilestone[entry.milestone] = (byMilestone[entry.milestone] ?? 0) + 1;
    if (entry.question !== null) waiting += 1;
    const at = Date.parse(entry.updatedAt);
    if (now - at >= quietAfterMs) quiet.push({ entry, at });
  }
  quiet.sort((a, b) => a.at - b.at);
  return { workstreams: entries.length, byStatus, waiting, byMilestone, quiet: quiet.map((q) => q.entry) };
}
