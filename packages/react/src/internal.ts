/**
 * `@flow-state-dev/react/internal`: seams the framework's own packages share,
 * such as the DevTool's read fence, Shift Manager's suspension reduction, the
 * renderer registry `@flow-state-dev/app/react`'s `UiRenderers` builds from
 * the renderers slot, and the words a failed read is shown in.
 * Not a public API, and no app should import it: an app reads through the
 * documented hooks.
 *
 * @internal
 */
export { useReadFence, type ReadFence } from "./hooks/useReadFence";
export { deriveSuspensions } from "./hooks/useSuspensions";
// FIX-2627: what workforce's components (`@flow-state-dev/workforce/react`) read through.
export { useClient } from "./internal/useClient";
export { useFencedRead, type ReadDriver } from "./internal/useFencedRead";
// FIX-2775: the one rule for a failed read's words, so a write's refusal reads as `useView`'s and `useResource`'s `failure` does.
export { failureOf, type ViewReadFailure } from "./internal/readFailure";
// FIX-3178: the app kit's `UiRenderers` puts an app's own renderers over the renderers slot's, as a nested provider
// would, and sets them over its parent provider without a client cache of its own.
export { mergeRenderers, RenderersProvider } from "./context/FlowContext";
// FIX-3178: the registry's keys by shape, for the app kit's renderers slot, kept complete against `RendererRegistry`.
export { CLASS_KEYS, MAP_KEYS } from "./registry/block-renderers";
// FIX-3180: the one schema field renderer, which the app kit's plugin settings page draws its fields with.
export { renderSchemaField, type SchemaFieldOptions } from "./components/schemaField";
