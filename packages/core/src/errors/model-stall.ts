// FIX-861.
/**
 * The one recognizer of a model call that stalled: a limit on the call
 * (`timeout` on a generator or an evaluator) fired because the model sent nothing in
 * time. The AI SDK adapter reads it to name the limit on the call's error, the
 * fallback list reads it to move past a model that sent nothing, and the
 * engine's provider-error classifier reads it to give the turn `timeout_error`.
 */

/** The limits on one model call, by the AI SDK's own keys: the keys a generator's `timeout` takes. */
const MODEL_STALL_LIMITS = ["firstChunkMs", "chunkMs", "stepMs"] as const;

/** A limit on one model call, by the AI SDK's own key. */
export type ModelStallLimit = (typeof MODEL_STALL_LIMITS)[number];

/** Which limit fired on a stalled model call, and its length. */
export type ModelStall = { limit: ModelStallLimit; ms: number };

/**
 * Each limit on a model call when the block sets none: no output for 4
 * minutes. Below Node's own 300-second `fetch` limits, so the named stall
 * fires before an unnamed network error does.
 */
export const DEFAULT_MODEL_CALL_LIMIT_MS = 240_000;

/**
 * Refuses a block's `timeout` that can't be a limit: a key the block does not
 * pass to its model call (`totalMs`, `toolMs`, or for an evaluator anything
 * but `stepMs`), or a value that is not a positive, finite number of
 * milliseconds. Checked when the block is defined, so a bad limit fails at
 * startup rather than on the first call.
 */
export function assertModelTimeout(
  timeout: unknown,
  label: string,
  keys: readonly ModelStallLimit[] = MODEL_STALL_LIMITS
): void {
  if (timeout === undefined || timeout === false) return;
  if (typeof timeout !== "object" || timeout === null || Array.isArray(timeout)) {
    throw new Error(`${label}: \`timeout\` must be an object of limits or \`false\`.`);
  }
  for (const [key, value] of Object.entries(timeout)) {
    if (!(keys as readonly string[]).includes(key)) {
      throw new Error(
        `${label}: \`timeout.${key}\` is not a model-call limit. Use ${keys.map((k) => `\`${k}\``).join(", ")}.`
      );
    }
    if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)) {
      throw new Error(`${label}: \`timeout.${key}\` must be a positive number of milliseconds.`);
    }
  }
}

/**
 * The AI SDK aborts a call that passes a limit with a `TimeoutError`
 * `DOMException` whose message is `<Label> timeout of <n>ms exceeded`. The
 * adapter raises the same for the wait before the provider answers the request.
 */
const SDK_TIMEOUT_MESSAGE = /^(First chunk|Chunk|Step) timeout of (\d+)ms exceeded$/;

const LIMIT_BY_LABEL: Record<string, ModelStallLimit> = {
  "First chunk": "firstChunkMs",
  Chunk: "chunkMs",
  Step: "stepMs",
};

/** The AI SDK's abort reason for `label`'s limit of `ms`, as the SDK raises it. */
export function modelStallReason(limit: ModelStallLimit, ms: number): Error {
  const label = Object.keys(LIMIT_BY_LABEL).find((key) => LIMIT_BY_LABEL[key] === limit)!;
  return new DOMException(`${label} timeout of ${ms}ms exceeded`, "TimeoutError");
}

/**
 * The stall `error` carries, read off its `cause` chain, or `undefined` when
 * it is not one. A fallback list that failed on every model (an
 * `AggregateError`) is a stall only when every model's error is one; its
 * first model's stall is returned.
 */
export function modelStallOf(error: unknown): ModelStall | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    if (current instanceof AggregateError) {
      const stalls = (current.errors as unknown[]).map(modelStallOf);
      return stalls.length > 0 && stalls.every((s) => s !== undefined) ? stalls[0] : undefined;
    }
    if (current.name === "TimeoutError") {
      const match = SDK_TIMEOUT_MESSAGE.exec(current.message);
      if (match) return { limit: LIMIT_BY_LABEL[match[1]!]!, ms: Number(match[2]) };
    }
    current = (current as Error & { cause?: unknown }).cause;
  }
  return undefined;
}

/** A limit's length as a person reads it: `2s`, `4 minutes`, `1500ms`. */
function formatLength(ms: number): string {
  if (ms % 60_000 === 0) {
    const minutes = ms / 60_000;
    return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  }
  if (ms % 1000 === 0) return `${ms / 1000}s`;
  return `${ms}ms`;
}

/**
 * The error a call that passed one of its limits fails with: the limit and its
 * length on the message, the `TimeoutError` kept as the cause.
 */
export function modelStallError(
  stall: ModelStall,
  cause: unknown,
  name: "ModelCallError" | "ModelStreamError"
): Error {
  const error = new Error(describeModelStall(stall), { cause });
  error.name = name;
  return error;
}

/** The message a stalled call fails with: what the model did, for how long, and the limit's key. */
export function describeModelStall(stall: ModelStall): string {
  const length = formatLength(stall.ms);
  switch (stall.limit) {
    case "firstChunkMs":
      return `The model sent nothing for ${length} (timeout.firstChunkMs).`;
    case "chunkMs":
      return `The model stopped sending for ${length} (timeout.chunkMs).`;
    case "stepMs":
      return `The model sent no answer within ${length} (timeout.stepMs).`;
  }
}
