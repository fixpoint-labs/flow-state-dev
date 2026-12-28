/**
 * Anthropic thinking-block binding for the AI SDK request layer.
 *
 * Anthropic models with preserved thinking bind each thinking block to the
 * request content before it: the system prompt, the tools and the earlier
 * messages. A generator with a function-form prompt, context or tools
 * rebuilds its system prefix and active tools before every step of its tool
 * loop, so a change between steps (a skill loaded mid-turn, state a tool
 * wrote) leaves the earlier steps' signed thinking blocks bound to a prefix
 * that no longer exists, and the API rejects the next step with a 400. The
 * provider's documented answer for an app that changes that content is
 * `thinking.blockBinding.prefixMismatchBehavior: "drop_block"`: the API drops
 * the stale blocks and the model thinks again.
 */

import { asRecord } from "./as-record";
import { detectProviderFamily } from "./caching";

/**
 * The model families that use preserved thinking and accept block binding,
 * per the `@ai-sdk/anthropic` docs ("Thinking Binding Controls"). Matched on
 * a dash-normalised id so a gateway's dotted id (`claude-opus-5.5`) and a
 * dated id (`claude-opus-5-5-20261101`) both match.
 */
const PRESERVED_THINKING_MODEL = /claude-(?:fable-5-[12]|opus-5-5|sonnet-5-5)(?![0-9])/;

/**
 * Sets `providerOptions.anthropic.thinking.blockBinding` to `drop_block` on a
 * request to an Anthropic preserved-thinking model, direct or through the
 * Vercel AI Gateway. An unset thinking mode is sent as `adaptive`, which is
 * these models' default: the API refuses a binding with no `type` on Sonnet
 * 5.5. Normalizes enabled and disabled modes as the SDK would, so its
 * normalization does not discard the binding. Explicit bindings and modes
 * that resolve to `between_tools` are left alone.
 * Never mutates the caller's provider options.
 */
export function applyThinkingBlockBinding(request: Record<string, unknown>, languageModel: unknown): void {
  if (!usesPreservedThinking(languageModel)) return;

  const providerOptions = asRecord(request.providerOptions) ?? {};
  const anthropic = asRecord(providerOptions.anthropic) ?? {};
  const thinking = asRecord(anthropic.thinking) ?? {};
  if (thinking.blockBinding !== undefined) return;
  const modelId = (languageModel as { modelId: string }).modelId.replaceAll(".", "-");
  if (thinking.type === "between_tools" || (thinking.type === "disabled" && modelId.includes("claude-sonnet-5-5"))) return;
  if (thinking.type !== undefined && !["adaptive", "enabled", "disabled"].includes(String(thinking.type))) return;
  const { budgetTokens: _budgetTokens, ...adaptiveThinking } = thinking;

  request.providerOptions = {
    ...providerOptions,
    anthropic: {
      ...anthropic,
      thinking: { ...adaptiveThinking, type: "adaptive", blockBinding: { prefixMismatchBehavior: "drop_block" } },
    },
  };
}

function usesPreservedThinking(languageModel: unknown): boolean {
  const modelId = (languageModel as { modelId?: unknown } | undefined)?.modelId;
  if (typeof modelId !== "string") return false;
  const family = detectProviderFamily(languageModel);
  const anthropicModel = family === "anthropic" || (family === "gateway" && modelId.startsWith("anthropic/"));
  return anthropicModel && PRESERVED_THINKING_MODEL.test(modelId.replaceAll(".", "-"));
}
