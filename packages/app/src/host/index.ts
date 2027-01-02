/**
 * `@flow-state-dev/app/host` — the app kit's host: the runtime readers of an
 * app's `.flow-state/` folder (its settings scopes, each app's data folder, its
 * settings, its keys, the host OS user's trust record), the UI slots' fills,
 * built when the host starts and served to the page, the admin flow an app's
 * Settings screen reads and saves through, the one app host and restart
 * parent that serves it (signing callers in when the app's password hash is
 * set), `createAppCli`, the `init`, `start`, `doctor` and `hash-password`
 * every app on the kit gets, beside the commands an app mounts
 * (`AppCommand`), and plugins: the walk's `plugin` answer, their bundled kits,
 * and `pack`, `share` and `add`.
 *
 * Run on the host only. What a plugin build imports is on `./kit`.
 */
export { resolveScopes, dataDir } from "../scopes";
export { kitSettings, SettingsError, type KitSettings } from "../settings";
export { readKeys, writeKey, writeKeys, launchEnv, FOLDER_ENV_REFUSED, type ReadKeysOptions, type ReadKeysResult } from "../keys";
export { resolveTrust, grantTrust, enablePlugin, disablePlugin, readEnables, type PluginEnable, type TrustedKit } from "../trust";
export type { SettingsScope, SettingsPrincipal, FolderTrust, Where, ReadFrom } from "../where";
export { buildUiFills, serveUiFills, type UiFills, type BuildUiFillsOptions } from "./ui-fills";
export { listSlots, slotFills, type ListedSlot } from "./slots";
// The admin flows (mechanism row app-admin): an app's settings and keys, for its operator only; restart and
// the plugin changes behind the start secret too (FIX-3227).
export { appAdmin, type AppAdmin, type AppAdminOptions } from "../admin/flow";
export { checkDraft, pluginDraftsDir } from "../admin/plugin-changes";
export { pluginSettingsKey } from "../admin/plugins";
// The app host (mechanism row app-host): serve a runtime under the one restart parent.
export { AppHostError } from "./server/host-error";
export { runAppHost, DEFAULT_HOST, type AppHostOptions, type AppHostSignIn, type HostRuntime } from "./server/serve-host";
export { requestRestart, reportWatchFiles, LAUNCHER_ENV, type LauncherEvent, type RestartSupervision } from "./server/restart-parent";
export { resolvePackageExport } from "./server/package-export";
// The app CLI (mechanism row app-cli): init, start, doctor, hash-password, and trust's one confirmation.
export { createAppCli, dotGitHolder, folderRepository, repositoryTop, workingRepositoryTop, type AppCliIo, type AppCommand, type AppCommandArgs, type FolderRepository } from "./cli/cli";
// The host's sign-in, named after the app: its launch-environment variables and its session cookie.
export { signInVariables, sessionCookie } from "./cli/sign-in";
// The folder a command opens, and opening it, for a host that serves an app without the CLI
// (`fsdev dev --app` over the app's config) or a command beside `start` that fronts it.
export { openAppFolder, resolveFolder, type OpenedFolder } from "./cli/folder";
export type { FormerName } from "../former-name";
export { confirmTrust, terminalPrompt } from "./cli/confirm-trust";
// Plugins (FIX-3173): package.json and the walk's plugin answer, the bundled kits the gate passed, and pack, share and add.
export { checkPlugin, hostLibrariesFrom, pluginIcons, pluginKits, type PluginKit } from "./plugins/manifest";
export { startPlugins, type PluginStart, type PluginTurnedOff } from "./plugins/start-plugins";
export type { PluginUpdates } from "./plugins/offered";
export { pluginTrustedKits } from "./plugins/trusted";
export { startSources } from "./plugins/sources";
export { admittedRemote } from "./plugins/fetch-tree";
export { packPlugin, sharePlugin } from "./plugins/pack";
export { PLUGIN_PACK_EXTENSION } from "../admin/contract";
export { addPlugin, type AddPluginOptions, type PluginShown, type StagedPlugin } from "./plugins/add";
export { linkPlugin, type LinkPluginOptions, type LinkShown } from "./plugins/link";
