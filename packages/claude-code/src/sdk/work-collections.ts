/**
 * The resource collections a recording run writes into.
 *
 * The file and gap records are Claude Code's own and are defined here. The plan
 * record and its per-run list marker are the shape every harness shares, so
 * they are defined in `@flow-state-dev/core/harness`, and this module
 * declares them beside its own.
 *
 * All of them are collected here rather than inside the agent block so the block and
 * the capability contribute the SAME definitions — a capability's `tools` do
 * not carry resource declarations up to the flow (see `./capability`), so the
 * capability has to declare these itself, and two separate definitions would
 * be two storage slots that look like one.
 *
 * Neither collection stores file contents. A file entry is an index into the
 * working tree: which path the run's file tools touched, how, when, and how the
 * attempt settled.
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
 * Accessor key AND storage prefix for the observed file operations. The two are
 * deliberately the same string: the HTTP resource route addresses a collection
 * by its accessor key in `flow.resources`, while the store keys rows by the
 * pattern prefix, so keeping them equal means one name appears in the URL, in
 * `ctx.resources`, and in the storage key.
 */
export const CLAUDE_CODE_FILE_OPS = "observed-file-ops" as const;
/** Accessor key AND storage prefix for the mutations the recorder could not record. */
export const CLAUDE_CODE_GAPS = "observed-gaps" as const;

/** How a file tool touched a path. */
export type ClaudeCodeFileOpKind = z.infer<typeof claudeCodeFileOpKindSchema>;
/** Runtime validator for {@link ClaudeCodeFileOpKind}. */
const claudeCodeFileOpKindSchema = z.enum(["created", "edited"]);

// BP-023; BP-030.
/**
 * One observed file operation, keyed by `<runId>/<canonical path>`.
 *
 * Every field is nullable with a null default so a row written by an
 * older or newer shape still parses instead of throwing inside a recorder that
 * is required never to break the run.
 */
export const claudeCodeFileOpStateSchema = z.object({
  /** How the path was last touched. */
  lastKind: claudeCodeFileOpKindSchema.nullable().default(null),
  /** How the last touch settled. */
  outcome: observedOutcomeSchema.nullable().default(null),
  /** Epoch millis of the last touch. */
  lastTouchedAt: z.number().nullable().default(null),
  // BP-030.
  /**
   * How many operations on this path the harness confirmed APPLIED.
   *
   * **Applied only, not every operation recorded** — and the first reason is
   * decisive rather than a preference. An operation is recorded TWICE, once
   * when its call is seen and once when its result arrives, so a count of
   * everything recorded reads as double the work the run did. The second
   * reason is what makes the number worth exposing: `outcome` beside it
   * describes only the LAST settlement, so a count that folded attempts in
   * with confirmations would leave nothing at all saying how many of a path's
   * touches actually landed.
   *
   * Null on a row written before this field existed, which is NOT the
   * same as `0`: zero means this run touched the path and nothing applied.
   */
  appliedCount: z.number().nullable().default(null),
});

/**
 * `**`, not `*`: a key carries the run id and then a whole file path, so it has
 * many segments. `prefetchMode: "lazy"` is the other half of that — rows are
 * namespaced per run and a child session is reused across runs, so an
 * eager collection would bulk-load every historical row of every previous run
 * before the current one touched a single key. The recorder only ever upserts
 * by exact key, which the lazy accessor serves with a single-key read;
 * `list()`/`count()` are what would trigger a full-prefix load, so the recorder
 * must never call them.
 */
export const claudeCodeFileOpsCollection = defineResourceCollection({
  pattern: `${CLAUDE_CODE_FILE_OPS}/**`,
  scope: "session",
  prefetchMode: "lazy",
  stateSchema: claudeCodeFileOpStateSchema,
  // Without `state.read` the list-collection-state route answers 403, so the
  // record would exist and be unreadable. `expose` names the client contract
  // explicitly: adding a field to the schema does not silently publish it.
  client: {
    state: { read: true },
    expose: ["lastKind", "outcome", "lastTouchedAt", "appliedCount"],
  },
});

/** Runtime validator for {@link ObservedGapKind}. */
const observedGapKindSchema = z.enum(["file", "plan", "run"]);

/**
 * One row per mutation the recorder RECOGNISED and then could not record
 * faithfully — whether it recorded nothing, or recorded it under a key the
 * harness disagrees with.
 *
 * Without this a skip is indistinguishable from a mutation that never happened,
 * which is the exact blindness the rest of this feature exists to remove: a
 * reader comparing the run's tool activity against the file record could see a
 * `Write` with no matching row and have no way to tell "we lost it" from "we
 * saw it and could not key it".
 *
 * **Keyed by run id and an ordinal, deliberately never by the failing value.**
 * The commonest skip is a path that cannot be normalized into a key — so keying
 * this record by the path would fail in exactly the case it exists to cover.
 * The path goes in the STATE instead, where a control character is just a
 * character. The ordinal is zero-padded so the route's lexicographic key order
 * is also chronological order.
 *
 * One row per gap rather than a count plus a capped reason list: a row per
 * event needs no cap policy, no truncation flag, and no array that grows inside
 * a single state blob — and the count is `rows.length`.
 *
 * A status note is emitted too, but it cannot be the record. `ctx.emit.status`
 * dedupes on the message string and renders into a single latest-wins slot, so
 * two identical skips collapse to one, and reading a gap back out of prose is
 * the substring-grading mistake this codebase keeps paying for.
 */
export const claudeCodeGapsCollection = defineResourceCollection({
  pattern: `${CLAUDE_CODE_GAPS}/**`,
  scope: "session",
  prefetchMode: "lazy",
  stateSchema: z.object({
    /**
     * WHICH record this gap stands in for — a closed set, deliberately.
     *
     * A reader correlating a run's tool activity against these records has to
     * know whether a gap accounts for a missing file row or a missing plan row,
     * and the pathless cases (a mutation with nothing to key on) carry no
     * `rawPath` to infer it from. Recovering that by matching words in `reason`
     * would be grading by substring — the exact failure this record exists to
     * make unnecessary — so it is a field with three values rather than prose.
     *
     * `run` covers a gap that belongs to neither record specifically, such as
     * confirmation arriving for a batch of calls with no way to attribute it.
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
 * `recordWork` is on. One object so the two declaration sites cannot drift.
 *
 * Typed as the widened entry map rather than left to `const` inference on
 * purpose: a literal type here would narrow the agent block's `ctx.resources`
 * to these two accessors, and every helper that takes a plain `BlockContext`
 * would stop accepting that context. The recorder reads the two refs by name at
 * run time anyway, so the narrower type buys nothing.
 */
export const claudeCodeWorkRecorderResources: Record<string, DeclaredResourceEntry> = {
  [CLAUDE_CODE_FILE_OPS]: claudeCodeFileOpsCollection,
  [OBSERVED_PLAN]: observedPlanCollection,
  [OBSERVED_PLAN_LIST]: observedPlanListCollection,
  [CLAUDE_CODE_GAPS]: claudeCodeGapsCollection,
};
