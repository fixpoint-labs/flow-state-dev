/**
 * What the host and the page agree on for UI slots: the libraries the page
 * supplies to every fill, the global it puts them on, the view that lists a
 * slot's fills, the shape of each fill it lists and the address a built fill
 * is served from. A leaf that imports only zod (a host library), so the
 * bundler (Node) and `UiSlot` (the page) read the same names.
 */
import { z } from "zod";


/**
 * The libraries the page supplies and a fill never bundles: React, React DOM,
 * the JSX runtime, zod and every `@flow-state-dev/*` package. A fill that
 * bundled its own React would run a second copy, whose hooks read none of the
 * page's providers. Anything else a fill imports bundles into it.
 */
export const HOST_LIBRARIES: readonly string[] = Object.freeze(["react", "react/jsx-runtime", "react-dom", "zod", "@flow-state-dev/*"]);

/** Whether the bare import `specifier` is one of {@link HOST_LIBRARIES}. */
export function isHostLibrary(specifier: string): boolean {
  return HOST_LIBRARIES.some((library) =>
    library.endsWith("/*") ? specifier.startsWith(library.slice(0, -1)) : specifier === library,
  );
}

/**
 * The global the page puts its host libraries on, keyed by module name, before
 * any fill loads. A built fill reads each host library from it.
 */
export const HOST_LIBRARIES_GLOBAL = "__FLOW_STATE_HOST_LIBRARIES__";

/** The flow whose view lists each UI slot's fills. */
export const UI_FILLS_FLOW = "app-ui";
/** The view on {@link UI_FILLS_FLOW} that lists one slot's fills: input `{ slot: "<kit>.<slot>" }`. */
export const UI_FILLS_VIEW = "fills";
/** Where the page fetches a built fill from: `<UI_FILLS_PATH><n>/<file>?v=<hash>`. */
export const UI_FILLS_PATH = "/api/flows/app-ui-fills/";

/** The kit that declares the renderers slot, and the slot's name. */
export const ITEM_RENDERERS_KIT = "item-renderers";
export const ITEM_RENDERERS_SLOT = "renderers";

/**
 * One fill as the view lists it: its slot (`<kit>.<slot>`), its key in the
 * slot, its title and the value's other fields (`uiSlotValueWith`'s), then the address of its built module, carrying the
 * build's hash so a rebuilt fill is never read from a cache, and of the
 * stylesheet it imports when it imports one (`css`, the same hash); or why it
 * didn't build. The view's output schema; {@link ListedUiFill} is its type.
 */
const listedFields = z.record(z.union([z.string(), z.number(), z.boolean()])).optional();
export const listedUiFill = z.union([
  z.object({ slot: z.string(), key: z.string(), title: z.string().optional(), fields: listedFields, url: z.string(), css: z.string().optional() }),
  z.object({ slot: z.string(), key: z.string(), title: z.string().optional(), fields: listedFields, error: z.string() }),
]);

/** One fill as the view lists it: {@link listedUiFill}'s type. */
export type ListedUiFill = Readonly<z.infer<typeof listedUiFill>>;
