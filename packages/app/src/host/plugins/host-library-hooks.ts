/**
 * Node resolve hooks, registered (`module.register`) by `importKit` before it
 * imports a plugin's bundle: a plugin's server code takes the host libraries
 * from the host, as imports and not copies, so its zod schemas are the host's
 * zod, wherever the plugin is installed and with no `node_modules` of its own.
 *
 * Only modules a plugin's bundle loads are touched: `importKit` marks the
 * bundle's URL with {@link PLUGIN_MARK} (the plugin's name), and each file it
 * imports by path carries the mark on. From a marked module, a bare import of
 * one of `HOST_LIBRARIES` resolves from the host's own location, a node
 * builtin as itself, and any other bare import is refused, naming it and the
 * plugin: a plugin reaches none of the host's own packages.
 *
 * Imports only node builtins until `initialize` loads the host's library list,
 * so node loads this file in its hooks thread as it is.
 */
import { builtinModules } from "node:module";

/** The URL query parameter that marks a module as a plugin's, holding the plugin's name. */
export const PLUGIN_MARK = "fsd-plugin";

/** What the host hands the hooks: where it resolves host libraries from, and the module that names them. */
export interface HostLibraryHooksData {
  /** URLs inside the host packages (`@flow-state-dev/app` first, then the host app): host libraries resolve from these in order. */
  readonly hostUrls: readonly string[];
  /** The URL of the module exporting `isHostLibrary`. */
  readonly contractUrl: string;
}

interface ResolveContext {
  readonly parentURL?: string;
  readonly conditions: readonly string[];
  readonly importAttributes: Record<string, string>;
}
type NextResolve = (specifier: string, context?: Partial<ResolveContext>) => Promise<{ url: string; format?: string | null }>;

let hostUrls: readonly string[] = [];
let isHostLibrary: (specifier: string) => boolean = () => false;

/** Called once by `module.register` with the host's {@link HostLibraryHooksData}. */
export async function initialize(data: HostLibraryHooksData): Promise<void> {
  hostUrls = data.hostUrls;
  ({ isHostLibrary } = (await import(data.contractUrl)) as { isHostLibrary: (specifier: string) => boolean });
}

/**
 * Resolve `specifier` for its parent: unchanged unless the parent is a
 * plugin's module.
 *
 * @throws Error naming the plugin and the specifier, for a bare import of a package that is not a host library.
 */
export async function resolve(specifier: string, context: ResolveContext, nextResolve: NextResolve): Promise<{ url: string; format?: string | null }> {
  const plugin = context.parentURL === undefined ? null : URL.canParse(context.parentURL) ? new URL(context.parentURL).searchParams.get(PLUGIN_MARK) : null;
  if (plugin === null) return nextResolve(specifier, context);
  if (isBare(specifier)) {
    if (builtinModules.includes(specifier)) return nextResolve(specifier, context);
    if (!isHostLibrary(specifier)) {
      throw new Error(`plugin "${plugin}" imports "${specifier}", which is not a host library: a plugin's kit bundles every package but the host's (react, react-dom, zod, @flow-state-dev/*). Pack it again.`);
    }
    let lastError: unknown;
    for (const parentURL of hostUrls) {
      try {
        return await nextResolve(specifier, { ...context, parentURL });
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
  const resolved = await nextResolve(specifier, context);
  if (!resolved.url.startsWith("file:")) return resolved;
  const url = new URL(resolved.url);
  url.searchParams.set(PLUGIN_MARK, plugin);
  return { ...resolved, url: url.href };
}

/** Whether `specifier` names a package: not a path, and not a URL such as `node:fs` or `file:`. */
function isBare(specifier: string): boolean {
  return !/^(\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(specifier);
}
