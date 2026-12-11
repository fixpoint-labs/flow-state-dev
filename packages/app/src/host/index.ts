/**
 * `@flow-state-dev/app/host` — the app kit's host: the runtime readers of an
 * app's `.flow-state/` folder (its settings scopes, each app's data folder, its
 * settings, its keys, the host OS user's trust record), the one app host and
 * restart parent that serves it, and `createAppCli`, the `init`, `start` and
 * `doctor` every app on the kit gets.
 *
 * Run on the host only. What a plugin build imports is on `./kit`.
 */
export { resolveScopes, dataDir } from "../scopes";
export { kitSettings, SettingsError, type KitSettings } from "../settings";
export { readKeys, writeKey, launchEnv, FOLDER_ENV_REFUSED, type ReadKeysOptions, type ReadKeysResult } from "../keys";
export { resolveTrust, grantTrust, enablePlugin, readEnables, type PluginEnable, type TrustedKit } from "../trust";
export type { SettingsScope, SettingsPrincipal, FolderTrust, Where, ReadFrom } from "../where";
export { AppHostError, EXIT_CONFIG_ERROR } from "./host-error";
export { runAppHost, DEFAULT_HOST, type AppHost, type AppHostOptions, type HostRuntime } from "./serve-host";
export { requestRestart, reportWatchFiles, RESTART_EXIT_CODE } from "./restart-parent";
export { resolvePackageExport } from "./package-export";
export { createAppCli, type AppCli, type AppCliIo, type AppCliOptions, type ReadinessReport } from "./cli";
export { confirmTrust, TRUST_QUESTION, type ConfirmTrustOptions, type TrustOutcome } from "./confirm-trust";
export { openAppFolder, resolveFolder, type OpenedFolder, type Principals, type SettingsKit, type FolderChoice } from "./folder";
