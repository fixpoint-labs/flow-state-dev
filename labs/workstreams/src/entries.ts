/**
 * The workstream entry: the report a workstream session publishes after each turn, so people in its
 * project can read where it stands. Same rule as FIX-1793's entry: org-scoped, keyed by owner, and
 * only the owner writes it (the engine enforces `ownerWrites`). The session's own state is the
 * truth; the entry is what others see.
 */
import { defineResourceCollection, ownerSegment } from "@flow-state-dev/core";
import { z } from "zod";

export const ENTRIES_PATTERN = "workstream-entries/[project]/[owner]/[id]";

export const entryStateSchema = z.object({
  title: z.string(),
  type: z.string(),
  phase: z.string(),
  done: z.boolean(),
  history: z.array(z.string()),
  /** The owner question it waits on, if any. */
  ownerQuestion: z.string().nullable(),
  /** The session that decides; grants nothing to anyone but the owner. */
  sessionId: z.string()
});

export type WorkstreamEntry = z.infer<typeof entryStateSchema>;

export const workstreamEntries = defineResourceCollection({
  pattern: ENTRIES_PATTERN,
  scope: "org",
  ownerWrites: { param: "owner" },
  // Read by the workstream flow and by any flow showing a project's progress.
  flowIsolation: false,
  stateSchema: entryStateSchema
} as Parameters<typeof defineResourceCollection>[0]);

/** The entry key for `userId`'s workstream `id` in `project`. */
export function entryKey(project: string, userId: string, id: string): Record<string, string> {
  return { project, owner: ownerSegment(userId), id };
}
