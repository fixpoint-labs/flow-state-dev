/**
 * The model resolver of a host that serves more than one principal
 * (`createAppCli({ principals: "multi" })`, the epic's D8 and ER-11).
 *
 * Each model call carries its principal (the engine passes the run's verified
 * identity on every call), and is resolved by a resolver built over that
 * principal's keys: `readKeys` for the principal's own user scope, read at the
 * call so a key written a moment ago is the one used. No principal's key is
 * ever written to `process.env`, which every principal's calls share. A call
 * with no principal throws; it never falls back to the process's keys.
 */
import type { CreateModelResolverOptions, ResolveModelCallOptions } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import { canonicalJson } from "@flow-state-dev/core/helpers";
import { readKeysNow } from "../keys";
import type { FolderTrust, SettingsPrincipal } from "../where";

/** What {@link principalModelResolver} builds its resolvers from. */
export interface PrincipalModelsOptions {
  readonly workingRoot: string;
  readonly trust: FolderTrust;
  /** The launch environment, the keys' highest source. */
  readonly launchEnv: Readonly<Record<string, string>>;
  /** The app's resolver options; `keyEnv` is set per principal. */
  readonly options: CreateModelResolverOptions;
  /** Build one resolver: core's `createModelResolver`. */
  readonly build: (options: CreateModelResolverOptions) => ModelResolver;
}

/**
 * A resolver that resolves each call with its principal's keys.
 *
 * `resolveId` and `providerOf` read only the app's configuration, so they
 * answer from a resolver over the launch environment's keys.
 *
 * @throws Error, on a model call with no `principal`.
 */
export function principalModelResolver(o: PrincipalModelsOptions): ModelResolver {
  // One resolver per distinct key set, so a principal's calls share its provider caches.
  const built = new Map<string, ModelResolver>();
  const resolverOver = (keyEnv: Readonly<Record<string, string>>): ModelResolver => {
    const id = canonicalJson(keyEnv);
    let resolver = built.get(id);
    if (resolver === undefined) {
      resolver = o.build({ ...o.options, keyEnv: { ...keyEnv } });
      built.set(id, resolver);
    }
    return resolver;
  };
  const forPrincipal = (principal: SettingsPrincipal): ModelResolver =>
    resolverOver(
      readKeysNow(
        { workingRoot: o.workingRoot, principal, principals: "multi", trust: o.trust },
        { launchEnv: o.launchEnv },
      ).keys,
    );
  const launch = resolverOver(o.launchEnv);

  const resolver = ((modelId: string, blockName?: string, options?: ResolveModelCallOptions) => {
    const principal = options?.principal;
    if (principal === undefined) {
      throw new Error(
        `A host that serves more than one principal resolved model "${modelId}" with no principal, ` +
          `so it can't tell whose keys to use. The engine passes the run's principal on every model call.`,
      );
    }
    return forPrincipal(principal)(modelId, blockName, options);
  }) as ModelResolver;
  resolver.resolveId = (modelId, options) => launch.resolveId(modelId, options);
  if (launch.providerOf !== undefined) resolver.providerOf = (modelId) => launch.providerOf!(modelId);
  return resolver;
}
