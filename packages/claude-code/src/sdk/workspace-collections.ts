/**
 * The collection a projected run writes its unresolved outcomes into.
 *
 * Declared here for the reason `./work-collections` gives. Only outcomes
 * someone must be told about land here; clean writes are not recorded.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import type { DeclaredResourceEntry } from "@flow-state-dev/core/types";
import { z } from "zod";

/** Accessor key AND storage prefix, one string as in `./work-collections`. */
export const CLAUDE_CODE_WORKSPACE_OUTCOMES = "workspace-outcomes" as const;

/**
 * One outcome a flush could not settle, keyed by `<runId>/<path>`. Fields
 * default to null so a partial entry parses inside a flush that must not break.
 */
export const claudeCodeWorkspaceOutcomeStateSchema = z.object({
  /**
   * Why the path is here.
   *
   * `orphan` — written outside every writable mount, so nothing owns it.
   * `conflict` — two writers touched it and neither won.
   * `contested` — another run was writing it, so this one stood off; nothing
   * was written, so there are no hashes.
   */
  kind: z.enum(["orphan", "conflict", "contested"]).nullable().default(null),
  /** The path as the workspace holds it, e.g. `artifacts/notes.md`. */
  path: z.string().nullable().default(null),
  /**
   * The three hashes a conflict carries. All null on an orphan, which has no
   * disagreement to describe. On a conflict, `ours: null` is its own statement:
   * the run deleted the path while somebody else changed it.
   */
  base: z.string().nullable().default(null),
  theirs: z.string().nullable().default(null),
  ours: z.string().nullable().default(null),
  /** Epoch millis the flush decided this. */
  at: z.number().nullable().default(null),
});

/** See {@link CLAUDE_CODE_WORKSPACE_OUTCOMES} for why the key and prefix are one string. */
export const claudeCodeWorkspaceOutcomesCollection = defineResourceCollection({
  pattern: `${CLAUDE_CODE_WORKSPACE_OUTCOMES}/**`,
  scope: "session",
  prefetchMode: "lazy",
  stateSchema: claudeCodeWorkspaceOutcomeStateSchema,
  client: {
    state: { read: true },
    expose: ["kind", "path", "base", "theirs", "ours", "at"],
  },
});

/**
 * The resource map the capability declares, widened for the reason
 * `claudeCodeWorkRecorderResources` is.
 */
export const claudeCodeWorkspaceResources: Record<string, DeclaredResourceEntry> = {
  [CLAUDE_CODE_WORKSPACE_OUTCOMES]: claudeCodeWorkspaceOutcomesCollection,
};
