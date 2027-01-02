/**
 * `@flow-state-dev/app/react` — the page's half of UI slots: `UiSlot` draws a
 * slot's fills, `useUiSlot` reads them for a page that lays them out itself
 * and `UiFill` draws one of them, with `UiFillArea` around the part they come and go in,
 * `UiRenderers` turns the renderers slot into the registry `FlowProvider`
 * takes, `RendererPropsProvider` hands those renderers props of the page's
 * own, and `provideHostLibraries` adds a `@flow-state-dev/*` package to the
 * libraries the page supplies its fills. `PluginSettingsPage` draws one
 * plugin's settings page from its `package.json` → `flowState.config`, through the app
 * kit's admin flow; `useAppSettings` reads the plugins a Settings screen
 * shows a page for, and `SettingsStatus` whether a change waits for a
 * restart (with the app's own restart, given one) and the last failed start. The admin flow's names and the keys
 * route's address are here too, for a screen that draws its own keys or
 * settings over them, and `signInMeta`, the meta a page served behind the
 * host's sign-in carries, for a screen that offers Sign out. The guarded flow's
 * names (restart and the plugin changes), the upload and export routes, and
 * `withStartSecret`, the fetch the page's one client takes so every admin
 * request carries the start secret `start` opened the page with. `PluginManager` is the
 * Plugins screen over `useAppSettings`' list, `PluginApproval` the one view a batch of plugin
 * changes is approved in, and `usePluginChanges` the steps both run on (stage, preview, Apply by
 * hash, restart), for another place that approves a plugin. And `APP_DESKTOP_BRIDGE`, where a desktop app hands the page a pack
 * opened or dropped on it.
 */
export { UiSlot, UiFill, useUiSlot, UiRenderers, RendererPropsProvider, type UiSlotProps, type UiFillProps, type UiRenderersProps, type UiSlotFill } from "./ui-slot";
export { provideHostLibraries } from "./host-libraries";
export { PluginSettingsPage, SettingsStatus, useAppSettings, useDiscoveredPlugins, type PluginSettingsPageProps, type SettingsStatusProps, type AppSettings } from "./plugin-settings";
export {
  APP_ADMIN_FLOW,
  APP_ADMIN_SETTINGS_VIEW,
  APP_ADMIN_KEYS_VIEW,
  APP_ADMIN_SAVE,
  APP_ADMIN_RESTART,
  APP_ADMIN_KEYS_PATH,
  keySentTo,
  APP_ADMIN_GUARDED_FLOW,
  APP_PLUGIN_STAGE,
  APP_PLUGIN_PREVIEW,
  APP_PLUGIN_APPLY,
  APP_PLUGIN_ON,
  APP_PLUGIN_OFF,
  APP_PLUGIN_REMOVE,
  APP_PLUGIN_UPLOAD_PATH,
  APP_PLUGIN_EXPORT_PATH,
  APP_START_SECRET_HEADER,
  APP_START_SECRET_PARAM,
  APP_DESKTOP_BRIDGE,
  type DesktopBridge,
  PLUGIN_PACK_EXTENSION,
  PLUGIN_CATEGORIES,
  type PluginCategory,
  type DiscoveredPlugin,
  type PluginStanding,
  type KeysAnswer,
  type ListedKey,
  type SaveAnswer,
  type StagedAnswer,
  type PreviewAnswer,
  type AppliedAnswer,
  type TurnOnAnswer,
} from "../admin/contract";
export { UiFillArea } from "./ui-fill-area";
export { withStartSecret, readStartSecret } from "./start-secret";
export {
  PluginManager,
  PluginApproval,
  usePluginChanges,
  type PluginManagerProps,
  type PluginApprovalProps,
  type PluginChange,
  type PluginChangeFile,
  type PluginDraftShown,
  type PluginStageSource,
  type PluginChangeSteps,
  type PluginInstallSource,
  type PluginApproveOutcome,
} from "./plugin-manager";
export { signInMeta } from "../sign-in-meta";
