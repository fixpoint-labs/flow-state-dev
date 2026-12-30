/**
 * Opening the plugin's main screen from any of its other screens: its page where Teammates has
 * pages, else its sheet. Copied from the plugin kit; the same bytes in every plugin.
 */

/** What a sheet, a panel tab, a reply button, a page or a sidebar may be handed. Each may be missing. */
export type MainScreenLinks = {
  readonly openPage?: (key: string, item?: string) => void;
  readonly openSheet?: (key: string, item?: string) => void;
};

/** Opens the main screen of the plugin `slug` on `item`, or `undefined` when nothing here can: then leave the button out. */
export function mainScreenOpener({ openPage, openSheet }: MainScreenLinks, slug: string): ((item?: string) => void) | undefined {
  if (openPage !== undefined) return (item) => openPage(slug, item);
  if (openSheet !== undefined) return (item) => openSheet(`${slug}/main`, item);
  return undefined;
}
