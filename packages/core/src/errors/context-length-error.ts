// FIX-2174.
/**
 * `ContextLengthError`: a model call whose prompt passed the model's context
 * window, and the one pattern that recognizes a provider's message for it.
 *
 * In core so a flow can rescue it by class at the model call
 * (`.rescue([{ when: [ContextLengthError], ... }])`), which the generator
 * raises; the engine's provider-error classifier reports the same class
 * for a request that failed with one.
 */
import { stripAnsi } from "../helpers/strip-ansi";
import { FlowError, type FlowErrorOptions } from "./flow-error";

/**
 * What providers say when a prompt is past the model's window (OpenAI,
 * Anthropic, Gemini, xAI, Mistral, Groq, Bedrock spellings). A limit on the
 * output tokens a request asks for ("maximum allowed number of output
 * tokens", "the maximum tokens allowed") is a setting error, not an
 * overflow, and "too many tokens" is also how Bedrock words a rate limit, so
 * both are left out: folding history would fix neither.
 */
export const CONTEXT_LENGTH_PATTERN =
  /context length|context_length|context window|maximum context|maximum prompt length|exceeds the maximum number of tokens|(?:prompt|input) is too long|reduce the (?:length|number of|prompt)/i;

/**
 * Error for prompts that exceed the model's context window. Not retryable:
 * resending the same oversized prompt fails identically; the caller must
 * shrink the input.
 */
export class ContextLengthError extends FlowError {
  /**
   * Set by the generator that raised it: `true` when the overflow came on its
   * first model call, so no tool had run and nothing had streamed, and
   * answering again with a shorter history repeats nothing; `false` once a
   * step or a tool had run. One gap: a model that runs its own tool loop
   * without streaming (`generate`, no `generateStep`) reports nothing until it
   * returns, so a provider-executed tool it ran there leaves this `true`;
   * answering again repeats that provider-side call. Absent when nothing knows
   * (the engine's classifier, after the request failed).
   */
  readonly firstModelCall?: boolean;

  constructor(message: string, options?: ContextLengthErrorOptions) {
    const { firstModelCall, ...rest } = options ?? {};
    super(message, { ...rest, code: "context_length_error", retryable: false });
    this.name = "ContextLengthError";
    this.firstModelCall = firstModelCall;
  }
}

/** Options for {@link ContextLengthError}: a FlowError's, its code and retryability fixed. */
export type ContextLengthErrorOptions = Omit<FlowErrorOptions, "code" | "retryable"> & { firstModelCall?: boolean };

/**
 * `error` as a {@link ContextLengthError} when it says the prompt passed the
 * model's window, else `undefined`. One already of the class is returned as
 * is. One that carries an HTTP status is one only on a 400 or a 413, the
 * statuses a provider refuses an oversized request with: a 429 that says
 * "too many tokens" is a rate limit. A fallback list that failed on every
 * model (an `AggregateError` of the per-model errors) is one only when every
 * model's error is: a list where another model failed for another reason is
 * not an overflow.
 */
export function contextLengthErrorFrom(
  error: unknown,
  options?: Omit<ContextLengthErrorOptions, "cause">
): ContextLengthError | undefined {
  if (error instanceof ContextLengthError) return error;
  if (!(error instanceof Error)) return undefined;
  const statusCode = (error as { statusCode?: unknown }).statusCode;
  if (typeof statusCode === "number" && statusCode !== 400 && statusCode !== 413) return undefined;
  const message = stripAnsi(error.message);
  if (error instanceof AggregateError) {
    const causes = error.errors as unknown[];
    return causes.length > 0 && causes.every((cause) => contextLengthErrorFrom(cause) !== undefined)
      ? new ContextLengthError(message, { ...options, cause: error })
      : undefined;
  }
  return CONTEXT_LENGTH_PATTERN.test(message) ? new ContextLengthError(message, { ...options, cause: error }) : undefined;
}
