// FIX-3430.
/**
 * The account a model call is paid from, carried from the resolver, which
 * knows the route and its key, to the request's spend ledger.
 *
 * It rides beside `resolvedIdentity` on results and chunks, never inside it:
 * an identity is stamped on items and sent to clients, and no part of a key
 * belongs there. A call that fails has no result to carry it, so its error does.
 */
import type { GeneratorModel, GeneratorModelResult, GeneratorModelStreamChunk, ModelAccount } from "../types/model";

const ATTEMPT_ACCOUNT = Symbol.for("flow-state-dev.model.attemptAccount");

/** The shortest key whose last four characters are kept: they must not be most of the secret. */
const SHORTEST_KEY = 12;

/** The last four characters of `key`, which name it on a screen and in a usage record; `null` for no key, or one too short to quote. */
export function keyEnding(key: string | undefined): string | null {
  const trimmed = key?.trim() ?? "";
  return trimmed.length < SHORTEST_KEY ? null : trimmed.slice(-4);
}

/** The account a failed call was paid from, when its error carries it. */
export function attemptAccountOf(error: unknown): ModelAccount | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  return (error as Record<symbol, ModelAccount | undefined>)[ATTEMPT_ACCOUNT];
}

/** Records on `error` the account its call was paid from. */
export function setAttemptAccount(error: unknown, account: ModelAccount | undefined): void {
  if (account === undefined || typeof error !== "object" || error === null || !Object.isExtensible(error)) return;
  Object.defineProperty(error, ATTEMPT_ACCOUNT, { value: account, enumerable: false, configurable: true });
}

/** `model`, with every result, chunk and failure of its calls naming `account`. */
export function paidFrom(model: GeneratorModel, account: ModelAccount): GeneratorModel {
  const call =
    <O>(run: (options: O) => Promise<GeneratorModelResult>) =>
    async (options: O): Promise<GeneratorModelResult> => {
      try {
        return { ...(await run(options)), account };
      } catch (error) {
        setAttemptAccount(error, account);
        throw error;
      }
    };
  const streamed = <O>(run: (options: O) => AsyncIterable<GeneratorModelStreamChunk>) =>
    async function* (options: O): AsyncGenerator<GeneratorModelStreamChunk> {
      try {
        for await (const chunk of run(options)) yield { ...chunk, account };
      } catch (error) {
        setAttemptAccount(error, account);
        throw error;
      }
    };
  return {
    ...model,
    generate: call((options) => model.generate(options)),
    ...(model.stream === undefined ? {} : { stream: streamed((options) => model.stream!(options)) }),
    ...(model.generateStep === undefined ? {} : { generateStep: call((options) => model.generateStep!(options)) }),
    ...(model.streamStep === undefined ? {} : { streamStep: streamed((options) => model.streamStep!(options)) }),
  };
}
