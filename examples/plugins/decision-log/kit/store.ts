/**
 * Shared user-scoped storage for the Decision Log: declared on both the
 * workforce mixin (so workers can call tools against it) and the
 * `decision-log` flow (so custom UI slots read and mutate the exact same
 * SQLite-backed resource with live view updates).
 */
import { defineResource } from "@flow-state-dev/core";
import { updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import {
  EMPTY_DECISION_LOG,
  decisionLogStateSchema,
  formatDecisionId,
  normalizeTags,
  type DecisionEntry,
  type DecisionLogState,
  type DecisionStatus,
} from "./schema";

/** Resource accessor key shared across the mixin and the plugin flow. */
export const DECISION_LOG_RESOURCE = "decisionLog";

/** User-scoped, cross-flow resource so worker turns and UI sheets share one ledger. */
export const decisionLogResource = defineResource({
  ref: "decision-log/decisions",
  scope: "user",
  flowIsolation: false,
  stateSchema: decisionLogStateSchema,
  default: EMPTY_DECISION_LOG,
});

/** Resource map declared on every block/mixin that touches the ledger. */
export const decisionLogResources = {
  [DECISION_LOG_RESOURCE]: decisionLogResource,
} as const;

type DecisionLogRef = {
  readonly state: DecisionLogState;
  updateState: (updater: (current: DecisionLogState) => DecisionLogState) => Promise<void>;
};

function resourceOf(ctx: BlockContext): DecisionLogRef {
  const ref = (ctx.resources as Record<string, unknown> | undefined)?.[DECISION_LOG_RESOURCE] as DecisionLogRef | undefined;
  if (ref === undefined) {
    throw new Error(`decision-log: resource "${DECISION_LOG_RESOURCE}" is not declared on this flow.`);
  }
  return ref;
}

/** Read the current user's decision log state cleanly. */
export function readDecisionLog(ctx: BlockContext): DecisionLogState {
  const parsed = decisionLogStateSchema.safeParse(resourceOf(ctx).state);
  return parsed.success ? parsed.data : EMPTY_DECISION_LOG;
}

/** Input for recording a new decision. */
export interface RecordDecisionInput {
  readonly title: string;
  readonly status?: DecisionStatus;
  readonly context?: string;
  readonly decision: string;
  readonly alternatives?: readonly string[];
  readonly consequences?: string;
  readonly tags?: readonly string[];
  readonly decidedBy?: string;
  readonly supersedesId?: string | null;
}

/** Input for updating an existing decision by ID. */
export interface UpdateDecisionInput {
  readonly id: string;
  readonly title?: string;
  readonly status?: DecisionStatus;
  readonly context?: string;
  readonly decision?: string;
  readonly alternatives?: readonly string[];
  readonly consequences?: string;
  readonly tags?: readonly string[];
  readonly decidedBy?: string;
}

/** Append a new decision atomically and mark any superseded decision in the same write. */
export async function appendDecision(
  ctx: BlockContext,
  input: RecordDecisionInput,
  options: { prefix: string; defaultAuthor: string },
): Promise<{ decision: DecisionEntry; superseded: DecisionEntry | null }> {
  const ref = resourceOf(ctx);
  const now = new Date().toISOString();
  const supersedesId = input.supersedesId?.trim() || null;

  return (await updateStateWith(ref as never, (raw) => {
    const parsed = decisionLogStateSchema.safeParse(raw);
    const current = parsed.success ? parsed.data : EMPTY_DECISION_LOG;
    const id = formatDecisionId(options.prefix, current.nextNumber);

    let superseded: DecisionEntry | null = null;
    const updatedExisting = current.decisions.map((item) => {
      if (supersedesId !== null && item.id.toUpperCase() === supersedesId.toUpperCase()) {
        superseded = { ...item, status: "superseded", supersededById: id, updatedAt: now };
        return superseded;
      }
      return item;
    });

    const entry: DecisionEntry = {
      id,
      title: input.title.trim(),
      status: input.status ?? "proposed",
      context: (input.context ?? "").trim(),
      decision: input.decision.trim(),
      alternatives: (input.alternatives ?? []).map((a) => a.trim()).filter(Boolean),
      consequences: (input.consequences ?? "").trim(),
      tags: normalizeTags(input.tags),
      decidedBy: (input.decidedBy ?? options.defaultAuthor).trim() || options.defaultAuthor,
      supersedesId: superseded !== null ? (superseded as DecisionEntry).id : supersedesId,
      supersededById: null,
      createdAt: now,
      updatedAt: now,
    };

    return {
      state: {
        nextNumber: current.nextNumber + 1,
        decisions: [entry, ...updatedExisting],
      },
      result: { decision: entry, superseded },
    };
  }))!;
}

/** Update fields on an existing decision atomically; returns `null` if ID is not found. */
export async function patchDecision(
  ctx: BlockContext,
  input: UpdateDecisionInput,
): Promise<DecisionEntry | null> {
  const ref = resourceOf(ctx);
  const targetId = input.id.trim().toUpperCase();
  const now = new Date().toISOString();

  return (await updateStateWith(ref as never, (raw) => {
    const parsed = decisionLogStateSchema.safeParse(raw);
    const current = parsed.success ? parsed.data : EMPTY_DECISION_LOG;
    let updated: DecisionEntry | null = null;

    const decisions = current.decisions.map((item) => {
      if (item.id.toUpperCase() !== targetId) return item;
      updated = {
        ...item,
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.context !== undefined ? { context: input.context.trim() } : {}),
        ...(input.decision !== undefined ? { decision: input.decision.trim() } : {}),
        ...(input.alternatives !== undefined
          ? { alternatives: input.alternatives.map((a) => a.trim()).filter(Boolean) }
          : {}),
        ...(input.consequences !== undefined ? { consequences: input.consequences.trim() } : {}),
        ...(input.tags !== undefined ? { tags: normalizeTags(input.tags) } : {}),
        ...(input.decidedBy !== undefined ? { decidedBy: input.decidedBy.trim() || item.decidedBy } : {}),
        updatedAt: now,
      };
      return updated;
    });

    return {
      state: updated === null ? current : { ...current, decisions },
      result: updated,
    };
  }))!;
}

/** Remove a decision by ID atomically; returns whether one was deleted. */
export async function removeDecision(ctx: BlockContext, id: string): Promise<boolean> {
  const ref = resourceOf(ctx);
  const targetId = id.trim().toUpperCase();

  return (await updateStateWith(ref as never, (raw) => {
    const parsed = decisionLogStateSchema.safeParse(raw);
    const current = parsed.success ? parsed.data : EMPTY_DECISION_LOG;
    const next = current.decisions.filter((item) => item.id.toUpperCase() !== targetId);
    const removed = next.length !== current.decisions.length;
    return {
      state: removed ? { ...current, decisions: next } : current,
      result: removed,
    };
  }))!;
}
