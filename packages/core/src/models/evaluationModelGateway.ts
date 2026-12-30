/**
 * Which gateway and account serve an evaluation model, carried from the model resolver
 * to the evaluation seam.
 *
 * A generator's model is wrapped by the resolver, so the wrapper carries the
 * gateway into its `ModelIdentity`. An evaluation model is the AI SDK's own
 * object, handed to the SDK unwrapped, so the resolver records the gateway
 * here instead, keyed by the model instance. `runEvaluation` reads it into
 * the identity it reports, so an evaluator's trace names the gateway the
 * same way a generator's does. A model the author built directly, or one a
 * custom resolver returns, has no entry and reports no gateway.
 */

import type { ModelAccount } from "../types/model";

const gatewayByModel = new WeakMap<object, string>();

/**
 * Record that `model` is served through `gateway` (e.g. `"vercel"`).
 * Returns the model unchanged.
 */
export function markEvaluationModelGateway<TModel extends object>(model: TModel, gateway: string): TModel {
  gatewayByModel.set(model, gateway);
  return model;
}

const accountByModel = new WeakMap<object, ModelAccount>();

/** Record the account calls of `model` are paid from. Returns the model unchanged. */
export function markEvaluationModelAccount<TModel extends object>(model: TModel, account: ModelAccount): TModel {
  accountByModel.set(model, account);
  return model;
}

/** The account calls of `model` are paid from, when the model resolver recorded one. */
export function evaluationModelAccount(model: object): ModelAccount | undefined {
  return accountByModel.get(model);
}

const failureByModel = new WeakMap<object, (error: unknown) => void>();

/**
 * Have a failed call of `model` reported to `report`, so the resolver's next
 * evaluator goes to another account. Returns the model unchanged.
 */
export function onEvaluationFailure<TModel extends object>(model: TModel, report: (error: unknown) => void): TModel {
  failureByModel.set(model, report);
  return model;
}

/** Report `error` from a call of `model` to the resolver that made it, when one asked. */
export function reportEvaluationFailure(model: object, error: unknown): void {
  failureByModel.get(model)?.(error);
}

/** The gateway that serves `model`, when the model resolver recorded one. */
export function evaluationModelGateway(model: object): string | undefined {
  return gatewayByModel.get(model);
}
