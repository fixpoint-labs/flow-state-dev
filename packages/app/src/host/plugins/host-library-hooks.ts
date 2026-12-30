/**
 * Node resolve hooks, registered (`module.register`) by `importKit` before it
 * imports a plugin's bundle: a plugin's server code takes the host libraries
 * from the host, as imports and not copies, so its zod schemas are the host's
 * zod, wherever the plugin is installed and with no `node_modules` of its own.
 *
 * Only modules a plugin's bundle loads are touched: `importKit` marks the
 * bundle's URL with {@link PLUGIN_MARK} (the plugin's name), and each file it
 * imports by path carries the mark on. From a marked module, a bare import of
 * one of `HOST_LIBRARIES` resolves from the host's own location, or from the app's
 * for a package only the app depends on (a kit it runs), a node
 * builtin as itself, a plugin dependency's package name as the URL the host
 * imported that dependency's gated kit from (carried in {@link PLUGIN_NEEDS_MARK}),
 * so every plugin that needs it shares one instance, a library the plugin's `dependencies` name
 * (carried in {@link PLUGIN_LIBRARIES_MARK}) from the plugin's own `node_modules`, and any other
 * bare import is refused, naming it and the plugin: a plugin reaches none of the host's own packages.
 * A library's module is not the plugin's own, so it is left unmarked: its imports resolve as node
 * resolves them, from where it is installed.
 *
 * Imports only node builtins until `initialize` loads the host's library list,
 * so node loads this file in its hooks thread as it is.
 */
import { builtinModules } from "node:module";

/** The URL query parameter that marks a module as a plugin's, holding the plugin's name. */
export const PLUGIN_MARK = "fsd-plugin";
/**
 * The URL query parameter beside {@link PLUGIN_MARK} holding the plugin's dependencies that
 * passed the gate, as JSON: each package name to the URL its kit is imported from.
 */
export const PLUGIN_NEEDS_MARK = "fsd-needs";
/**
 * The URL query parameter beside {@link PLUGIN_MARK} holding the plugin's libraries, as JSON: the
 * URL of its folder (`root`, ending `/`) and the package names its `dependencies` name (`names`).
 */
export const PLUGIN_LIBRARIES_MARK = "fsd-libraries";

/** What the host hands the hooks: where it resolves host libraries from, and the module that names them. */
export interface HostLibraryHooksData {
  /** A URL inside the host's own package: host libraries resolve from it. */
  readonly hostUrl: string;
  /** A URL inside the running app's package, when it named one: a host library the host's own package doesn't depend on resolves from it. */
  readonly appUrl?: string;
  /** The URL of the module exporting `isHostLibrary`. */
  readonly contractUrl: string;
}

interface ResolveContext {
  readonly parentURL?: string;
  readonly conditions: readonly string[];
  readonly importAttributes: Record<string, string>;
}
type NextResolve = (specifier: string, context?: Partial<ResolveContext>) => Promise<{ url: string; format?: string | null; shortCircuit?: boolean }>;

let hostUrl = "";
let appUrl: string | undefined;
let isHostLibrary: (specifier: string) => boolean = () => false;
/** Each `fsd-needs` value read, by its text: every module of one plugin carries the same one, so it is parsed once. */
const parsedNeeds = new Map<string, Readonly<Record<string, string>>>();

/** Called once by `module.register` with the host's {@link HostLibraryHooksData}. */
export async function initialize(data: HostLibraryHooksData): Promise<void> {
  hostUrl = data.hostUrl;
  appUrl = data.appUrl;
  ({ isHostLibrary } = (await import(data.contractUrl)) as { isHostLibrary: (specifier: string) => boolean });
}

/**
 * Resolve `specifier` for its parent: unchanged unless the parent is a
 * plugin's module.
 *
 * @throws Error naming the plugin and the specifier, for a bare import of a package that is not a host library.
 */
export async function resolve(specifier: string, context: ResolveContext, nextResolve: NextResolve): Promise<{ url: string; format?: string | null; shortCircuit?: boolean }> {
  const parent = context.parentURL !== undefined && URL.canParse(context.parentURL) ? new URL(context.parentURL) : undefined;
  const plugin = parent?.searchParams.get(PLUGIN_MARK) ?? null;
  if (plugin === null) return nextResolve(specifier, context);
  const needs = parent!.searchParams.get(PLUGIN_NEEDS_MARK);
  const libraries = parent!.searchParams.get(PLUGIN_LIBRARIES_MARK);
  if (isBare(specifier)) {
    if (builtinModules.includes(specifier)) return nextResolve(specifier, context);
    const needed = needs === null ? undefined : neededBy(plugin, needs)[specifier];
    if (needed !== undefined) return { url: needed, format: "module", shortCircuit: true };
    const own = libraries === null ? undefined : (JSON.parse(libraries) as { root: string; names: string[] });
    if (own !== undefined && own.names.includes(packageName(specifier))) {
      const installed = `${own.root}node_modules/`;
      const resolved = await nextResolve(specifier, { ...context, parentURL: `${own.root}package.json` });
      // Only from its own node_modules: node would otherwise walk up past the plugin's folder.
      if (!resolved.url.startsWith(installed)) {
        throw new Error(`plugin "${plugin}" imports its library "${specifier}", which isn't installed in its own node_modules. Add the plugin again to install its libraries.`);
      }
      return resolved;
    }
    if (!isHostLibrary(specifier)) {
      throw new Error(`plugin "${plugin}" imports "${specifier}", which is not a host library: a plugin imports only the host's libraries (react, react-dom, zod, @flow-state-dev/*), the plugins its peerDependencies name, and the libraries its dependencies name. Name it in dependencies, or pack it again to bundle it.`);
    }
    try {
      return await nextResolve(specifier, { ...context, parentURL: hostUrl });
    } catch (error) {
      if (appUrl === undefined || (error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
      return nextResolve(specifier, { ...context, parentURL: appUrl });
    }
  }
  const resolved = await nextResolve(specifier, context);
  if (!resolved.url.startsWith("file:")) return resolved;
  const url = new URL(resolved.url);
  url.searchParams.set(PLUGIN_MARK, plugin);
  if (needs !== null) url.searchParams.set(PLUGIN_NEEDS_MARK, needs);
  if (libraries !== null) url.searchParams.set(PLUGIN_LIBRARIES_MARK, libraries);
  return { ...resolved, url: url.href };
}

/** The package a bare `specifier` names: its first segment, or its first two for a scoped one (`@scope/name`). */
function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/**
 * Plugin `plugin`'s dependency map, from its `fsd-needs` text, parsed the first time it is read.
 *
 * @throws Error naming the plugin, for a map that isn't a JSON object.
 */
function neededBy(plugin: string, needs: string): Readonly<Record<string, string>> {
  const known = parsedNeeds.get(needs);
  if (known !== undefined) return known;
  let parsed: unknown;
  try {
    parsed = JSON.parse(needs);
  } catch (error) {
    throw new Error(`plugin "${plugin}": its ${PLUGIN_NEEDS_MARK} mark, the dependencies the host imported for it, isn't JSON: ${(error as Error).message}`, { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`plugin "${plugin}": its ${PLUGIN_NEEDS_MARK} mark, the dependencies the host imported for it, isn't a JSON object.`);
  parsedNeeds.set(needs, parsed as Record<string, string>);
  return parsed as Record<string, string>;
}

/** Whether `specifier` names a package: not a path, and not a URL such as `node:fs` or `file:`. */
function isBare(specifier: string): boolean {
  return !/^(\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(specifier);
}
