/**
 * The one recognizer of a cut-off answer: a streamed model call whose finish
 * reason is `interrupted`, because the provider's stream ended with no
 * completion signal. The AI SDK adapter raises it as the cause of the call's
 * `ModelStreamError`; the engine's provider-error classifier reads it to give
 * the turn `provider_unavailable_error`. Recognized by name, not identity, so
 * it holds across module copies.
 */

const CUT_OFF_ANSWER_NAME = "ModelCutOffError";

/** The message a cut-off answer fails with. */
export const CUT_OFF_ANSWER_MESSAGE =
  "The provider stopped the answer before it finished (finish reason: interrupted).";

/** A cut-off answer's error. Retryable, as a dropped stream is. */
export function cutOffAnswerError(): Error {
  const error = new Error(CUT_OFF_ANSWER_MESSAGE) as Error & { isRetryable: boolean };
  error.name = CUT_OFF_ANSWER_NAME;
  error.isRetryable = true;
  return error;
}

/** Whether `error` is a cut-off answer's error. */
export function isCutOffAnswer(error: unknown): boolean {
  return error instanceof Error && error.name === CUT_OFF_ANSWER_NAME;
}
