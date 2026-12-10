/**
 * `@flow-state-dev/app/host` — the runtime readers of an app's `.flow-state/`
 * folder: its settings scopes, each app's data folder, its settings (a kit's
 * `config`), its keys, and the host OS user's trust record.
 *
 * Run on the host only. What a plugin build imports is on `./kit`.
 */
export { resolveScopes, dataDir } from "../scopes";
export { kitSettings, SettingsError, type KitSettings } from "../settings";
export { readKeys, writeKey, launchEnv, FOLDER_ENV_REFUSED, type ReadKeysOptions, type ReadKeysResult } from "../keys";
export { resolveTrust, grantTrust, enablePlugin, readEnables, type PluginEnable, type TrustedKit } from "../trust";
export type { SettingsScope, SettingsPrincipal, FolderTrust, Where, ReadFrom } from "../where";
