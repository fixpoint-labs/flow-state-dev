/**
 * The one way our packages hold every generator to a single model: `fsdev`'s
 * `--model` (run, dev, chat) and `@flow-state-dev/testing`'s benchmark both
 * wrap a resolver with it, keeping the base resolver's gateways/providers in
 * play. Reached through `@flow-state-dev/core/internal`.
 */
import type { ModelResolver, ResolveModelCallOptions } from "../types/model";

/**
 * Wraps a model resolver so every generator resolves to `modelId`, delegating
 * `resolveId` to the base resolver so the base's gateways/providers still apply.
 * Used to wrap both the config's resolver and the bare default resolver.
 * Evaluator model strings are not overridden: the base's evaluation hook is
 * forwarded unchanged.
 */
export function forceModelResolver(base: ModelResolver, modelId: string): ModelResolver {
  const override: ModelResolver = Object.assign(
    (_modelId: string, blockName?: string, options?: ResolveModelCallOptions) =>
      base(modelId, blockName, options),
    { resolveId: (id: string) => base.resolveId(id) }
  );
  const providerOf = base.providerOf;
  if (providerOf !== undefined) override.providerOf = (id: string) => providerOf.call(base, id);
  const resolveList = base.resolveList;
  if (resolveList !== undefined) override.resolveList = (_ids, options) => base(modelId, undefined, options);
  // `--model` names a generator model; evaluators keep resolving their own
  // model strings through the base resolver's evaluation hook, when it has one.
  const resolveEvaluationModel = base.resolveEvaluationModel;
  if (resolveEvaluationModel !== undefined) {
    override.resolveEvaluationModel = (id: string, blockName?: string) =>
      resolveEvaluationModel.call(base, id, blockName);
  }
  return override;
}
