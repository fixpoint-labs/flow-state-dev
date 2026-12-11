/**
 * `@flow-state-dev/app/react` — the page's half of UI slots: `UiSlot` draws a
 * slot's fills, `useUiSlot` reads them for a page that lays them out itself,
 * `UiRenderers` turns the renderers slot into the registry `FlowProvider`
 * takes, and `provideHostLibraries` adds a `@flow-state-dev/*` package to the
 * libraries the page supplies its fills.
 */
export { UiSlot, useUiSlot, UiRenderers, type UiSlotProps, type UiRenderersProps, type UiSlotFill } from "./ui-slot";
export { provideHostLibraries } from "./host-libraries";
