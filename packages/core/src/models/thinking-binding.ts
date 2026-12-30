/**
 * Anthropic thinking-block binding for the AI SDK request layer: see
 * `applyThinkingBlockBinding`.
 */

import { asRecord } from "./as-record";
import { detectProviderFamily } from "./provider-family";

/**
 * The model families that use preserved thinking and accept block binding,
 * per the `@ai-sdk/anthropic` docs ("Thinking Binding Controls"). Matched on
 * a dash-normalised id so a gateway's dotted id (`claude-opus-5.5`) and a
 * dated id (`claude-opus-5-5-20261101`) both match.
 */
const PRESERVED_THINKING_MODEL = /claude-(?:fable-5-[12]|(?:opus|sonnet)-5-[56])(?![0-9])/;

/**
 * Asks Anthropic to drop a stale thinking block rather than reject the request.
 * Preserved-thinking models bind each thinking block to the system prompt,
 * tools and messages before it, and a generator with a function-form prompt,
 * context or tools rebuilds those between tool-loop steps.
 *
 * Sets `thinking.blockBinding.prefixMismatchBehavior: "drop_block"` for those
 * models, direct or through the Vercel AI Gateway, with `type: "adaptive"`:
 * the API refuses a binding with no `type` on Sonnet 5.5, and the SDK sends
 * `enabled` (and `disabled`, except on Sonnet 5.5) as adaptive on these
 * models anyway, dropping any binding beside it. An explicit binding, and a
 * mode that resolves to `between_tools`, are left alone. Never mutates the
 * caller's provider options.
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
  // Not OpenRouter: its provider reads only `providerOptions.openrouter`, so
  // an Anthropic binding set here would never reach the request.
  const anthropicModel = family === "anthropic" || (family === "gateway" && modelId.startsWith("anthropic/"));
  return anthropicModel && PRESERVED_THINKING_MODEL.test(modelId.replaceAll(".", "-"));
}
