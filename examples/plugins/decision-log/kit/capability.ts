/**
 * Workforce capability (`decisionLog`) contributed into `workforce.slots.uses`:
 * - `tools` preset (default): adds `recordDecision`, `updateDecision`, and
 *   `listDecisions` to the agent tool catalog so any worker naming them in
 *   `tools:` can call them.
 * - `brief` preset (opt-in via `capabilities: { decisionLog: [brief] }`):
 *   injects a live summary of open proposals and recent accepted decisions into
 *   the worker's turn context.
 */
import { defineCapability, handler } from "@flow-state-dev/core";
import { z } from "zod";
import {
  decisionEntrySchema,
  decisionStatusSchema,
  filterDecisions,
  renderDecisionBrief,
  type DecisionLogConfig,
} from "./schema";
import { appendDecision, decisionLogResources, patchDecision, readDecisionLog } from "./store";

/** Build the `decisionLog` workforce capability with the plugin's resolved settings. */
export function createDecisionLogCapability(config: DecisionLogConfig) {
  const prefix = config.idPrefix ?? "DEC";
  const defaultAuthor = config.defaultAuthor ?? "Team";

  const recordDecisionTool = handler({
    name: "recordDecision",
    description:
      "Record a new architectural or product decision in the team's live Decision Log. " +
      "Returns the assigned ID (e.g. DEC-001) and updates the Decisions sidebar tab immediately.",
    inputSchema: z.object({
      title: z.string().min(1).describe("Short, specific title for the decision."),
      status: decisionStatusSchema.optional().describe("Lifecycle status (default: proposed)."),
      context: z.string().optional().describe("Problem statement or constraints driving the choice."),
      decision: z.string().min(1).describe("The concrete decision made or proposed."),
      alternatives: z.array(z.string()).optional().describe("Alternatives considered and why they were not chosen."),
      consequences: z.string().optional().describe("Tradeoffs, risks, or follow-up work accepted."),
      tags: z.array(z.string()).optional().describe("1–4 lowercase topic tags (e.g. architecture, storage, ux)."),
      decidedBy: z.string().optional().describe("Who made or proposed the decision."),
      supersedesId: z.string().optional().describe("ID of an earlier decision this one replaces (e.g. DEC-002)."),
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

  const updateDecisionTool = handler({
    name: "updateDecision",
    description:
      "Update an existing decision in the Decision Log by ID (e.g. accept a proposal, reject it, refine rationale, or add tags).",
    inputSchema: z.object({
      id: z.string().min(1).describe("Decision ID to update, such as DEC-001."),
      title: z.string().min(1).optional().describe("Updated title."),
      status: decisionStatusSchema.optional().describe("Updated status: proposed, accepted, superseded, or rejected."),
      context: z.string().optional().describe("Updated context."),
      decision: z.string().min(1).optional().describe("Updated decision text."),
      alternatives: z.array(z.string()).optional().describe("Updated list of alternatives considered."),
      consequences: z.string().optional().describe("Updated consequences or tradeoffs."),
      tags: z.array(z.string()).optional().describe("Replacement tag list."),
      decidedBy: z.string().optional().describe("Updated author."),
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

  const listDecisionsTool = handler({
    name: "listDecisions",
    description:
      "List or search recorded decisions in the team's Decision Log, optionally filtered by status, tag, or free-text query.",
    inputSchema: z.object({
      status: decisionStatusSchema.optional().describe("Filter by lifecycle status."),
      tag: z.string().optional().describe("Filter by a single topic tag."),
      query: z.string().optional().describe("Substring search across ID, title, context, decision, and tags."),
    }),
    outputSchema: z.object({
      total: z.number().int().nonnegative(),
      decisions: z.array(decisionEntrySchema),
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const state = readDecisionLog(ctx);
      const filtered = filterDecisions(state.decisions, input);
      return { total: state.decisions.length, decisions: filtered };
    },
  });

  return defineCapability({
    name: "decisionLog",
    resources: decisionLogResources,
    presets: {
      tools: {
        tools: [recordDecisionTool, updateDecisionTool, listDecisionsTool],
      },
      brief: {
        context: (_input, ctx) => renderDecisionBrief(readDecisionLog(ctx)),
      },
      default: ["tools"],
    },
  });
}
