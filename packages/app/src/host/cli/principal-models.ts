/**
 * The model resolver of a host that serves more than one principal
 * (`createAppCli({ principals: "multi" })`, the epic's D8 and ER-11).
 *
 * Each model call, a generator's or an evaluator's, carries its principal (the
 * engine passes the run's verified identity on every call), and is resolved by
 * a resolver built over that
 * principal's keys: `readKeys` for the principal's own user scope, read at the
 * call so a key written a moment ago is the one used. No principal's key is
 * ever written to `process.env`, which every principal's calls share. A call
 * with no principal throws; it never falls back to the process's keys.
 */
import { createHash } from "node:crypto";
import type { CreateModelResolverOptions, ResolveModelCallOptions } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { canonicalJson } from "@flow-state-dev/core/helpers";
import { readKeysNow } from "../../keys";
import type { FolderTrust, SettingsPrincipal } from "../../where";

/** What {@link principalModelResolver} builds its resolvers from. */
export interface PrincipalModelsOptions {
  readonly workingRoot: string;
  readonly trust: FolderTrust;
  /** The launch environment, the keys' highest source. */
  readonly launchEnv: Readonly<Record<string, string>>;
  /** The operator's own env files (`--dotenv`), read on every call below the launch environment and above the principal's file. */
  readonly dotenv?: readonly string[];
  /** The app's resolver options; `keyEnv` is set per principal. */
  readonly options: CreateModelResolverOptions;
  /** Build one resolver: core's `createModelResolver`. */
  readonly build: (options: CreateModelResolverOptions) => ModelResolver;
}

/**
 * A resolver that resolves each call with its principal's keys.
 *
 * `resolveEvaluationModel` resolves with the principal's keys as a generator's
 * call does. `resolveId` and `providerOf` read only the app's configuration, so
 * they answer from a resolver over the launch environment's keys.
 *
 * @throws Error, on a model call (generator or evaluator) with no `principal`.
 */
export function principalModelResolver(o: PrincipalModelsOptions): ModelResolver {
  // One slot per principal: the resolver over its keys, beside the SHA-256 of those keys (never the
  // keys themselves). A rotated key replaces the slot, so the old resolver and its key are released,
  // and the map holds at most one entry per principal the host has served.
  const slots = new Map<string, { digest: string; resolver: ModelResolver }>();
  const resolverOver = (keyEnv: Readonly<Record<string, string>>): ModelResolver => o.build({ ...o.options, keyEnv: { ...keyEnv } });
  const forPrincipal = (principal: SettingsPrincipal): ModelResolver => {
    const keys = readKeysNow(
      { workingRoot: o.workingRoot, principal, principals: "multi", trust: o.trust },
      { launchEnv: o.launchEnv, dotenv: o.dotenv ?? [] },
    ).keys;
    const digest = createHash("sha256").update(canonicalJson(keys)).digest("hex");
    const id = JSON.stringify([principal.tenantId ?? null, principal.orgId ?? null, principal.userId]);
    const slot = slots.get(id);
    if (slot !== undefined && slot.digest === digest) return slot.resolver;
    const resolver = resolverOver(keys);
    slots.set(id, { digest, resolver });
    return resolver;
  };
  const launch = resolverOver(o.launchEnv);

  const callerOf = (modelId: string, options?: ResolveModelCallOptions): ModelResolver => {
    const principal = options?.principal;
    if (principal === undefined) {
      throw new Error(
        `A host that serves more than one principal resolved model "${modelId}" with no principal, ` +
          `so it can't tell whose keys to use. The engine passes the run's principal on every model call.`,
      );
    }
    return forPrincipal(principal);
  };

  const resolver = ((modelId: string, blockName?: string, options?: ResolveModelCallOptions) =>
    callerOf(modelId, options)(modelId, blockName, options)) as ModelResolver;
  resolver.resolveId = (modelId, options) => launch.resolveId(modelId, options);
  if (launch.providerOf !== undefined) resolver.providerOf = (modelId) => launch.providerOf!(modelId);
  // An evaluator's model string resolves with its principal's keys too, through the same resolver
  // a generator's call gets. Only when the built resolvers have the hook: without it, an evaluator
  // given a string refuses, as on any resolver without one.
  if (launch.resolveEvaluationModel !== undefined) {
    resolver.resolveEvaluationModel = (modelId, blockName, options) => {
      const own = callerOf(modelId, options);
      return own.resolveEvaluationModel!(modelId, blockName, options);
    };
  }
  return resolver;
}
