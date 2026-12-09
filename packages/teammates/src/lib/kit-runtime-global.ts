/**
 * Where a kit's built screens find the page's modules: the page sets
 * `globalThis[KIT_RUNTIME_GLOBAL]` to an object keyed by module name before it loads any kit's
 * screens, and the build (`server/kits/screens.ts`) turns each of these imports into a read of it.
 * A leaf, so the server and the page share it.
 */

/** The global the page puts its modules on for kits' screens. */
export const KIT_RUNTIME_GLOBAL = "__TEAMMATES_KIT_RUNTIME__";

/** The bare imports a kit's screens may make. */
export const KIT_RUNTIME_MODULES = ["react", "react/jsx-runtime", "react-dom", "@flow-state-dev/teammates/ui"] as const;

/** A module a kit's screens may import. */
export type KitRuntimeModule = (typeof KIT_RUNTIME_MODULES)[number];
