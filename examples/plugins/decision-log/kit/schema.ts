/**
 * Schemas and pure helpers for the Decision Log plugin: one shared decision
 * shape read by the capability tools, the plugin's flow views/actions, and the
 * browser UI fills.
 */
import { z } from "zod";

/** The lifecycle states of a recorded decision. */
export const decisionStatusSchema = z.enum(["proposed", "accepted", "superseded", "rejected"]);
export type DecisionStatus = z.infer<typeof decisionStatusSchema>;

/** One architectural or product decision stored in the user's shared ledger. */
export const decisionEntrySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: decisionStatusSchema,
  context: z.string(),
  decision: z.string(),
  alternatives: z.array(z.string()),
  consequences: z.string(),
  tags: z.array(z.string()),
  decidedBy: z.string(),
  supersedesId: z.string().nullable(),
  supersededById: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DecisionEntry = z.infer<typeof decisionEntrySchema>;

/** The stored state of the user-scoped `decisionLog` resource. */
export const decisionLogStateSchema = z.object({
  nextNumber: z.number().int().min(1),
  decisions: z.array(decisionEntrySchema),
});
export type DecisionLogState = z.infer<typeof decisionLogStateSchema>;

/** Initial empty state for a user with no recorded decisions yet. */
export const EMPTY_DECISION_LOG: DecisionLogState = {
  nextNumber: 1,
  decisions: [],
};

/** Plugin settings schema (`settings.json` → `plugins.decision-log`). */
export const decisionLogConfigSchema = z
  .object({
    idPrefix: z
      .string()
      .regex(/^[A-Z][A-Z0-9]{1,7}$/, "Use 2–8 uppercase letters/digits, such as DEC or ADR.")
      .optional()
      .describe("Prefix for generated decision IDs (default: DEC)."),
    defaultAuthor: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe("Default author name used when a decision does not name decidedBy."),
  })
  .strict();
export type DecisionLogConfig = z.infer<typeof decisionLogConfigSchema>;

/** Counts of decisions by status, returned by the live `list` view. */
export const decisionCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  proposed: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  superseded: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
});
export type DecisionCounts = z.infer<typeof decisionCountsSchema>;

/** Normalize tags: trim, lowercase, deduplicate, cap at 8. */
export function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (tags === undefined) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim().toLowerCase().replace(/\s+/g, "-");
    if (clean === "" || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

/** Format a sequential decision ID such as `DEC-001`. */
export function formatDecisionId(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(3, "0")}`;
}

/** Tally decisions by status for sidebar and sheet summaries. */
export function countDecisions(decisions: readonly DecisionEntry[]): DecisionCounts {
  const counts = { total: decisions.length, proposed: 0, accepted: 0, superseded: 0, rejected: 0 };
  for (const item of decisions) counts[item.status] += 1;
  return counts;
}

/** Filter decisions by status, tag, and case-insensitive substring query. */
export function filterDecisions(
  decisions: readonly DecisionEntry[],
  filter: { status?: DecisionStatus; tag?: string; query?: string },
): DecisionEntry[] {
  const tag = filter.tag?.trim().toLowerCase();
  const query = filter.query?.trim().toLowerCase();
  return decisions.filter((item) => {
    if (filter.status !== undefined && item.status !== filter.status) return false;
    if (tag !== undefined && tag !== "" && !item.tags.includes(tag)) return false;
    if (query !== undefined && query !== "") {
      const haystack = [item.id, item.title, item.context, item.decision, item.consequences, item.decidedBy, ...item.tags, ...item.alternatives]
        .join("\n")
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

/** Compact markdown brief injected into Archivist's system context each turn. */
export function renderDecisionBrief(state: DecisionLogState): string {
  if (state.decisions.length === 0) {
    return "Decision Log: empty (no decisions recorded yet).";
  }
  const counts = countDecisions(state.decisions);
  const proposed = state.decisions.filter((d) => d.status === "proposed");
  const accepted = state.decisions.filter((d) => d.status === "accepted").slice(0, 10);
  const lines = [
    `Decision Log: ${counts.total} total (${counts.proposed} proposed, ${counts.accepted} accepted, ${counts.superseded} superseded, ${counts.rejected} rejected).`,
  ];
  if (proposed.length > 0) {
    lines.push("Open proposals awaiting sign-off:");
    for (const d of proposed) {
      lines.push(`- ${d.id}: ${d.title}${d.tags.length > 0 ? ` [${d.tags.join(", ")}]` : ""}`);
    }
  }
  if (accepted.length > 0) {
    lines.push("Recent accepted decisions:");
    for (const d of accepted) {
      lines.push(`- ${d.id}: ${d.title}${d.tags.length > 0 ? ` [${d.tags.join(", ")}]` : ""}`);
    }
  }
  return lines.join("\n");
}
