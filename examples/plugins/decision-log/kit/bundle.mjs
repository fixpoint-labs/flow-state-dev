// ../../examples/plugins/decision-log/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../examples/plugins/decision-log/kit/capability.ts
import { defineCapability, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../examples/plugins/decision-log/kit/schema.ts
import { z } from "zod";
var decisionStatusSchema = z.enum(["proposed", "accepted", "superseded", "rejected"]);
var decisionEntrySchema = z.object({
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
  updatedAt: z.string()
});
var decisionLogStateSchema = z.object({
  nextNumber: z.number().int().min(1),
  decisions: z.array(decisionEntrySchema)
});
var EMPTY_DECISION_LOG = {
  nextNumber: 1,
  decisions: []
};
var decisionLogConfigSchema = z.object({
  idPrefix: z.string().regex(/^[A-Z][A-Z0-9]{1,7}$/, "Use 2\u20138 uppercase letters/digits, such as DEC or ADR.").optional().describe("Prefix for generated decision IDs (default: DEC)."),
  defaultAuthor: z.string().min(1).max(64).optional().describe("Default author name used when a decision does not name decidedBy.")
}).strict();
var decisionCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  proposed: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  superseded: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative()
});
function normalizeTags(tags) {
  if (tags === void 0) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const raw of tags) {
    const clean = raw.trim().toLowerCase().replace(/\s+/g, "-");
    if (clean === "" || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}
function formatDecisionId(prefix, number) {
  return `${prefix}-${String(number).padStart(3, "0")}`;
}
function countDecisions(decisions) {
  const counts = { total: decisions.length, proposed: 0, accepted: 0, superseded: 0, rejected: 0 };
  for (const item of decisions) counts[item.status] += 1;
  return counts;
}
function filterDecisions(decisions, filter) {
  const tag = filter.tag?.trim().toLowerCase();
  const query = filter.query?.trim().toLowerCase();
  return decisions.filter((item) => {
    if (filter.status !== void 0 && item.status !== filter.status) return false;
    if (tag !== void 0 && tag !== "" && !item.tags.includes(tag)) return false;
    if (query !== void 0 && query !== "") {
      const haystack = [item.id, item.title, item.context, item.decision, item.consequences, item.decidedBy, ...item.tags, ...item.alternatives].join("\n").toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}
function renderDecisionBrief(state) {
  if (state.decisions.length === 0) {
    return "Decision Log: empty (no decisions recorded yet).";
  }
  const counts = countDecisions(state.decisions);
  const proposed = state.decisions.filter((d) => d.status === "proposed");
  const accepted = state.decisions.filter((d) => d.status === "accepted").slice(0, 10);
  const lines = [
    `Decision Log: ${counts.total} total (${counts.proposed} proposed, ${counts.accepted} accepted, ${counts.superseded} superseded, ${counts.rejected} rejected).`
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

// ../../examples/plugins/decision-log/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { updateStateWith } from "@flow-state-dev/core/helpers";
var DECISION_LOG_RESOURCE = "decisionLog";
var decisionLogResource = defineResource({
  scope: "user",
  flowIsolation: false,
  stateSchema: decisionLogStateSchema,
  default: EMPTY_DECISION_LOG
});
var decisionLogResources = {
  [DECISION_LOG_RESOURCE]: decisionLogResource
};
function resourceOf(ctx) {
  const ref = ctx.resources?.[DECISION_LOG_RESOURCE];
  if (ref === void 0) {
    throw new Error(`decision-log: resource "${DECISION_LOG_RESOURCE}" is not declared on this flow.`);
  }
  return ref;
}
function readDecisionLog(ctx) {
  const parsed = decisionLogStateSchema.safeParse(resourceOf(ctx).state);
  return parsed.success ? parsed.data : EMPTY_DECISION_LOG;
}
async function appendDecision(ctx, input, options) {
  const ref = resourceOf(ctx);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const supersedesId = input.supersedesId?.trim() || null;
  return await updateStateWith(ref, (raw) => {
    const parsed = decisionLogStateSchema.safeParse(raw);
    const current = parsed.success ? parsed.data : EMPTY_DECISION_LOG;
    const id = formatDecisionId(options.prefix, current.nextNumber);
    let superseded = null;
    const updatedExisting = current.decisions.map((item) => {
      if (supersedesId !== null && item.id.toUpperCase() === supersedesId.toUpperCase()) {
        superseded = { ...item, status: "superseded", supersededById: id, updatedAt: now };
        return superseded;
      }
      return item;
    });
    const entry = {
      id,
      title: input.title.trim(),
      status: input.status ?? "proposed",
      context: (input.context ?? "").trim(),
      decision: input.decision.trim(),
      alternatives: (input.alternatives ?? []).map((a) => a.trim()).filter(Boolean),
      consequences: (input.consequences ?? "").trim(),
      tags: normalizeTags(input.tags),
      decidedBy: (input.decidedBy ?? options.defaultAuthor).trim() || options.defaultAuthor,
      supersedesId: superseded !== null ? superseded.id : supersedesId,
      supersededById: null,
      createdAt: now,
      updatedAt: now
    };
    return {
      state: {
        nextNumber: current.nextNumber + 1,
        decisions: [entry, ...updatedExisting]
      },
      result: { decision: entry, superseded }
    };
  });
}
async function patchDecision(ctx, input) {
  const ref = resourceOf(ctx);
  const targetId = input.id.trim().toUpperCase();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return await updateStateWith(ref, (raw) => {
    const parsed = decisionLogStateSchema.safeParse(raw);
    const current = parsed.success ? parsed.data : EMPTY_DECISION_LOG;
    let updated = null;
    const decisions = current.decisions.map((item) => {
      if (item.id.toUpperCase() !== targetId) return item;
      updated = {
        ...item,
        ...input.title !== void 0 ? { title: input.title.trim() } : {},
        ...input.status !== void 0 ? { status: input.status } : {},
        ...input.context !== void 0 ? { context: input.context.trim() } : {},
        ...input.decision !== void 0 ? { decision: input.decision.trim() } : {},
        ...input.alternatives !== void 0 ? { alternatives: input.alternatives.map((a) => a.trim()).filter(Boolean) } : {},
        ...input.consequences !== void 0 ? { consequences: input.consequences.trim() } : {},
        ...input.tags !== void 0 ? { tags: normalizeTags(input.tags) } : {},
        ...input.decidedBy !== void 0 ? { decidedBy: input.decidedBy.trim() || item.decidedBy } : {},
        updatedAt: now
      };
      return updated;
    });
    return {
      state: updated === null ? current : { ...current, decisions },
      result: updated
    };
  });
}
async function removeDecision(ctx, id) {
  const ref = resourceOf(ctx);
  const targetId = id.trim().toUpperCase();
  return await updateStateWith(ref, (raw) => {
    const parsed = decisionLogStateSchema.safeParse(raw);
    const current = parsed.success ? parsed.data : EMPTY_DECISION_LOG;
    const next = current.decisions.filter((item) => item.id.toUpperCase() !== targetId);
    const removed = next.length !== current.decisions.length;
    return {
      state: removed ? { ...current, decisions: next } : current,
      result: removed
    };
  });
}

// ../../examples/plugins/decision-log/kit/capability.ts
function createDecisionLogCapability(config) {
  const prefix = config.idPrefix ?? "DEC";
  const defaultAuthor = config.defaultAuthor ?? "Team";
  const recordDecisionTool = handler({
    name: "recordDecision",
    description: "Record a new architectural or product decision in the team's live Decision Log. Returns the assigned ID (e.g. DEC-001) and updates the Decisions sidebar tab immediately.",
    inputSchema: z2.object({
      title: z2.string().min(1).describe("Short, specific title for the decision."),
      status: decisionStatusSchema.optional().describe("Lifecycle status (default: proposed)."),
      context: z2.string().optional().describe("Problem statement or constraints driving the choice."),
      decision: z2.string().min(1).describe("The concrete decision made or proposed."),
      alternatives: z2.array(z2.string()).optional().describe("Alternatives considered and why they were not chosen."),
      consequences: z2.string().optional().describe("Tradeoffs, risks, or follow-up work accepted."),
      tags: z2.array(z2.string()).optional().describe("1\u20134 lowercase topic tags (e.g. architecture, storage, ux)."),
      decidedBy: z2.string().optional().describe("Who made or proposed the decision."),
      supersedesId: z2.string().optional().describe("ID of an earlier decision this one replaces (e.g. DEC-002).")
    }),
    outputSchema: z2.object({
      decision: decisionEntrySchema,
      supersededId: z2.string().nullable()
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const { decision, superseded } = await appendDecision(ctx, input, { prefix, defaultAuthor });
      return { decision, supersededId: superseded?.id ?? null };
    }
  });
  const updateDecisionTool = handler({
    name: "updateDecision",
    description: "Update an existing decision in the Decision Log by ID (e.g. accept a proposal, reject it, refine rationale, or add tags).",
    inputSchema: z2.object({
      id: z2.string().min(1).describe("Decision ID to update, such as DEC-001."),
      title: z2.string().min(1).optional().describe("Updated title."),
      status: decisionStatusSchema.optional().describe("Updated status: proposed, accepted, superseded, or rejected."),
      context: z2.string().optional().describe("Updated context."),
      decision: z2.string().min(1).optional().describe("Updated decision text."),
      alternatives: z2.array(z2.string()).optional().describe("Updated list of alternatives considered."),
      consequences: z2.string().optional().describe("Updated consequences or tradeoffs."),
      tags: z2.array(z2.string()).optional().describe("Replacement tag list."),
      decidedBy: z2.string().optional().describe("Updated author.")
    }),
    outputSchema: z2.object({
      found: z2.boolean(),
      decision: decisionEntrySchema.nullable()
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const updated = await patchDecision(ctx, input);
      return { found: updated !== null, decision: updated };
    }
  });
  const listDecisionsTool = handler({
    name: "listDecisions",
    description: "List or search recorded decisions in the team's Decision Log, optionally filtered by status, tag, or free-text query.",
    inputSchema: z2.object({
      status: decisionStatusSchema.optional().describe("Filter by lifecycle status."),
      tag: z2.string().optional().describe("Filter by a single topic tag."),
      query: z2.string().optional().describe("Substring search across ID, title, context, decision, and tags.")
    }),
    outputSchema: z2.object({
      total: z2.number().int().nonnegative(),
      decisions: z2.array(decisionEntrySchema)
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const state = readDecisionLog(ctx);
      const filtered = filterDecisions(state.decisions, input);
      return { total: state.decisions.length, decisions: filtered };
    }
  });
  return defineCapability({
    name: "decisionLog",
    resources: decisionLogResources,
    presets: {
      tools: {
        tools: [recordDecisionTool, updateDecisionTool, listDecisionsTool]
      },
      brief: {
        context: (_input, ctx) => renderDecisionBrief(readDecisionLog(ctx))
      },
      default: ["tools"]
    }
  });
}

// ../../examples/plugins/decision-log/kit/flow.ts
import { defineFlow, defineView, handler as handler2 } from "@flow-state-dev/core";
import { z as z3 } from "zod";
var DECISION_LOG_FLOW = "decision-log";
var DECISION_LOG_LIST_VIEW = "list";
var listOutputSchema = z3.object({
  prefix: z3.string(),
  defaultAuthor: z3.string(),
  counts: decisionCountsSchema,
  decisions: z3.array(decisionEntrySchema)
});
function createDecisionLogFlow(config) {
  const prefix = config.idPrefix ?? "DEC";
  const defaultAuthor = config.defaultAuthor ?? "Team";
  const recordAction = handler2({
    name: "record",
    inputSchema: z3.object({
      title: z3.string().min(1),
      status: decisionStatusSchema.optional(),
      context: z3.string().optional(),
      decision: z3.string().min(1),
      alternatives: z3.array(z3.string()).optional(),
      consequences: z3.string().optional(),
      tags: z3.array(z3.string()).optional(),
      decidedBy: z3.string().optional(),
      supersedesId: z3.string().nullable().optional()
    }),
    outputSchema: z3.object({
      decision: decisionEntrySchema,
      supersededId: z3.string().nullable()
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const { decision, superseded } = await appendDecision(ctx, input, { prefix, defaultAuthor });
      return { decision, supersededId: superseded?.id ?? null };
    }
  });
  const updateAction = handler2({
    name: "update",
    inputSchema: z3.object({
      id: z3.string().min(1),
      title: z3.string().min(1).optional(),
      status: decisionStatusSchema.optional(),
      context: z3.string().optional(),
      decision: z3.string().min(1).optional(),
      alternatives: z3.array(z3.string()).optional(),
      consequences: z3.string().optional(),
      tags: z3.array(z3.string()).optional(),
      decidedBy: z3.string().optional()
    }),
    outputSchema: z3.object({
      found: z3.boolean(),
      decision: decisionEntrySchema.nullable()
    }),
    resources: decisionLogResources,
    execute: async (input, ctx) => {
      const updated = await patchDecision(ctx, input);
      return { found: updated !== null, decision: updated };
    }
  });
  const removeAction = handler2({
    name: "remove",
    inputSchema: z3.object({ id: z3.string().min(1) }),
    outputSchema: z3.object({ removed: z3.boolean() }),
    resources: decisionLogResources,
    execute: async (input, ctx) => ({ removed: await removeDecision(ctx, input.id) })
  });
  const listView = defineView({
    scope: "user",
    description: "Every recorded decision and live status counts for the current user.",
    block: handler2({
      name: DECISION_LOG_LIST_VIEW,
      inputSchema: z3.object({}),
      outputSchema: listOutputSchema,
      resources: decisionLogResources,
      execute: (_input, ctx) => {
        const state = readDecisionLog(ctx);
        return {
          prefix,
          defaultAuthor,
          counts: countDecisions(state.decisions),
          decisions: state.decisions
        };
      }
    })
  });
  return defineFlow({
    kind: DECISION_LOG_FLOW,
    description: "Architectural and product decision log shared between Archivist and the Decisions UI slots.",
    actions: {
      record: { inputSchema: recordAction.inputSchema, block: recordAction },
      update: { inputSchema: updateAction.inputSchema, block: updateAction },
      remove: { inputSchema: removeAction.inputSchema, block: removeAction }
    },
    views: {
      [DECISION_LOG_LIST_VIEW]: listView
    }
  })({ id: DECISION_LOG_FLOW });
}

// ../../examples/plugins/decision-log/kit/index.ts
var TEAMMATES_KIT = {
  kitName: "teammates",
  slots: {
    tabs: "teammates.tabs",
    tabItems: "teammates.tabItems",
    sheets: "teammates.sheets"
  }
};
var WORKFORCE_KIT = {
  kitName: "workforce",
  slots: {
    uses: "workforce.uses"
  }
};
function uiEntry(file) {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
}
var index_default = defineKit({
  name: "decision-log",
  config: decisionLogConfigSchema,
  requires: [TEAMMATES_KIT, WORKFORCE_KIT],
  contributes: ({ config }) => ({
    [WORKFORCE_KIT.slots.uses]: [createDecisionLogCapability(config)],
    [TEAMMATES_KIT.slots.tabs]: {
      decisions: {
        title: "Decisions",
        order: 15,
        entry: uiEntry("decisions-tab.tsx")
      }
    },
    [TEAMMATES_KIT.slots.tabItems]: {
      "decisions/ledger": {
        opens: "decision-log/ledger",
        entry: uiEntry("ledger-item.tsx")
      },
      "decisions/proposed": {
        opens: "decision-log/proposed",
        entry: uiEntry("proposed-item.tsx")
      }
    },
    [TEAMMATES_KIT.slots.sheets]: {
      "decision-log/ledger": {
        title: "Decision Log",
        entry: uiEntry("ledger-sheet.tsx")
      },
      "decision-log/proposed": {
        title: "Proposed Decisions",
        entry: uiEntry("proposed-sheet.tsx")
      }
    }
  }),
  install: ({ config }) => ({
    flows: [createDecisionLogFlow(config)]
  })
});
export {
  index_default as default
};
