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
 * restart and the last failed start.
 */
export { UiSlot, UiFill, useUiSlot, UiRenderers, type UiSlotProps, type UiFillProps, type UiRenderersProps, type UiSlotFill } from "./ui-slot";
export { provideHostLibraries } from "./host-libraries";
export { PluginSettingsPage, SettingsStatus, useAppSettings, type PluginSettingsPageProps, type SettingsStatusProps, type AppSettings } from "./plugin-settings";
