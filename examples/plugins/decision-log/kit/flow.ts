/**
 * The `decision-log` flow served alongside Teammates' own flows:
 * - `list` view (user-scoped): live read for the Decisions sidebar tab, tab
 *   items, and sheets. Automatically pushes updates when Archivist calls a tool.
 * - `record`, `update`, and `remove` actions: mutations called from the custom
 *   Decision Log and Proposed Decisions sheets.
 */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import {
  countDecisions,
  decisionCountsSchema,
  decisionEntrySchema,
  decisionStatusSchema,
  type DecisionLogConfig,
} from "./schema";
import {
  appendDecision,
  decisionLogResources,
  patchDecision,
  readDecisionLog,
  removeDecision,
} from "./store";

/** Flow kind name shared between the server flow and the browser UI fills. */
export const DECISION_LOG_FLOW = "decision-log";

/** View name that returns the full ledger and live status counts. */
export const DECISION_LOG_LIST_VIEW = "list";

const listOutputSchema = z.object({
  prefix: z.string(),
  defaultAuthor: z.string(),
  counts: decisionCountsSchema,
  decisions: z.array(decisionEntrySchema),
});

/** Build the `decision-log` flow instance with the plugin's resolved settings. */
export function createDecisionLogFlow(config: DecisionLogConfig) {
  const prefix = config.idPrefix ?? "DEC";
  const defaultAuthor = config.defaultAuthor ?? "Team";

  const recordAction = handler({
    name: "record",
    inputSchema: z.object({
      title: z.string().min(1),
      status: decisionStatusSchema.optional(),
      context: z.string().optional(),
      decision: z.string().min(1),
      alternatives: z.array(z.string()).optional(),
      consequences: z.string().optional(),
      tags: z.array(z.string()).optional(),
      decidedBy: z.string().optional(),
      supersedesId: z.string().nullable().optional(),
    }),
    outputSchema: z.object({
      decision: decisionEntrySchema,
      supersededId: z.string().nullable(),
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const { decision, superseded } = await appendDecision(ctx, input, { prefix, defaultAuthor });
      return { decision, supersededId: superseded?.id ?? null };
    },
  });

  const updateAction = handler({
    name: "update",
    inputSchema: z.object({
      id: z.string().min(1),
      title: z.string().min(1).optional(),
      status: decisionStatusSchema.optional(),
      context: z.string().optional(),
      decision: z.string().min(1).optional(),
      alternatives: z.array(z.string()).optional(),
      consequences: z.string().optional(),
      tags: z.array(z.string()).optional(),
      decidedBy: z.string().optional(),
    }),
    outputSchema: z.object({
      found: z.boolean(),
      decision: decisionEntrySchema.nullable(),
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const updated = await patchDecision(ctx, input);
      return { found: updated !== null, decision: updated };
    },
  });

  const removeAction = handler({
    name: "remove",
    inputSchema: z.object({ id: z.string().min(1) }),
    outputSchema: z.object({ removed: z.boolean() }),
    resources: decisionLogResources,
    execute: async (input, ctx) => ({ removed: await removeDecision(ctx, input.id) }),
  });

  const listView = defineView({
    scope: "user",
    description: "Every recorded decision and live status counts for the current user.",
    block: handler({
      name: DECISION_LOG_LIST_VIEW,
      inputSchema: z.object({}),
      outputSchema: listOutputSchema,
      resources: decisionLogResources,
      execute: (_input, ctx) => {
        const state = readDecisionLog(ctx);
        return {
          prefix,
          defaultAuthor,
          counts: countDecisions(state.decisions),
          decisions: state.decisions,
        };
      },
    }),
  });

  return defineFlow({
    kind: DECISION_LOG_FLOW,
    description: "Architectural and product decision log shared between Archivist and the Decisions UI slots.",
    actions: {
      record: { inputSchema: recordAction.inputSchema, block: recordAction },
      update: { inputSchema: updateAction.inputSchema, block: updateAction },
      remove: { inputSchema: removeAction.inputSchema, block: removeAction },
    },
    views: {
      [DECISION_LOG_LIST_VIEW]: listView,
    },
  })({ id: DECISION_LOG_FLOW });
}
