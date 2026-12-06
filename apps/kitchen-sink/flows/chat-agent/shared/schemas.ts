/**
 * chat-agent flow — the single schema contract.
 *
 * Every input/state/thinking-style schema the flow uses lives here (the
 * feature toggles' schema is in `features-schema.ts`, which the browser reads
 * at runtime) so the dependency direction stays one-way: `run/` and the root actions import
 * from `shared/`, and `shared/` never imports back from them. Centralizing the
 * schemas means a block imports only the slices it needs without reaching into
 * another action's file.
 */
import { z } from "zod";
import { activeSkillsArraySchema } from "@flow-state-dev/orchestration";
import {
  KITCHEN_SINK_MODELS,
  DEFAULT_KITCHEN_SINK_MODEL,
  coalesceKitchenSinkModel,
} from "../../../lib/models";
import { featuresSchema } from "./features-schema";

// ---------------------------------------------------------------------------
// Mode
// ---------------------------------------------------------------------------

/** The four assistant modes. Drives the system-prompt selection. */
export const modeSchema = z
  .enum(["ask", "build", "interview", "debate"])
  .default("ask");

// ---------------------------------------------------------------------------
// Thinking styles
//
// One set: `thinkingStyleSchema` is what a caller may request, what the
// router dispatches on, and what's stored on session state.
// ---------------------------------------------------------------------------

/** The thinking styles the router can dispatch. */
export const RESOLVED_THINKING_STYLES = [
  // Files the turn's message as background work and returns without answering
  // it: the work outlives the reply, and the result arrives on a later turn.
  "background-work",
  "default",
] as const;

export const thinkingStyleSchema = z.enum(RESOLVED_THINKING_STYLES);

export type ThinkingStyle = z.infer<typeof thinkingStyleSchema>;

/** Caller-requested style on action input: the same set, defaulted. */
export const thinkingStyleInputSchema = thinkingStyleSchema.default("default");

// ---------------------------------------------------------------------------
// Flow-level input + state
// ---------------------------------------------------------------------------

/** The `run` action's caller input. */
export const inputSchema = z.object({
  message: z.string().min(1),
  mode: modeSchema,
  thinkingStyle: thinkingStyleInputSchema,
  features: featuresSchema,
});

/** Session state owned by the chat turn. */
export const sessionStateSchema = z.object({
  mode: modeSchema,
  thinkingStyle: thinkingStyleSchema.optional(),
  requestCount: z.number().default(0),
  lastAction: z.string().optional(),
  features: featuresSchema,
  /** The skills the router and the load tool activated (see `capabilities/features.ts`). */
  activeSkills: activeSkillsArraySchema,
});

/**
 * Schema for the kitchen-sink model selector input. Only models that appear
 * in the catalog are accepted by `setSelectedModel`.
 */
export const selectedModelSchema = z
  .enum(KITCHEN_SINK_MODELS)
  .default(DEFAULT_KITCHEN_SINK_MODEL);

/**
 * User-state field for `selectedModel`. Coalesces stale persisted ids before
 * enum validation so explicit parses (and any future load-time validation)
 * match generator read-time behavior. Writes still go through
 * {@link selectedModelSchema} on `setSelectedModel`.
 */
export const persistedSelectedModelSchema = z.preprocess(
  (value) =>
    typeof value === "string" || value == null
      ? coalesceKitchenSinkModel(value)
      : value,
  z.enum(KITCHEN_SINK_MODELS),
);

/** Per-user state: display name, selected model, extended-thinking toggle. */
export const userStateSchema = z.object({
  displayName: z.string().default("Developer"),
  selectedModel: persistedSelectedModelSchema.default(DEFAULT_KITCHEN_SINK_MODEL),
  thinkingEnabled: z.boolean().default(false),
});
