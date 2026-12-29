import type {
  GeneratorModel,
  GeneratorModelResult,
  GeneratorModelStreamChunk,
  GeneratorSearchConfig,
  ModelIdentity,
} from "../types";
import type { ModelGroupDefaults, ModelRetryPolicy } from "./types";
import { deepMerge } from "../helpers/deep-merge";
import { NOT_ALLOWED } from "./providerDetection";
import { providerAttachmentAccepts } from "./attachment-accepts";
import { attemptUsageOf, isNoRestart, setAttemptUsage } from "./step-attempt";
import { attemptAccountOf, setAttemptAccount } from "./model-account";
import { addFallback, moveOnFor, type ModelFallback, type Rests } from "./move-on";
import { CANDIDATE_PREPARE, PREPARE_EACH_CANDIDATE, type PrepareMessages } from "./prepared-model";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FallbackModelEntry {
  model: GeneratorModel;
  modelId: string;
  /** The provider the entry's call reaches (`openai` for `openai/gpt-6.1-sol`, `anthropic` for `vercel:anthropic/…`). Keys per-provider defaults. */
  providerName: string;
  /** The account the call is paid from: `direct:anthropic`, or a gateway's name. Named by an ordered list, whose accounts rest after they fail. */
  account?: string;
  /** Who serves the call, as an answer that moved on from it says: `direct`, or a gateway's name. */
  via?: string;
}

interface FallbackModelConfig {
  groupName: string;
  models: FallbackModelEntry[];
  defaults?: ModelGroupDefaults;
  retryPolicy: Required<ModelRetryPolicy>;
  /**
   * Fires when a candidate succeeds — once per `generate` call, and once
   * per `stream` call (after the candidate's stream yielded a first chunk
   * without throwing). Lets the caller record which concrete model won the
   * fallback race so its identity can be surfaced to consumers.
   */
  onResolved?: (entry: FallbackModelEntry) => void;
  /** The accounts and models to pass over because they failed a short while ago. Absent: every call starts at the first model. */
  rests?: Rests;
  /** What the call was meant for and was never asked (no key reaches it, or the app doesn't allow it): recorded as the first fallbacks. */
  passedOver?: readonly ModelFallback[];
  /** The backup models the app doesn't allow: named when the call fails. */
  refusedBackups?: readonly string[];
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

/**
 * Whether a model call's error is worth another try: the provider's own
 * `isRetryable`, a 429/5xx status, or a network failure. A wrapper is read
 * through to what it wraps: the adapter's `ModelStreamError` to its `cause`,
 * and the AI SDK's `RetryError` (thrown once `maxRetries` is used up) to its
 * `lastError`. One rule for the fallback list and the adapter's mid-answer
 * retry. Whether to try the NEXT model is `moveOnFor`'s question.
 */
export function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  if (error.name === "ModelStreamError" && error.cause !== undefined) {
    return isRetryableError(error.cause);
  }
  if (error.name === "AI_RetryError" && "lastError" in error) {
    return isRetryableError((error as { lastError: unknown }).lastError);
  }

  // AI SDK APICallError.isRetryable
  if (
    "isRetryable" in error &&
    typeof (error as Record<string, unknown>).isRetryable === "boolean"
  ) {
    return (error as Record<string, unknown>).isRetryable as boolean;
  }

  // LoadAPIKeyError — not retryable, should fall back to next model
  if (
    error.constructor?.name === "LoadAPIKeyError" ||
    error.constructor?.name === "AI_LoadAPIKeyError"
  ) {
    return false;
  }

  // HTTP status codes
  if ("statusCode" in error) {
    const status = (error as Record<string, unknown>).statusCode;
    return status === 429 || status === 500 || status === 502 || status === 503;
  }

  // Network errors
  if (
    error.message.includes("fetch failed") ||
    error.message.includes("ECONNREFUSED") ||
    error.message.includes("ETIMEDOUT")
  ) {
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Default merging
// ---------------------------------------------------------------------------

function mergeDefaults<T extends Record<string, unknown>>(
  options: T,
  defaults: ModelGroupDefaults | undefined,
  providerName: string
): T {
  if (!defaults) return options;

  const merged: Record<string, unknown> = { ...options };

  // maxTokens: group default only if caller didn't set it
  if (merged.maxTokens === undefined && defaults.maxTokens !== undefined) {
    merged.maxTokens = defaults.maxTokens;
  }

  // providerOptions: filter to only the resolved provider, then deep-merge
  if (defaults.providerOptions) {
    const providerSpecific = defaults.providerOptions[providerName];
    if (providerSpecific) {
      const filtered: Record<string, Record<string, unknown>> = {
        [providerName]: providerSpecific,
      };
      merged.providerOptions = merged.providerOptions
        ? deepMerge(
            filtered,
            merged.providerOptions as Record<string, unknown>
          )
        : filtered;
    }
  }

  return merged as T;
}

// ---------------------------------------------------------------------------
// Fallback execution
// ---------------------------------------------------------------------------

type CallOptions = Parameters<GeneratorModel["generate"]>[0];

/** A call's options as one candidate gets them: the group's defaults merged, its messages prepared for its provider. */
type OptionsFor = (entry: FallbackModelEntry) => Promise<CallOptions>;

/**
 * Errors a candidate's messages failed to be prepared with (a file its
 * provider can't take). Kept so a group nested as a candidate, which rethrows
 * one when none of its own candidates could take the file, is passed over the
 * same way.
 */
const prepareFailures = new WeakSet<object>();

function isPrepareFailure(error: unknown): boolean {
  return typeof error === "object" && error !== null && prepareFailures.has(error);
}

/**
 * Every candidate failed. When each failed only because its messages couldn't
 * be prepared, the first such error is the answer (it names the file and why);
 * otherwise the group's summary of every failure, as an `AggregateError` that
 * keeps each model's error, so what kind of failure it was can still be read
 * off them (every model's prompt past its window is a `ContextLengthError`).
 */
function exhausted(errors: Array<{ modelId: string; error: Error }>, label: string, refusedBackups: readonly string[]): Error {
  if (errors.length > 0 && errors.every((e) => isPrepareFailure(e.error))) return errors[0]!.error;
  const summary = [...errors.map((e) => `  ${e.modelId}: ${e.error.message}`), ...refusedBackups.map((model) => `  ${model}: ${NOT_ALLOWED}, so it was not asked`)].join("\n");
  return new AggregateError(errors.map((e) => e.error), `${label} failed:\n${summary}`);
}

/**
 * One call's way through a list: which entries to try, and what it moved on
 * from. An entry that failed a short while ago is passed over, unless that
 * leaves none to try: then each gets its turn.
 */
class Attempt {
  readonly errors: Array<{ modelId: string; error: Error }> = [];
  private readonly fellBackFrom: ModelFallback[] = [];

  constructor(
    private readonly config: FallbackModelConfig,
    private readonly signal: AbortSignal | undefined
  ) {
    this.fellBackFrom.push(...(config.passedOver ?? []));
  }

  /** The entries to try, in order. Read as the call goes: an account that fails rests for the entries after it. */
  *entries(models: FallbackModelEntry[]): Generator<FallbackModelEntry> {
    let tried = false;
    for (const entry of models) {
      const reason = this.config.rests?.reasonFor(entry);
      if (reason === undefined) {
        tried = true;
        yield entry;
      } else {
        this.record(entry, reason);
      }
    }
    if (tried) return;
    this.fellBackFrom.length = this.config.passedOver?.length ?? 0;
    for (const entry of models) yield entry;
  }

  private record(entry: FallbackModelEntry, reason: string): void {
    addFallback(this.fellBackFrom, { model: entry.modelId, ...(entry.via === undefined ? {} : { via: entry.via }), reason });
  }

  /** Its messages could not be prepared for `entry`: another model may take them. */
  unprepared(entry: FallbackModelEntry, error: Error): void {
    this.errors.push({ modelId: entry.modelId, error });
    this.record(entry, "cannot read the attached files");
  }

  /** Records a failed call. True when the next entry may answer it instead. */
  failed(entry: FallbackModelEntry, error: Error): boolean {
    this.errors.push({ modelId: entry.modelId, error });
    if (isPrepareFailure(error)) {
      this.record(entry, "cannot read the attached files");
      return true;
    }
    const why = this.signal?.aborted ? undefined : moveOnFor(error);
    if (why === undefined) return false;
    this.config.rests?.rest(entry, why);
    this.record(entry, why.reason);
    return true;
  }

  /** `entry` answered: whatever it failed with before is over. */
  answered(entry: FallbackModelEntry): void {
    this.config.rests?.clear(entry);
    this.config.onResolved?.(entry);
  }

  /** Whether an entry after `entry` is there to try. */
  hasNext(models: FallbackModelEntry[], entry: FallbackModelEntry): boolean {
    return models.slice(models.indexOf(entry) + 1).some((next) => this.config.rests?.reasonFor(next) === undefined);
  }

  /** `answer` with what the call moved on from before `entry` gave it. A list inside this one adds its own after. */
  stamp<T extends { resolvedIdentity?: ModelIdentity }>(entry: FallbackModelEntry, answer: T): T {
    if (this.fellBackFrom.length === 0) return answer;
    const given = answer.resolvedIdentity;
    const resolvedIdentity = { ...(given ?? { actual: entry.modelId }), fellBackFrom: [...this.fellBackFrom, ...(given?.fellBackFrom ?? [])] };
    return { ...answer, resolvedIdentity };
  }

  exhausted(label: string): Error {
    const refused = this.config.refusedBackups ?? [];
    // An ordered list with one failure in it fails as that model would alone.
    if (this.config.rests !== undefined && this.errors.length === 1 && refused.length === 0) return this.errors[0]!.error;
    return exhausted(this.errors, label, refused);
  }
}

async function executeWithFallback(
  models: FallbackModelEntry[],
  config: FallbackModelConfig,
  signal: AbortSignal | undefined,
  optionsFor: OptionsFor,
  fn: (model: GeneratorModel, options: CallOptions) => Promise<GeneratorModelResult>
): Promise<GeneratorModelResult> {
  const { retryPolicy, groupName } = config;
  const call = new Attempt(config, signal);

  for (const entry of call.entries(models)) {
    // Prepared once per candidate: a retry reuses it rather than reading
    // the conversation's files again. A candidate that can't take them is
    // passed over.
    let options: CallOptions;
    try {
      options = await optionsFor(entry);
    } catch (error) {
      call.unprepared(entry, error as Error);
      continue;
    }
    for (let attempt = 1; attempt <= retryPolicy.maxAttemptsPerModel; attempt++) {
      try {
        const result = await fn(entry.model, options);
        call.answered(entry);
        return call.stamp(entry, result);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        // Only a busy model is worth asking again: a spent account, a bad key
        // or a missing model answers the same twice.
        const again =
          attempt < retryPolicy.maxAttemptsPerModel &&
          !signal?.aborted &&
          moveOnFor(err)?.kind === "busy" &&
          isRetryableError(err);
        if (!again) {
          if (!call.failed(entry, err)) throw err;
          break;
        }
        call.errors.push({ modelId: entry.modelId, error: err });
        // Exponential backoff before retry
        const delay = Math.min(
          retryPolicy.baseDelayMs * Math.pow(2, attempt - 1),
          retryPolicy.maxDelayMs
        );
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  throw call.exhausted(`All models in group "${groupName}"`);
}

/**
 * Streaming fallback loop shared by `stream` and `streamStep`: try each
 * candidate once, in order; a candidate that fails BEFORE yielding its first
 * chunk falls through to the next one when `moveOnFor` says so. One that fails
 * after it started its answer moves on only on the step path (`restartable`,
 * one call is one step): it yields `step_reset` first, carrying what the
 * failed call spent, so the half answer is cleared before the next model's
 * answer. Not when something ran inside the failed call (a `tool_result` it
 * streamed, or `isNoRestart`), not when no model is left to try, and
 * never on the multi-step `stream` path, where one call spans steps and tools
 * and a restart could run a tool twice: there the error surfaces.
 * `pickStream` selects which streaming method to run per candidate
 * (`model.stream` or `model.streamStep`); candidates without it are skipped.
 */
async function* executeStreamWithFallback(
  models: FallbackModelEntry[],
  config: FallbackModelConfig,
  signal: AbortSignal | undefined,
  pickStream: (
    model: GeneratorModel
  ) => GeneratorModel["stream"] | GeneratorModel["streamStep"],
  optionsFor: OptionsFor,
  restartable: boolean
): AsyncGenerator<GeneratorModelStreamChunk> {
  const { groupName } = config;
  const call = new Attempt(config, signal);
  const streaming = models.filter((entry) => pickStream(entry.model) !== undefined);
  // The last failure whose attempt reported tokens and showed nothing. Counted
  // as the next model starts, or on the error when none is left.
  let uncounted: Error | undefined;

  for (const entry of call.entries(streaming)) {
    const streamFn = pickStream(entry.model)!;

    let merged: CallOptions;
    try {
      merged = await optionsFor(entry);
    } catch (error) {
      // Its messages can't be prepared for it: the next candidate may take them.
      call.unprepared(entry, error as Error);
      continue;
    }
    if (uncounted !== undefined) {
      yield { type: "step_reset", usage: attemptUsageOf(uncounted), account: attemptAccountOf(uncounted) };
      uncounted = undefined;
    }
    let yieldedFirstChunk = false;
    let ranInside = false;
    try {
      for await (const chunk of streamFn.call(
        entry.model,
        merged as Parameters<NonNullable<GeneratorModel["stream"]>>[0]
      )) {
        if (!yieldedFirstChunk) {
          yieldedFirstChunk = true;
          call.answered(entry);
        }
        if (chunk.type === "tool_result") ranInside = true;
        // A chunk that names no model is passed on as it is.
        if (chunk.resolvedIdentity === undefined && chunk.type !== "finish") yield chunk;
        else if (chunk.fullResult === undefined) yield call.stamp(entry, chunk);
        else yield call.stamp(entry, { ...chunk, fullResult: call.stamp(entry, chunk.fullResult) });
      }
      return;
    } catch (error) {
      const err =
        error instanceof Error ? error : new Error(String(error));
      if (!call.failed(entry, err)) throw err;
      if (yieldedFirstChunk) {
        // Half an answer is out. It is taken back only for an error worth
        // another try, and with no model left to try it stays and the error
        // ends the call.
        if (!isRetryableError(err) || !restartable || ranInside || isNoRestart(err) || !call.hasNext(streaming, entry)) throw err;
        yield { type: "step_reset", usage: attemptUsageOf(err), account: attemptAccountOf(err) };
      } else if (restartable && attemptUsageOf(err) !== undefined) {
        uncounted = err;
      }
      // Fall back to the next model
    }
  }

  // If we get here, every streaming model failed with an error the next one might not have
  const failure = call.exhausted(`All streaming models in group "${groupName}"`);
  if (uncounted !== undefined) {
    setAttemptUsage(failure, attemptUsageOf(uncounted));
    setAttemptAccount(failure, attemptAccountOf(uncounted));
  }
  throw failure;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

// FIX-814.
/**
 * Creates a GeneratorModel that tries models in order with retry-per-model.
 * On retryable errors, retries the current model up to `maxAttemptsPerModel`,
 * then falls back to the next model in the list. An error the next model can't
 * help with (a bad request, a refusal, a cancel) ends the call at once.
 *
 * Exposes the single-step `generateStep`/`streamStep` — but only
 * over the subset of candidates that implement them — so a generator using a
 * fallback model group can drive the framework-owned per-step loop (and the
 * in-loop suspension built on it). Each step call runs the same
 * per-candidate retry / default-merge / `onResolved` fallback wrapping
 * `generate`/`stream` already use. When no candidate implements the step
 * methods, they are absent and the generator falls back to the SDK-owned
 * `generate({ maxSteps })` path (checked via `model.generateStep === undefined`).
 *
 * NOTE (deliberate v1 limitation): this instance is CACHED and shared across
 * concurrent requests (see `createModelResolver`'s `intentCache`), so it holds
 * no cross-call "pinned candidate" state — each step call independently
 * selects a candidate. A candidate that transient-fails mid-loop can therefore
 * hand its successor another provider's accumulated turn history (including
 * provider-specific reasoning-signature blocks). True per-loop candidate
 * pinning needs loop-scoped state that the shared instance cannot safely carry;
 * see the report. In practice a candidate that succeeded on step 0 typically
 * continues to win.
 */
export function createFallbackModel(config: FallbackModelConfig): GeneratorModel {
  const { models, defaults, groupName } = config;

  if (models.length === 0) {
    throw new Error(
      `Model group "${groupName}" has no available models. ` +
        `Configure API keys for at least one provider in the group, ` +
        `or set AI_GATEWAY_API_KEY / OPENROUTER_API_KEY for gateway access.`
    );
  }

  const hasStreamSupport = models.some((m) => m.model.stream !== undefined);
  const stepModels = models.filter((m) => m.model.generateStep !== undefined);
  const streamStepModels = models.filter((m) => m.model.streamStep !== undefined);

  /**
   * A call's options for one candidate: the group's defaults for its
   * provider merged in and, when the run handed a prepare
   * (`withPreparedMessages`), its messages prepared for what that provider
   * reads. A candidate that is itself a group is handed the prepare, to
   * prepare each of its own.
   */
  const optionsFor = (options: CallOptions): OptionsFor => {
    const { [CANDIDATE_PREPARE]: prepare, ...rest } = options as CallOptions & { [CANDIDATE_PREPARE]?: PrepareMessages };
    return async (entry) => {
      const merged = mergeDefaults(rest as CallOptions, defaults, entry.providerName);
      if (prepare === undefined) return merged;
      if ((entry.model as { [PREPARE_EACH_CANDIDATE]?: unknown })[PREPARE_EACH_CANDIDATE] === true) {
        return { ...merged, [CANDIDATE_PREPARE]: prepare } as CallOptions;
      }
      try {
        const messages = await prepare(merged.messages, { accepts: providerAttachmentAccepts(entry.providerName) });
        return { ...merged, messages } as CallOptions;
      } catch (error) {
        if (typeof error === "object" && error !== null) prepareFailures.add(error);
        throw error;
      }
    };
  };

  return {
    modelId: `fsd:${groupName}`,

    // Each candidate's messages are prepared for its own provider: a PDF goes
    // as a file to one that reads PDFs, as its text to one that doesn't.
    [PREPARE_EACH_CANDIDATE]: true,

    async generate(options): Promise<GeneratorModelResult> {
      return executeWithFallback(
        models,
        config,
        options.signal,
        optionsFor(options),
        (model, callOptions) => model.generate(callOptions)
      );
    },

    stream: hasStreamSupport
      ? (options: Parameters<NonNullable<GeneratorModel["stream"]>>[0]) =>
          executeStreamWithFallback(
            models,
            config,
            options.signal,
            (model) => model.stream,
            optionsFor(options),
            false
          )
      : undefined,

    generateStep: stepModels.length > 0
      ? async (options): Promise<GeneratorModelResult> =>
          executeWithFallback(
            stepModels,
            config,
            options.signal,
            optionsFor(options),
            (model, callOptions) => model.generateStep!(callOptions)
          )
      : undefined,

    streamStep: streamStepModels.length > 0
      ? (options: Parameters<NonNullable<GeneratorModel["streamStep"]>>[0]) =>
          executeStreamWithFallback(
            streamStepModels,
            config,
            options.signal,
            (model) => model.streamStep,
            optionsFor(options),
            true
          )
      : undefined,

    resolveSearchTool(config: GeneratorSearchConfig) {
      // Delegate to the first model that supports search tools
      for (const entry of models) {
        if (entry.model.resolveSearchTool) {
          const result = entry.model.resolveSearchTool(config);
          if (result) return result;
        }
      }
      return undefined;
    },
  } as GeneratorModel;
}
