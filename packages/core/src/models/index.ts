// Model resolver (AI SDK adapter)
export { createAiSdkModelResolver, wrapAiSdkModel } from "./createAiSdkModelResolver";
export type { ResolveAiSdkLanguageModel } from "./createAiSdkModelResolver";

// Unified model resolver
export { createModelResolver } from "./createModelResolver";
export type { CreateModelResolverOptions } from "./createModelResolver";
export type { ResolveModelCallOptions } from "../types/model";
export type { IntentDefaults } from "./types";

export { createFallbackModel } from "./fallbackModel";
export { isRetryableError } from "./retry-rules";
export type { FallbackModelEntry } from "./fallbackModel";

// The models an app offers by default
export { MODEL_LIST, modelKey } from "./model-list";
export type { ListedModel } from "./model-list";

// Provider detection and model string parsing
export { describeModelRoute, detectAvailableProviders, parseModelString, extractProviderName, PROVIDER_ENV_VARS, GATEWAY_ENV_VARS } from "./providerDetection";
export type { ModelRouteOptions, ProviderAvailability, ParsedModelString } from "./providerDetection";

// Types
export type {
  ModelGroupDefaults,
  GatewayConfig,
  GatewayEntry,
  ModelRetryPolicy,
  GatewayType,
  ProviderName,
  ProviderPreference
} from "./types";

// Reorder-by-preference (FIX-425)
export {
  reorderByPreference,
  normalizePreference,
  hasPreferredProvider
} from "./reorderByPreference";

// Model selection utility
export { selectModel, isModelSelection } from "./selectModel";
export type {
  ModelRule,
  PreferProviderRule,
  WhenRule,
  ModelSelection,
} from "./selectModel";

// Prompt caching (provider-specific cacheControl translation)
export { applyCaching, DEFAULT_CACHING_CONFIG } from "./caching";

// Strict-mode schema helpers. Re-exported from the package root so authors can
// validate generator outputSchemas at test time; `assertStrictCompatible` also
// runs eagerly at `generator()` definition. See BP-016.
export { makeSchemaStrict, assertStrictCompatible } from "./makeSchemaStrict";
export type { MakeSchemaStrictOptions, StrictViolation } from "./makeSchemaStrict";

// Visibility-agnostic LLM message builders for tool-loop conversations —
// shared by the framework-owned generator step loop and the engine's
// history replay (which wraps them with its visibility gate).
export {
  buildAssistantToolCallMessage,
  buildToolResultMessage,
  failedToolResultText,
  toolResultOutputForModel,
} from "./llm-messages";
export type { LLMToolCallPart, LLMToolResultOutput } from "./llm-messages";
