/**
 * `@flow-state-dev/app/kit` — the declarations a kit or a plugin build
 * imports, with no host runtime: `trustedOnly`, the mark on a config field the
 * host acts on with authority (only `./host` reads it); `uiSlotValue`, the
 * value of a UI slot, `uiSlotValueWith`, one with fields of the app's own,
 * and `itemRenderers`, the kit whose UI slot takes item renderers; and the one bundler, `bundleEntry`, with the `HOST_LIBRARIES` it
 * leaves out.
 */
export { trustedOnly } from "../trusted-only";
export { uiSlotValue, uiSlotValueWith, itemRenderers, type UiSlotValue } from "../ui/slot-value";
export { bundleEntry, type BundleEntryResult } from "../ui/bundle-entry";
export { HOST_LIBRARIES } from "../ui/contract";
