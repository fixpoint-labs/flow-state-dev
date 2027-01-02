/**
 * An app's start with its plugins, where one that is broken is turned off instead of stopping
 * the app: {@link startPlugins} runs the start, and when it fails on an enabled plugin, drops
 * that plugin's enable with the reason kept (`trust.json`, `readPluginRecords`) and runs it again. Its
 * files, settings and data stay. A failure no enabled plugin is named in is the app's own: it is
 * thrown as it is, and nothing is turned off for it.
 *
 * Which plugin failed comes from where it failed: a {@link PluginStartError} for what runs a
 * plugin's own code (its kit's import, settings, slots and install), and for what the start
 * refuses after merging them (a slot key filled twice, a file a reader refuses, two flows under
 * one id), the kit, plugin, plugin file or flow each line of the refusal names.
 */
import { errorText } from "@flow-state-dev/core/helpers";
import type { KitInstance } from "@flow-state-dev/core";
import { scopeFolderOf } from "../../scopes";
import { disablePlugin, readEnables } from "../../trust";
import type { ReadFrom, SettingsScope } from "../../where";
import { PluginStartError, type PluginKit } from "./manifest";

/** A plugin a start turned off, and why. */
export interface PluginTurnedOff {
  readonly scope: SettingsScope;
  readonly name: string;
  readonly reason: string;
}

/** What one run of the start is given. */
export interface PluginStart {
  /**
   * Make a plugin's kit instance with `make`, so that whatever its code throws, there and later in
   * its `contributes` and `install`, names the plugin.
   */
  instance(plugin: Pick<PluginKit, "name" | "scope">, make: () => KitInstance | Promise<KitInstance>): Promise<KitInstance>;
  /** The plugins turned off so far, for the app to show. */
  readonly turnedOff: readonly PluginTurnedOff[];
}

/** A reason kept for a screen: an error's text can hold a whole stack or file. */
const REASON_MAX = 2_000;

/** Whom a line of a start's refusal names: a kit or plugin, a plugin's file by its label, or a flow (or two). */
const NAMED = /\b(?:kit|plugin) "([^"]+)"|"plugins\/([^/"]+)\/|\bFlows? "([^"]+)"(?: and "([^"]+)")?/g;

/**
 * Run `start` over the folder `from` reads, turning off each plugin it fails on and running it
 * again, until it comes up or fails on something else. `start` reads the enables afresh each time
 * (`startSources`), so a plugin turned off is left out of the next run.
 *
 * @throws What `start` throws, when it names no enabled plugin.
 */
export async function startPlugins<T>(from: ReadFrom, start: (plugins: PluginStart) => Promise<T>): Promise<T> {
  const turnedOff: PluginTurnedOff[] = [];
  for (;;) {
    /** The plugins whose install gave each flow, by its kind and its id: the registry's refusals name a flow, and two plugins can give the same one. */
    const flows = new Map<string, Set<string>>();
    try {
      return await start({ turnedOff: [...turnedOff], instance: (plugin, make) => named(plugin, make, flows) });
    } catch (error) {
      const broken = await brokenPlugins(from, error, flows);
      if (broken.length === 0) throw error;
      for (const { scope, name, reason } of broken) {
        const kept = reason.length > REASON_MAX ? `${reason.slice(0, REASON_MAX)}…` : reason;
        process.stderr.write(`Turned off plugin "${name}" (${scope}): the app couldn't start with it. ${kept}\nIts files and data are kept. Install an updated version, or turn it on again on the Plugins screen.\n`);
        await disablePlugin(from, scope, name, kept);
        turnedOff.push({ scope, name, reason: kept });
      }
    }
  }
}

/** `make`'s kit, its own code's errors named as `plugin`'s and its flows noted in `flows`. */
async function named({ name, scope }: Pick<PluginKit, "name" | "scope">, make: () => KitInstance | Promise<KitInstance>, flows: Map<string, Set<string>>): Promise<KitInstance> {
  const failed = (error: unknown) => new PluginStartError([{ scope, name, reason: errorText(error) }], { cause: error });
  let kit: KitInstance;
  try {
    kit = await make();
  } catch (error) {
    throw failed(error);
  }
  const { contributes, install } = kit.definition;
  return {
    ...kit,
    definition: {
      ...kit.definition,
      ...(contributes === undefined
        ? {}
        : {
            contributes: (input: Parameters<typeof contributes>[0]) => {
              try {
                return contributes(input);
              } catch (error) {
                throw failed(error);
              }
            },
          }),
      install: async (input: Parameters<typeof install>[0]) => {
        try {
          const installed = await install(input);
          for (const { kind, id } of installed.flows) for (const key of [kind, id]) flows.set(key, (flows.get(key) ?? new Set()).add(name));
          return installed;
        } catch (error) {
          throw failed(error);
        }
      },
    },
  };
}

/** The enabled plugins `error` is about, each once with why; none when it is not a plugin's. */
async function brokenPlugins(from: ReadFrom, error: unknown, flows: ReadonlyMap<string, ReadonlySet<string>>): Promise<PluginTurnedOff[]> {
  const on = await enabledPlugins(from);
  if (error instanceof PluginStartError) {
    return error.failures.filter((failure) => on.some((plugin) => plugin.name === failure.name && plugin.scope === failure.scope));
  }
  const broken = new Map<(typeof on)[number], string[]>();
  for (const line of errorText(error).split("\n")) {
    const names = new Set([...line.matchAll(NAMED)].flatMap(([, kit, file, ...flow]) => [kit, file, ...flow.flatMap((key) => [...(flows.get(key) ?? [])])]));
    // Two plugins that can't run together: the one enabled last goes, since the app ran without it.
    const [last] = on.filter((plugin) => names.has(plugin.name)).sort((a, b) => b.enabledAt.localeCompare(a.enabledAt));
    if (last !== undefined) broken.set(last, [...(broken.get(last) ?? []), line.replace(/^\s*-\s*/, "")]);
  }
  return [...broken].map(([{ scope, name }, lines]) => ({ scope, name, reason: lines.join("\n") }));
}

/** Every plugin enabled in a scope the start reads, with when it was. */
async function enabledPlugins(from: ReadFrom): Promise<{ scope: SettingsScope; name: string; enabledAt: string }[]> {
  const scopes = (["user", "folder"] as const).filter((scope) => scope === "user" || from.trust.trusted);
  const each = await Promise.all(
    scopes.map(async (scope) => {
      const path = scopeFolderOf(from, scope);
      return path === undefined ? [] : Object.entries(await readEnables(path)).map(([name, { enabledAt }]) => ({ scope, name, enabledAt }));
    }),
  );
  return each.flat();
}
