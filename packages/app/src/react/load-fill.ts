/**
 * The page's import of one built fill, by the address the view lists, and the
 * link of the stylesheet it imports. Its own module so a test stands it in.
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

/**
 * Link the stylesheet at `url` into the page's head. Settles once it has
 * loaded, so the fill it styles never draws unstyled; rejects naming `url`
 * when it doesn't load.
 */
export function loadFillStylesheet(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = fillHref(url, document.baseURI);
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => reject(new Error(`The stylesheet ${url} didn't load.`)), { once: true });
    document.head.append(link);
  });
}
