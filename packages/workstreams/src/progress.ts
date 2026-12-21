/**
 * The progress entry: the copy of a workstream that anyone in the organization reads.
 *
 * One record per workstream, at `workstream-progress/[owner]/[session]`, org-scoped. Only its
 * owner writes it (`ownerWrites`, which the engine enforces on every write path), and any flow
 * reads it (`flowIsolation: false`), the browser's resource route included. The workstream's
 * session state is the truth; its flow publishes this entry from that state after each turn, and
 * before each stop for the person, so a reader sees the question while it waits.
 */
import { defineResourceCollection, ownerSegment } from "@flow-state-dev/core";
import { z } from "zod";

/** The collection's storage pattern: by owner and workstream session, with no project. */
export const WORKSTREAM_PROGRESS_PATTERN = "workstream-progress/[owner]/[session]";

/** The most recent history lines an entry keeps. The session keeps every line. */
export const PROGRESS_HISTORY_KEPT = 100;

/** Where a workstream stands: still open, done on a verdict, or ended not done. */
export const workstreamStatusSchema = z.enum(["open", "done", "ended"]);
export type WorkstreamStatus = z.infer<typeof workstreamStatusSchema>;

/** What a reader sees of one workstream. */
export const workstreamProgressSchema = z.object({
  /** The workstream's name, as its config gives it. */
  workstream: z.string(),
  /** The key it was opened by. */
  key: z.string(),
  title: z.string(),
  /** The milestone it is at, or where it stopped. */
  milestone: z.string(),
  status: workstreamStatusSchema,
  /** What happened, oldest first: the most recent {@link PROGRESS_HISTORY_KEPT} lines. */
  history: z.array(z.string()),
  /** The question it waits on the person for, or null when it waits on no one. */
  question: z.string().nullable(),
  /** Why it ended not done, or null. */
  endedBecause: z.string().nullable(),
  /** When it was last published, as an ISO timestamp: what a reader judges a quiet workstream by. */
  updatedAt: z.string(),
});
export type WorkstreamProgress = z.infer<typeof workstreamProgressSchema>;

/** The progress entries: one per workstream, written by its owner, read by anyone in the org. */
export const workstreamProgress = defineResourceCollection({
  pattern: WORKSTREAM_PROGRESS_PATTERN,
  scope: "org",
  ownerWrites: { param: "owner" },
  flowIsolation: false,
  stateSchema: workstreamProgressSchema,
  client: { state: { read: true } },
} as Parameters<typeof defineResourceCollection>[0]);

/** The entry key of `userId`'s workstream that runs in session `sessionId`. */
export function progressKey(userId: string, sessionId: string): { owner: string; session: string } {
  return { owner: ownerSegment(userId), session: sessionId };
}
