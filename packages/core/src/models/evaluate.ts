/**
 * The evaluation seam: the one module that calls the AI SDK's
 * `experimental_decide` and imports its experimental evaluation types.
 *
 * The SDK marks its evaluation contract as one that may change in patch
 * releases. Everything downstream (the `evaluator` block, the trace, the
 * consumers of its answers) reads FSD's own types from
 * `types/evaluation.ts`; when the SDK's shape moves, this file absorbs it.
 *
 * Contract:
 * - exactly one provider call: the SDK's transient retry is off
 *   (`maxRetries: 0`) and nothing here retries or falls back;
 * - the request's abort signal reaches the provider call;
 * - with `stepMs`, the call fails after that long with the named stall error
 *   (`timeout.stepMs`), and the provider call is aborted. The SDK's `decide`
 *   takes no `timeout`, so the clock runs here;
 * - an answer carries `confidence` only when the model reported one, read
 *   from Jev's `providerMetadata.typesafe.confidence[questionId]`. No number
 *   is ever defaulted, and a boolean's `probability` is never copied into it;
 * - the state reaches the model as the value it is: the SDK reads an array
 *   state as decision parts, so an array goes over as one json part.
 */
import { experimental_decide, type Experimental_DecisionModel } from "ai";
import type { ModelIdentity } from "@flow-state-dev/contracts";
import type {
  EvaluationInput,
  EvaluationModel,
  EvaluatorAnswer,
  EvaluatorAnswers,
  EvaluatorQuestions,
} from "../types/evaluation";
import type { GeneratorModelUsage } from "../types/model";
import { evaluationModelGateway, reportEvaluationFailure } from "./evaluationModelGateway";
import { modelStallError, modelStallReason } from "../errors/model-stall";

type SdkEvaluationModel = Exclude<Experimental_DecisionModel, string>;

/** Options for {@link runEvaluation}. */
export interface RunEvaluationOptions {
  model: EvaluationModel;
  state: EvaluationInput;
  questions: EvaluatorQuestions;
  signal?: AbortSignal;
  /**
   * The longest the call may take, in milliseconds. Omitted, this call has no
   * limit; the `evaluator()` block passes its 4-minute default unless the
   * block sets `timeout: false`.
   */
  stepMs?: number;
  /**
   * The model the author asked for: the block's model string, or
   * `provider/modelId` for an instance. Recorded as `requested` on the
   * identity when the model reports a different id.
   */
  requested: string;
}

/** What one evaluation call produced, in FSD's shapes. */
export interface EvaluationCallResult {
  answers: EvaluatorAnswers;
  /** Token usage, when the provider reported any. */
  usage?: GeneratorModelUsage;
  /** The model that actually answered. */
  identity: ModelIdentity;
}

/**
 * Read Jev's per-question confidence from provider metadata. Returns the
 * map only when it is a plain object; individual values are checked by the
 * caller.
 */
function reportedConfidence(
  providerMetadata: Record<string, Record<string, unknown>> | undefined
): Record<string, unknown> | undefined {
  const confidence = providerMetadata?.typesafe?.confidence;
  return typeof confidence === "object" && confidence !== null
    ? (confidence as Record<string, unknown>)
    : undefined;
}

/**
 * Copy one SDK answer into FSD's answer type. Only the fields the SDK
 * defines for that answer type are copied; `confidence` is added only when
 * the model reported a finite number for this question.
 */
function toFsdAnswer(raw: Record<string, unknown>, confidence: unknown): EvaluatorAnswer {
  let answer: EvaluatorAnswer;
  switch (raw.type) {
    case "choice":
      answer = { type: "choice", choice: raw.choice as string };
      break;
    case "score":
      answer = { type: "score", score: raw.score as number };
      break;
    default:
      answer = { type: "boolean", probability: raw.probability as number };
  }
  if (answer.type !== "boolean" && raw.probabilities !== undefined) {
    answer.probabilities = raw.probabilities as Record<string, number>;
  }
  if (typeof confidence === "number" && Number.isFinite(confidence)) {
    answer.confidence = confidence;
  }
  return answer;
}

/**
 * Ask an evaluation model the questions about one state. One provider call;
 * the SDK validates the model's result (one answer per question, known
 * options, distributions that sum) and throws rather than returning a
 * partial answer set.
 */
export async function runEvaluation(options: RunEvaluationOptions): Promise<EvaluationCallResult> {
  const result = await withStepLimit(options.stepMs, options.signal, (abortSignal) =>
    experimental_decide({
      model: options.model as unknown as SdkEvaluationModel,
      state: Array.isArray(options.state) ? [{ type: "json", value: options.state }] : options.state,
      questions: options.questions,
      maxRetries: 0,
      abortSignal,
    })
  ).catch((error: unknown) => {
    if (!options.signal?.aborted) reportEvaluationFailure(options.model, error);
    throw error;
  });

  const confidence = reportedConfidence(
    result.providerMetadata as Record<string, Record<string, unknown>> | undefined
  );
  // Built from entries, not by assignment into `{}`: a question id such as
  // `__proto__` must become an own key of the answer map, not a prototype
  // write. Confidence is read only from the metadata's own keys for the same
  // reason.
  const answers: EvaluatorAnswers = Object.fromEntries(
    Object.entries(result.answers).map(([id, raw]) => [
      id,
      toFsdAnswer(
        raw as Record<string, unknown>,
        confidence !== undefined && Object.hasOwn(confidence, id) ? confidence[id] : undefined
      ),
    ])
  );

  const { inputTokens, outputTokens } = result.usage;
  const usage: GeneratorModelUsage | undefined =
    inputTokens === undefined && outputTokens === undefined
      ? undefined
      : {
          promptTokens: inputTokens ?? 0,
          completionTokens: outputTokens ?? 0,
          totalTokens: (inputTokens ?? 0) + (outputTokens ?? 0),
        };

  // Same identity shape a generator reports: `requested` only when it
  // differs from `actual`, and the gateway whenever one routed the call.
  const actual = result.response.modelId;
  const identity: ModelIdentity = { actual };
  if (actual !== options.requested) identity.requested = options.requested;
  const gateway = evaluationModelGateway(options.model);
  if (gateway !== undefined) identity.gateway = gateway;

  return { answers, usage, identity };
}

/**
 * Runs `call` with the request's signal, or, with `stepMs`, with a signal that
 * also aborts once `stepMs` has passed. The call then fails with the named
 * stall error at that moment, whether or not the provider heeds the abort. A
 * person's stop ends the call at once, with the stop's reason, and is never
 * read as a stall.
 */
async function withStepLimit<T>(
  stepMs: number | undefined,
  signal: AbortSignal | undefined,
  call: (signal: AbortSignal | undefined) => Promise<T>
): Promise<T> {
  if (stepMs === undefined) return call(signal);
  const limit = new AbortController();
  const stall = { limit: "stepMs", ms: stepMs } as const;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const reason = modelStallReason("stepMs", stepMs);
      limit.abort(reason);
      reject(modelStallError(stall, reason, "ModelCallError"));
    }, stepMs);
  });
  // A person's stop ends the wait at once too, so a provider that ignores the
  // abort does not hold the stop until the limit fires and reads as a stall.
  let onStop: (() => void) | undefined;
  const stopped = new Promise<never>((_, reject) => {
    if (signal === undefined) return;
    onStop = () => reject(signal.reason);
    if (signal.aborted) onStop();
    else signal.addEventListener("abort", onStop, { once: true });
  });
  try {
    return await Promise.race([
      call(signal === undefined ? limit.signal : AbortSignal.any([signal, limit.signal])),
      timedOut,
      stopped,
    ]);
  } finally {
    clearTimeout(timer);
    if (onStop) signal?.removeEventListener("abort", onStop);
  }
}
