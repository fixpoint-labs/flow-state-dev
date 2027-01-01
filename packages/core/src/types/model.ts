import { z, type ZodTypeAny } from "zod";
import type { ModelIdentity } from "@flow-state-dev/contracts";
import type { AttachmentAccepts } from "../attachments";
import type { EvaluationModel } from "./evaluation";

// `ModelIdentity` is a pure shape consumed by the item taxonomy, so its
// declaration lives in the zero-dependency `@flow-state-dev/contracts` layer.
// Re-exported here to preserve the `@flow-state-dev/core/types` surface.
export type { ModelIdentity };

// ---------------------------------------------------------------------------
// Provider-native search config (normalized across providers)
// ---------------------------------------------------------------------------

export type GeneratorSearchConfig = {
  /** Max number of search invocations per generation. Maps to Anthropic `maxUses`. */
  maxUses?: number;
  /** Only search these domains. Maps to Anthropic/OpenAI `allowedDomains`. */
  allowedDomains?: string[];
  /** Never search these domains. Maps to Anthropic `blockedDomains`. */
  blockedDomains?: string[];
  /** Approximate user location for geo-relevant results. */
  userLocation?: {
    type: "approximate";
    city?: string;
    region?: string;
    country?: string;
    timezone?: string;
  };
  /** Search depth / context size. Maps to OpenAI `searchContextSize`. */
  searchDepth?: "low" | "medium" | "high";
};

// ---------------------------------------------------------------------------
// Provider-defined tools (passthrough to AI SDK without block compilation)
// ---------------------------------------------------------------------------

/**
 * Opaque wrapper for a Vercel AI SDK provider-defined tool. Passed through
 * to the AI SDK without compilation — the provider executes it server-side.
 *
 * Use the `providerTool()` factory to create instances.
 */
export type ProviderTool = {
  readonly __providerTool: true;
  /** The raw AI SDK tool object to pass through. */
  readonly tool: unknown;
  /** Display name for observability (item stream, devtool). */
  readonly name: string;
};

// ---------------------------------------------------------------------------
// Source references (returned by provider-native tools like web search)
// ---------------------------------------------------------------------------

export type GeneratorModelSource = {
  type: "source";
  sourceType: "url";
  id: string;
  url: string;
  title?: string;
  providerMetadata?: Record<string, Record<string, unknown>>;
};

// ---------------------------------------------------------------------------

export type GeneratorModelToolCall = {
  toolCallId: string;
  toolName: string;
  args: unknown;
  /**
   * True when the provider executed this tool call server-side (e.g. a
   * provider-native web search / other `providerTools`), rather than the
   * model requesting a framework tool for the caller to run. The
   * framework-owned step loop uses this to skip provider-executed calls
   * (their results are already in the raw response) instead of mistaking
   * them for hallucinated unknown tools. Absent/false for ordinary
   * model-requested framework tool calls.
   */
  providerExecuted?: boolean;
};

export type GeneratorModelUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /**
   * Tokens billed at the cache write rate (~1.25x input). Populated when
   * a prompt-cache-enabled request creates a new cache entry.
   */
  cacheCreationInputTokens?: number;
  /**
   * Tokens billed at the cache read rate (~0.1x input). Populated when
   * a prompt-cache-enabled request hits an existing cache entry.
   */
  cacheReadInputTokens?: number;
};

// ---------------------------------------------------------------------------
// Prompt caching
// ---------------------------------------------------------------------------

/** Cache tier. Anthropic currently exposes `5m` and `1h` ephemeral tiers. */
export type CachingTtl = z.infer<typeof cachingTtlSchema>;
/** Runtime validator for {@link CachingTtl}. */
export const cachingTtlSchema = z.enum(["5m", "1h"]);

/** Where the adapter places cache breakpoints on Anthropic-flavored calls. */
export type CachingBreakpointMode = z.infer<typeof cachingBreakpointModeSchema>;
/** Runtime validator for {@link CachingBreakpointMode}. */
export const cachingBreakpointModeSchema = z.enum(["auto", "manual"]);

/**
 * Normalized caching config carried on a generator block and passed through
 * the `ModelCallOptions` to the AI SDK adapter. Every field is optional so
 * users can override just the axis they care about; defaults are documented
 * in `@flow-state-dev/core` `DEFAULT_CACHING_CONFIG`.
 */
export interface CachingConfig {
  /** Emit cache markers at all. Default `true`. */
  enabled?: boolean;
  /**
   * `auto` — adapter decides breakpoint placement.
   * `manual` — adapter passes user-supplied `cacheControl` through untouched.
   * Default `auto`.
   */
  breakpoints?: CachingBreakpointMode;
  /** Ephemeral tier for Anthropic markers. Default `5m`. */
  ttl?: CachingTtl;
}

export type GeneratorStepResult = {
  text?: string;
  toolCalls?: GeneratorModelToolCall[];
  toolResults?: Array<{ toolCallId: string; toolName: string; result: unknown }>;
  finishReason?: string;
  usage?: GeneratorModelUsage;
};

// FIX-3430.
/**
 * The account a model call was paid from: who was asked, and which of their
 * keys. A key is named by its last four characters, so a replaced key is an
 * account of its own; no more of it is ever carried.
 */
export interface ModelAccount {
  /** The maker for a call on its own key (`anthropic`), or the gateway (`vercel`, `openrouter`). */
  provider: string;
  /** The key's last four characters, or `null` when the resolver was not told the key. */
  key: string | null;
}

export type GeneratorModelResult = {
  text?: string;
  structuredOutput?: unknown;
  toolCalls?: GeneratorModelToolCall[];
  finishReason?: string;
  usage?: GeneratorModelUsage;
  providerMetadata?: Record<string, Record<string, unknown>>;
  steps?: GeneratorStepResult[];
  /** Sources from provider-native tools (e.g., web search results). */
  sources?: GeneratorModelSource[];
  /**
   * The final step's RAW provider/SDK response messages (AI SDK v7
   * `response.messages`): the assistant turn exactly as the provider
   * produced it, including reasoning/thinking parts and their
   * provider-specific payloads (e.g. Anthropic thinking signatures) that
   * the normalized fields above cannot carry. In-memory live-fidelity
   * carrier for the framework-owned step loop: when a `generateStep` /
   * `streamStep` result carries it, the loop appends the assistant portion
   * of these messages verbatim for the step's turn instead of
   * reconstructing an assistant message, so reasoning-model tool loops
   * round-trip their thinking blocks. Never persisted; adapters may omit
   * it (the loop falls back to constructed messages). Tool names inside
   * these messages are the model-facing aliases, untranslated.
   */
  responseMessages?: unknown[];
  /**
   * Resolved identity of the model that produced this result. Internal carrier
   * threaded from `wrapAiSdkModel` / `createFallbackModel` up to the generator
   * block, which stamps the public `model: ModelIdentity` field on emitted
   * items and on `BlockTraceItem`.
   */
  resolvedIdentity?: ModelIdentity;
  /** The account the call was paid from. Counted, never stamped on an item. */
  account?: ModelAccount;
};

export type GeneratorModelTool = {
  name: string;
  description?: string;
  parameters?: ZodTypeAny;
  execute?: (args: unknown, options?: { toolCallId?: string }) => Promise<unknown>;
  /**
   * Optional mapper from the structured tool output to the string the model
   * sees on its next turn. Forwarded to the AI SDK as `toModelOutput`. When
   * omitted, the AI SDK uses the structured output verbatim. Sourced from a
   * block's `mapModelOutput` declaration.
   */
  toModelOutput?: (output: unknown) => string | Promise<string>;
};

export type GeneratorModelStreamChunk = {
  type:
    | "text_delta"
    | "tool_call_delta"
    | "tool_result"
    | "reasoning_delta"
    | "source_url"
    | "tool_input_start"
    | "finish"
    /**
     * This step is starting again (its model call is retried, or a fallback
     * list moves to its next model): drop the text, open reasoning and
     * citations it streamed so far. `usage`, when present, is what the
     * withdrawn attempt spent.
     */
    | "step_reset";
  textDelta?: string;
  reasoningDelta?: string;
  toolCallDelta?: { toolCallId: string; toolName: string; argsDelta?: string };
  /** Completed tool result from the AI SDK's multi-step loop. */
  toolResult?: { toolCallId: string; toolName: string; result: unknown };
  /** Info about a tool that started executing (including provider-executed tools). */
  toolInput?: { toolName: string; providerExecuted?: boolean };
  /** Source reference from a provider-native tool (e.g., web search). */
  source?: GeneratorModelSource;
  finishReason?: string;
  usage?: GeneratorModelUsage;
  fullResult?: GeneratorModelResult;
  /**
   * Resolved identity of the model producing this chunk. Stamped on every
   * chunk once known (typically from the first AI SDK response or fallback
   * candidate selection).
   */
  resolvedIdentity?: ModelIdentity;
  /** The account the call is paid from. Counted, never stamped on an item. */
  account?: ModelAccount;
};

/**
 * Callback invoked before each step of the AI SDK's multi-step tool loop.
 * Returns updated system/messages/activeTools for the step, or undefined to
 * keep defaults.
 */
export type PrepareStepResult = {
  /**
   * Switch to a different model for this step. The model ID string is
   * re-resolved through the model resolver at the AI SDK adapter layer.
   * Only effective when the GeneratorModel was created via
   * `createAiSdkModelResolver` (not `wrapAiSdkModel`).
   */
  modelId?: string;
  system?: unknown;
  messages?: unknown[];
  /** Tool names to enable for this step (filters the compiled tool set). */
  activeTools?: string[];
};

export type PrepareStepFn = (stepInfo: {
  stepNumber: number;
  messages: unknown[];
  steps: GeneratorStepResult[];
}) => Promise<PrepareStepResult | undefined | void>;

/**
 * Limits on one model call, by the AI SDK's own keys, each in milliseconds:
 * how long the model may send nothing before its first output
 * (`firstChunkMs`), between outputs (`chunkMs`), and before an unstreamed call
 * returns (`stepMs`). A streamed call is bounded by the first two only, so a
 * long answer that keeps streaming never fails; an unstreamed call by
 * `stepMs` only. A key left out keeps its default (4 minutes).
 */
export type GeneratorModelTimeout = {
  firstChunkMs?: number;
  chunkMs?: number;
  stepMs?: number;
};

/**
 * Options common to every `GeneratorModel` call — single-step and
 * multi-step alike. One call's worth of request configuration: the
 * conversation, the tool dictionary, output/token/abort/provider knobs.
 */
export type GeneratorModelCallOptions = {
  messages: unknown[];
  tools?: GeneratorModelTool[];
  providerTools?: ProviderTool[];
  /** @internal Called just before the AI SDK runs a `providerTools` entry's own `execute`. */
  onProviderToolStart?: () => void;
  outputSchema?: ZodTypeAny;
  maxTokens?: number;
  signal?: AbortSignal;
  providerOptions?: Record<string, unknown>;
  /**
   * Prompt-cache config. When set, the AI SDK adapter stamps provider-
   * specific cache markers (e.g. Anthropic `cacheControl`) on the
   * request before dispatch. Omitted or `undefined` uses framework
   * defaults (auto breakpoints, 5m TTL, enabled).
   */
  caching?: CachingConfig;
  /**
   * Limits on the call ({@link GeneratorModelTimeout}); `false` sets none.
   * Omitted, the AI SDK adapter applies its defaults, 4 minutes each.
   */
  timeout?: GeneratorModelTimeout | false;
};

/**
 * Options for the SDK-driven multi-step methods (`generate` / `stream`).
 * Extends the per-call options with the loop policy the model implementation
 * runs internally: `maxSteps` bounds the tool loop and `prepareStep` lets
 * the caller reshape each step's request before dispatch.
 */
export type GeneratorModelLoopOptions = GeneratorModelCallOptions & {
  maxSteps?: number;
  prepareStep?: PrepareStepFn;
};

export interface GeneratorModel {
  modelId: string;
  /**
   * SDK-driven multi-step generation: one call runs the model's internal
   * tool loop to completion (bounded by `maxSteps`), auto-executing any
   * tool that carries an `execute` closure. Used by the generator block
   * for models that do not implement {@link generateStep}.
   */
  generate(options: GeneratorModelLoopOptions): Promise<GeneratorModelResult>;
  /**
   * SDK-driven multi-step streaming counterpart to {@link generate}: the
   * model runs the whole tool loop internally and yields deltas across all
   * steps, terminating with a `finish` chunk carrying the full result.
   */
  stream?(options: GeneratorModelLoopOptions): AsyncIterable<GeneratorModelStreamChunk>;
  /**
   * Single-step generation for the framework-owned tool loop. One call is
   * exactly one provider model call — no internal multi-step iteration, no
   * `maxSteps`, no `prepareStep` (the framework owns loop policy and per-step
   * reshaping). The model never executes framework tools: callers pass tools
   * WITHOUT `execute`, and the step's requested tool calls are returned on
   * the result's `toolCalls` for the caller to run itself. A returned
   * `steps` array, when present, has at most one entry.
   *
   * OPTIONAL: models that omit it (hand-rolled test mocks, the public
   * `mockGenerator`, third-party adapters, and `createFallbackModel` groups)
   * fall back to the SDK-driven multi-step path via {@link generate}. The
   * framework-owned loop — and suspension support built on it in a later
   * change — requires step-capable models; the AI SDK adapter implements it.
   * A fallback model group deliberately does NOT, so one candidate owns the
   * whole loop rather than switching candidates mid-loop (see
   * `createFallbackModel`).
   */
  generateStep?(options: GeneratorModelCallOptions): Promise<GeneratorModelResult>;
  /**
   * Single-step streaming counterpart to {@link generateStep}: one call is
   * one provider model call that keeps yielding deltas *within* the step
   * (text, reasoning, tool-call argument fragments, sources) and terminates
   * with a `finish` chunk whose `fullResult` carries the step's assistant
   * turn. Framework tools are passed without `execute` and are never run by
   * the model — the framework executes them between steps.
   *
   * OPTIONAL, with the same fallback semantics as {@link generateStep}:
   * models without it stream via the SDK-driven multi-step {@link stream}.
   */
  streamStep?(options: GeneratorModelCallOptions): AsyncIterable<GeneratorModelStreamChunk>;
  /**
   * Resolves a provider-native search tool from normalized config.
   * Returns undefined if the provider does not support search tools.
   * Implemented by the AI SDK adapter based on provider detection.
   */
  resolveSearchTool?(config: GeneratorSearchConfig): { name: string; tool: unknown } | undefined;
}

/**
 * Per-call options for the {@link ModelResolver} callable. Currently only
 * carries `preferProvider` — a provider preference that overrides any
 * resolver-level default for this single resolution. Used to plumb a
 * `selectModel`-collected preference through to intent resolution.
 */
export interface ResolveModelCallOptions {
  /** Preferred provider(s). Overrides resolver-level providerPreference. */
  preferProvider?: string | string[];
}

export type ModelResolver = ((
  modelId: string,
  blockName?: string,
  options?: ResolveModelCallOptions
) => GeneratorModel) & {
  /**
   * Returns the primary underlying model string for any model reference.
   * For intents, returns the first available provider/model string (applying
   * the resolver's provider preference and any call-site override).
   * For direct model strings, returns the input as-is. A `name:model` string
   * is returned as-is when its route is registered, and throws the same
   * "Unknown route" error resolving it would when it is not.
   *
   * @example
   * resolver.resolveId("intent/chat")
   *   // → "anthropic/claude-sonnet-5-5"
   * resolver.resolveId("intent/chat", { preferProvider: "openai" })
   *   // → "openai/gpt-6.1-sol" (reorders the intent before walking it)
   * resolver.resolveId("anthropic/claude-sonnet-5-5")
   *   // → "anthropic/claude-sonnet-5-5"
   */
  resolveId(
    modelId: string,
    options?: { preferProvider?: string | string[] }
  ): string;

  /**
   * Resolves a model string to an evaluation model, for `evaluator` blocks.
   * Optional: a resolver without it serves generators unchanged, and an
   * evaluator whose `model` is a string refuses to run on it (before any
   * provider call), naming this hook. An evaluator given an evaluation model
   * instance never consults the resolver.
   *
   * Return the evaluation model, or throw to refuse the string. The
   * framework never substitutes another resolver when this is absent.
   * `createModelResolver` implements it with the same direct-then-gateway
   * precedence as generator strings.
   */
  resolveEvaluationModel?(
    modelId: string,
    blockName?: string
  ): EvaluationModel | Promise<EvaluationModel>;

  /**
   * The provider a model string's call reaches, classified against this
   * resolver's own `providers` and `gateways` maps: `"anthropic"` for
   * `"vercel:anthropic/claude-sonnet-5.5"`, `"triage"` for `"triage:native"`.
   * Returns `"unknown"` when the string names no provider. Optional: a
   * generator's model-array fallback uses it to label each entry, and falls
   * back to `extractProviderName`'s config-free guess when it is absent.
   */
  providerOf?(modelId: string): string;

  /**
   * Resolves a generator's list of models (`model: ["a", "b"]`) to one model
   * that moves along it. Present when the resolver orders routes or has backup
   * models, so every route of each model, then the backups, is one flat list.
   * Without it, a generator builds the list from the models it resolves.
   */
  resolveList?(modelIds: string[], options?: ResolveModelCallOptions): GeneratorModel;

  /**
   * Turns the person's files on a call's user lines, held as references
   * (`FileContent` whose `data` is `fsd-blob:<id>`), into the parts a model
   * takes, with the bytes inline. The engine's run sets it; a generator calls
   * it on the messages of every model call, at the call, so what a run
   * records (a trace, a tool loop's prelude) keeps the references and never
   * the bytes. Optional: without it the messages go as they are.
   *
   * `target.accepts` is what the call's model reads as files, from its
   * provider (`providerAttachmentAccepts`): a PDF goes as a file where it
   * is listed and as its text where it isn't; a text-like file always goes
   * as text. A call that names no target reads images and PDFs.
   */
  prepareMessages?(messages: unknown[], target?: { accepts: AttachmentAccepts }): Promise<unknown[]>;
};
