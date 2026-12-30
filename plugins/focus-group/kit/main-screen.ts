/**
 * The plugin's main screen: a page in the main content area with a tab on the left rail, where
 * Teammates has them, else the row in the Team section and the sheet it opens. One packed file
 * works on both. Copied from the plugin kit; the same bytes in every plugin.
 */

/** The slots this fills, to spread into the kit's own `requires` entry for `teammates`. */
export const MAIN_SCREEN_SLOTS = {
  pages: "teammates.pages",
  sidebars: "teammates.sidebars",
  sectionItems: "teammates.sectionItems",
  sheets: "teammates.sheets",
} as const;

export interface MainScreen {
  /** The plugin's slug: the page's and the sidebar's key; the sheet's is `<slug>/main`, the row's `workers/<slug>`. */
  readonly slug: string;
  readonly title: string;
  /** The page: absolute path of its component under `ui/`. */
  readonly page: string;
  /** Where Teammates has no pages: the sheet, and the row that opens it. */
  readonly fallback: { readonly sheet: string; readonly row: string };
  /** The tab's icon, one of Teammates' names. */
  readonly icon?: string;
  /** The tab's count: `<flow>/<view>`, a view with no input that answers a number. */
  readonly waiting?: string;
  /** A list beside the page, when finding one record among many needs one. It shares the page's tab. */
  readonly sidebar?: string;
}

/** Whether this Teammates has pages. A version from before them doesn't hand `contributes` a `hasSlot`. */
export function hasPages(input: object): boolean {
  const { hasSlot } = input as { hasSlot?: (slotKey: string) => boolean };
  return hasSlot?.(MAIN_SCREEN_SLOTS.pages) ?? false;
}

/** The fills of the main screen. `input` is what `contributes` was handed. */
export function mainScreen(input: object, screen: MainScreen): Record<string, Record<string, object>> {
  const { slug, title, icon, waiting, page, sidebar, fallback } = screen;
  if (!hasPages(input)) {
    return {
      [MAIN_SCREEN_SLOTS.sectionItems]: { [`workers/${slug}`]: { opens: `${slug}/main`, entry: fallback.row } },
      [MAIN_SCREEN_SLOTS.sheets]: { [`${slug}/main`]: { title, entry: fallback.sheet } },
    };
  }
  const tab = { title, ...(icon === undefined ? {} : { icon }), ...(waiting === undefined ? {} : { waiting }) };
  if (sidebar === undefined) return { [MAIN_SCREEN_SLOTS.pages]: { [slug]: { ...tab, entry: page } } };
  return {
    [MAIN_SCREEN_SLOTS.pages]: { [slug]: { title, ...(icon === undefined ? {} : { icon }), entry: page } },
    [MAIN_SCREEN_SLOTS.sidebars]: { [slug]: { ...tab, opens: slug, entry: sidebar } },
  };
}

/** Several sets of fills as one: two that fill the same slot (your own other sheets, say) are both kept. */
export function fills(...sets: readonly Readonly<Record<string, unknown>>[]): Record<string, unknown> {
  const all: Record<string, unknown> = {};
  for (const set of sets) {
    for (const [slot, given] of Object.entries(set)) {
      const had = all[slot];
      all[slot] = had === undefined ? given : Array.isArray(had) && Array.isArray(given) ? [...had, ...given] : { ...(had as object), ...(given as object) };
    }
  }
  return all;
}
