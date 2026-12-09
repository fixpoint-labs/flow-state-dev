/**
 * The resource collections a recording run writes into.
 *
 * The file and gap records are Claude Code's own and are defined here. The plan
 * record and its per-run list marker are the shape every harness shares, so
 * they are defined in `@flow-state-dev/core/harness`, and this module
 * declares them beside its own.
 *
 * Collected here so the agent block and the capability declare the SAME
 * definitions (see `./capability`); two would be two storage slots that look
 * like one. No collection stores file contents.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import {
  OBSERVED_PLAN,
  OBSERVED_PLAN_LIST,
  observedOutcomeSchema,
  observedPlanCollection,
  observedPlanListCollection,
} from "@flow-state-dev/core/harness";
import type { DeclaredResourceEntry } from "@flow-state-dev/core/types";
import { z } from "zod";

/**
 * Accessor key AND storage prefix for the observed file operations, equal so
 * one name appears in the URL, in `ctx.resources` and in the storage key.
 */
export const CLAUDE_CODE_FILE_OPS = "observed-file-ops" as const;
/** Accessor key AND storage prefix for the mutations the recorder could not record. */
export const CLAUDE_CODE_GAPS = "observed-gaps" as const;

/** How a file tool touched a path. */
export type ClaudeCodeFileOpKind = z.infer<typeof claudeCodeFileOpKindSchema>;
/** Runtime validator for {@link ClaudeCodeFileOpKind}. */
const claudeCodeFileOpKindSchema = z.enum(["created", "edited"]);

/**
 * One observed file operation, keyed by `<runId>/<canonical path>`. Every
 * field defaults to null so a partial entry parses inside a recorder that must
 * never break the run.
 */
export const claudeCodeFileOpStateSchema = z.object({
  /** How the path was last touched. */
  lastKind: claudeCodeFileOpKindSchema.nullable().default(null),
  /** How the last touch settled. */
  outcome: observedOutcomeSchema.nullable().default(null),
  /** Epoch millis of the last touch. */
  lastTouchedAt: z.number().nullable().default(null),
  /**
   * How many operations on this path the harness confirmed APPLIED. Applied
   * only: each operation is recorded twice (call and result), and `outcome`
   * covers only the last settlement. Zero means touched but nothing applied.
   */
  appliedCount: z.number().nullable().default(null),
});

/**
 * `**`: a key is the run id then a whole path. `"lazy"` because a reused child
 * session holds every earlier run's entries; the recorder upserts by exact key
 * and must never call `list()`/`count()`, which load the whole prefix.
 */
export const claudeCodeFileOpsCollection = defineResourceCollection({
  pattern: `${CLAUDE_CODE_FILE_OPS}/**`,
  scope: "session",
  prefetchMode: "lazy",
  stateSchema: claudeCodeFileOpStateSchema,
  // `state.read` or the route answers 403; `expose` so a new field is not
  // published silently.
  client: {
    state: { read: true },
    expose: ["lastKind", "outcome", "lastTouchedAt", "appliedCount"],
  },
});

/** Runtime validator for {@link ObservedGapKind}. */
const observedGapKindSchema = z.enum(["file", "plan", "run"]);

/**
 * One entry per mutation the recorder RECOGNISED and could not record
 * faithfully, so a skip is distinguishable from a mutation that never happened.
 *
 * **Keyed by run id and a zero-padded ordinal, never by the failing value**:
 * the commonest gap is a path that cannot become a key. The path goes in the
 * state. The status note emitted alongside cannot be the record: it dedupes on
 * the message and keeps only the latest.
 */
export const claudeCodeGapsCollection = defineResourceCollection({
  pattern: `${CLAUDE_CODE_GAPS}/**`,
  scope: "session",
  prefetchMode: "lazy",
  stateSchema: z.object({
    /**
     * WHICH record this gap stands in for, a closed set so a reader never
     * matches words in `reason`. `run` belongs to neither, such as an
     * unattributable batch confirmation.
     */
    kind: observedGapKindSchema.nullable().default(null),
    /** What could not be recorded, in framework vocabulary. */
    reason: z.string().nullable().default(null),
    /** The path as the run addressed it, when the gap concerns one. */
    rawPath: z.string().nullable().default(null),
    /** Epoch millis the gap was noticed. */
    at: z.number().nullable().default(null),
  }),
  client: {
    state: { read: true },
    expose: ["kind", "reason", "rawPath", "at"],
  },
});

/** Which record a gap stands in for. See the collection's `kind` field. */
export type ObservedGapKind = z.infer<typeof observedGapKindSchema>;

/**
 * The resource map the agent block and the capability both declare when
 * `recordWork` is on. Widened on purpose: a literal type would narrow
 * `ctx.resources` and stop helpers taking a plain `BlockContext` accepting it.
 */
export const claudeCodeWorkRecorderResources: Record<string, DeclaredResourceEntry> = {
  [CLAUDE_CODE_FILE_OPS]: claudeCodeFileOpsCollection,
  [OBSERVED_PLAN]: observedPlanCollection,
  [OBSERVED_PLAN_LIST]: observedPlanListCollection,
  [CLAUDE_CODE_GAPS]: claudeCodeGapsCollection,
};
