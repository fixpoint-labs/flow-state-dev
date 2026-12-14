/**
 * `@flow-state-dev/app/react` — the page's half of UI slots: `UiSlot` draws a
 * slot's fills, `useUiSlot` reads them for a page that lays them out itself
 * and `UiFill` draws one of them,
 * `UiRenderers` turns the renderers slot into the registry `FlowProvider`
 * takes, and `provideHostLibraries` adds a `@flow-state-dev/*` package to the
 * libraries the page supplies its fills. `PluginSettingsPage` draws one
 * plugin's settings page from its `plugin.json` → `config`, through the app
 * kit's admin flow; `useAppSettings` reads the plugins a Settings screen
 * shows a page for, and `SettingsStatus` whether a change waits for a
 * restart (with the app's own restart, given one) and the last failed start. The admin flow's names and the keys
 * route's address are here too, for a screen that draws its own keys or
 * settings over them, and `signInMeta`, the meta a page served behind the
 * host's sign-in carries, for a screen that offers Sign out.
 */
export { UiSlot, UiFill, useUiSlot, UiRenderers, type UiSlotProps, type UiFillProps, type UiRenderersProps, type UiSlotFill } from "./ui-slot";
export { provideHostLibraries } from "./host-libraries";
export { PluginSettingsPage, SettingsStatus, useAppSettings, type PluginSettingsPageProps, type SettingsStatusProps, type AppSettings } from "./plugin-settings";
export {
  APP_ADMIN_FLOW,
  APP_ADMIN_SETTINGS_VIEW,
  APP_ADMIN_KEYS_VIEW,
  APP_ADMIN_SAVE,
  APP_ADMIN_RESTART,
  APP_ADMIN_KEYS_PATH,
  type KeysAnswer,
  type ListedKey,
  type SaveAnswer,
} from "../admin/contract";
export { signInMeta } from "../sign-in-meta";
