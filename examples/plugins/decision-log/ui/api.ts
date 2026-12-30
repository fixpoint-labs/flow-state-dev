/**
 * Browser-side data hooks for the Decision Log UI fills.
 * Imports only host libraries guaranteed on Workstation's page (`react`,
 * `@flow-state-dev/client`, `@flow-state-dev/react`).
 */
import { useCallback } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useAction, useView } from "@flow-state-dev/react";

export type DecisionStatus = "proposed" | "accepted" | "superseded" | "rejected";

export interface DecisionEntry {
  readonly id: string;
  readonly title: string;
  readonly status: DecisionStatus;
  readonly context: string;
  readonly decision: string;
  readonly alternatives: readonly string[];
  readonly consequences: string;
  readonly tags: readonly string[];
  readonly decidedBy: string;
  readonly supersedesId: string | null;
  readonly supersededById: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DecisionCounts {
  readonly total: number;
  readonly proposed: number;
  readonly accepted: number;
  readonly superseded: number;
  readonly rejected: number;
}

export interface DecisionLogViewData {
  readonly prefix: string;
  readonly defaultAuthor: string;
  readonly counts: DecisionCounts;
  readonly decisions: readonly DecisionEntry[];
}

export interface RecordDecisionArgs {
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

export interface UpdateDecisionArgs {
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

const FLOW = "decision-log";
const LIST_VIEW = viewRef(FLOW, "list");

function oneOffSession(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `dl-${crypto.randomUUID()}`;
  }
  return `dl-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Live read of the user's Decision Log (updates automatically when Archivist calls tools). */
export function useDecisionLogView() {
  const result = useView(LIST_VIEW, {} as never, { pollIntervalMs: 2_000 });
  return { ...result, value: result.value as DecisionLogViewData | undefined };
}

/** Action helpers for creating, updating, and removing decisions from custom sheets. */
export function useDecisionLogActions(onMutated?: () => void) {
  const recordAction = useAction({ flowKind: FLOW, action: "record", result: true });
  const updateAction = useAction({ flowKind: FLOW, action: "update", result: true });
  const removeAction = useAction({ flowKind: FLOW, action: "remove", result: true });

  const record = useCallback(
    async (input: RecordDecisionArgs) => {
      const res = await recordAction.execute(input, oneOffSession());
      if (res.status !== "completed") {
        throw new Error(res.error?.message ?? `Could not record decision (${res.status}).`);
      }
      onMutated?.();
      return res.output;
    },
    [recordAction, onMutated],
  );

  const update = useCallback(
    async (input: UpdateDecisionArgs) => {
      const res = await updateAction.execute(input, oneOffSession());
      if (res.status !== "completed") {
        throw new Error(res.error?.message ?? `Could not update decision (${res.status}).`);
      }
      onMutated?.();
      return res.output;
    },
    [updateAction, onMutated],
  );

  const remove = useCallback(
    async (id: string) => {
      const res = await removeAction.execute({ id }, oneOffSession());
      if (res.status !== "completed") {
        throw new Error(res.error?.message ?? `Could not remove decision (${res.status}).`);
      }
      onMutated?.();
      return res.output;
    },
    [removeAction, onMutated],
  );

  return {
    record,
    update,
    remove,
    busy: recordAction.loading || updateAction.loading || removeAction.loading,
  };
}

/** Format a decision entry as clean ADR-style markdown for pasting into PRs or docs. */
export function formatDecisionMarkdown(entry: DecisionEntry): string {
  const lines = [
    `# ${entry.id}: ${entry.title}`,
    "",
    `- **Status:** ${entry.status}`,
    `- **Decided by:** ${entry.decidedBy}`,
    `- **Date:** ${entry.updatedAt.slice(0, 10)}`,
  ];
  if (entry.tags.length > 0) lines.push(`- **Tags:** ${entry.tags.join(", ")}`);
  if (entry.supersedesId !== null) lines.push(`- **Supersedes:** ${entry.supersedesId}`);
  if (entry.supersededById !== null) lines.push(`- **Superseded by:** ${entry.supersededById}`);
  if (entry.context) lines.push("", "## Context", entry.context);
  lines.push("", "## Decision", entry.decision);
  if (entry.alternatives.length > 0) {
    lines.push("", "## Alternatives considered");
    for (const alt of entry.alternatives) lines.push(`- ${alt}`);
  }
  if (entry.consequences) lines.push("", "## Consequences", entry.consequences);
  return `${lines.join("\n")}\n`;
}

/** Format a thrown value for an inline alert without importing `@flow-state-dev/core` in a browser fill. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return String(error);
}

/** Compact relative/short date for decision cards. */
export function shortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
