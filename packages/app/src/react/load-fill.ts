/**
 * The page's import of one built fill, by the address the view lists. Its own
 * module so a test stands it in.
 */

/**
 * `url` as the page fetches it: read against `base` as a link would be, so the
 * view's origin-rooted address stays origin-rooted on a page at a nested route.
 */
export function fillHref(url: string, base: string): string {
  return new URL(url, base).href;
}

/** Import the fill at `url`. */
export function importFill(url: string): Promise<Record<string, unknown>> {
  return import(/* @vite-ignore */ /* webpackIgnore: true */ fillHref(url, document.baseURI)) as Promise<Record<string, unknown>>;
}
