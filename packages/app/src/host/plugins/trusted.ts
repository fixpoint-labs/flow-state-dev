/**
 * Which of a plugin's settings a folder's grant covers: its `trustedOnly` values, read under
 * `plugins.<name>` by the kit's own schema. `init` puts them to the operator and `start` checks
 * them with the same schema, so what was confirmed is what applies.
 */
import { join } from "node:path";
import { FLOW_STATE_DIR } from "@flow-state-dev/core/flow-state-dir";
import { pluginSettingsKey } from "../../admin/plugins";
import { startWhere } from "../../scopes";
import { getAt, readSettingsFile } from "../../settings";
import { resolveTrust, type TrustedKit } from "../../trust";
import { trustedOnlyValues } from "../../trusted-only";
import type { Where } from "../../where";
import { pluginKits, type PluginKit } from "./manifest";
import { startSources } from "./sources";

/** `kits` as `resolveTrust` takes them, each under its plugin's settings key. A kit with no `config` has nothing to confirm. */
export function pluginTrustedKits(kits: readonly PluginKit[]): TrustedKit[] {
  return kits.flatMap(({ name, kit }) => (kit.configSchema === undefined ? [] : [{ kitName: kit.kitName, configSchema: kit.configSchema, key: pluginSettingsKey(name) }]));
}

/**
 * The plugins a start over `workingRoot` loads whose `trustedOnly` settings its folder sets now:
 * what `init` asks about beside the app's own. None for an untrusted folder, whose plugins aren't
 * read, or a folder that saves no plugin's settings: then no plugin's code is imported.
 *
 * @throws Error when the settings file doesn't read, or a plugin's kit doesn't load.
 */
export async function pluginsToConfirm(workingRoot: string, principals: Where["principals"]): Promise<TrustedKit[]> {
  const trust = await resolveTrust(workingRoot, []);
  if (!trust.trusted) return [];
  const file = readSettingsFile(join(workingRoot, FLOW_STATE_DIR));
  if (file.plugins === undefined) return [];
  const kits = pluginTrustedKits(await pluginKits(startSources({ ...startWhere(workingRoot, principals ?? "single"), trust })));
  return kits.filter(({ configSchema, key }) => Object.keys(trustedOnlyValues(configSchema, getAt(file, key!.split(".")))).length > 0);
}
