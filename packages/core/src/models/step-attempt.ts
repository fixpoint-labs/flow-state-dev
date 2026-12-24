/**
 * Marks carried on the error a failed streamed model step throws, so the
 * layers above the AI SDK adapter can act on that attempt without parsing it.
 *
 * - The attempt's usage: a step that fails after the provider reported usage
 *   still spent it, so the generator counts it before the error ends the turn.
 * - No restart: something ran inside the failed attempt (a provider-run tool,
 *   or a `providerTools` entry with its own `execute`), so starting the step
 *   again, on the same model or the next one in a fallback list, would run it
 *   twice.
 *
 * Both are non-enumerable symbol properties: they never reach a serialized
 * error, and a copy of the package loaded twice still reads them.
 */

import type { GeneratorModelUsage } from "../types";

const ATTEMPT_USAGE = Symbol.for("flow-state-dev.model.attemptUsage");
const NO_RESTART = Symbol.for("flow-state-dev.model.noRestart");

/** Records the usage a failed attempt reported on the error it throws. */
export function setAttemptUsage(error: Error, usage: GeneratorModelUsage | undefined): void {
  if (usage === undefined) return;
  Object.defineProperty(error, ATTEMPT_USAGE, { value: usage, enumerable: false, configurable: true });
}

/** The usage a failed attempt reported, when its error carries it. */
export function attemptUsageOf(error: unknown): GeneratorModelUsage | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  return (error as Record<symbol, GeneratorModelUsage | undefined>)[ATTEMPT_USAGE];
}

/** Marks an error whose attempt ran something inside the call: the step must not start again. */
export function markNoRestart(error: Error): void {
  Object.defineProperty(error, NO_RESTART, { value: true, enumerable: false, configurable: true });
}

/** Whether the failed attempt ran something inside the call, so the step must not start again. */
export function isNoRestart(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as Record<symbol, unknown>)[NO_RESTART] === true;
}
