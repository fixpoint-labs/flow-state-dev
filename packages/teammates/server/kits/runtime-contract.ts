/**
 * The contract between a kit's built screens and the page: the page sets
 * `globalThis[KIT_RUNTIME_GLOBAL]` to an object keyed by module name before it loads any kit's
 * screens, and the build (`screens.ts`) turns each of these imports into a read of it; a kit's
 * views are read by {@link kitViewRef}. A leaf, so the server and the page share it.
 */

import { viewRef, type ViewRef } from "@flow-state-dev/client";

/** The global the page puts its modules on for kits' screens. */
export const KIT_RUNTIME_GLOBAL = "__TEAMMATES_KIT_RUNTIME__";

/** The bare imports a kit's screens may make. */
export const KIT_RUNTIME_MODULES = ["react", "react/jsx-runtime", "react-dom", "@flow-state-dev/teammates/ui"] as const;

/** A module a kit's screens may import. */
export type KitRuntimeModule = (typeof KIT_RUNTIME_MODULES)[number];

/** The ref `useKitView` reads the view `view` of the flow `flow` through. */
export const kitViewRef = (flow: string, view: string): ViewRef => viewRef(flow, view);
