/**
 * `@flow-state-dev/app/host` — the app kit's host: the runtime readers of an
 * app's `.flow-state/` folder (its settings scopes, each app's data folder, its
 * settings, its keys, the host OS user's trust record), the UI slots' fills,
 * built when the host starts and served to the page, the admin flow an app's
 * Settings screen reads and saves through, the one app host and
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
export { buildUiFills, serveUiFills, type UiFills, type BuildUiFillsOptions } from "./ui-fills";
// The admin flow (mechanism row app-admin): an app's settings and keys, for its operator only.
export { appAdmin, type AppAdmin, type AppAdminOptions, type OperatorPrincipal } from "../admin/flow";
// The app host (mechanism row app-host): serve a runtime under the one restart parent.
export { AppHostError } from "./server/host-error";
export { runAppHost, DEFAULT_HOST, type AppHostOptions, type HostRuntime } from "./server/serve-host";
export { requestRestart, reportWatchFiles } from "./server/restart-parent";
export { resolvePackageExport } from "./server/package-export";
// The app CLI (mechanism row app-cli): init, start, doctor, and trust's one confirmation.
export { createAppCli } from "./cli/cli";
export { confirmTrust, terminalPrompt } from "./cli/confirm-trust";
