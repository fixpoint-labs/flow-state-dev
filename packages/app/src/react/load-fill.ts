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

/** Each stylesheet's load, by address: one link per address, however often its fill is loaded again. */
const stylesheets = new Map<string, Promise<void>>();

/**
 * Link the stylesheet at `url` into the page's head, once: asked again, it
 * reuses that link, so a fill loaded again never adds a later link that
 * reorders the cascade. Settles once it has loaded, so the fill it styles
 * never draws unstyled; rejects naming `url` when it doesn't load, and then
 * drops the link so a later request links it afresh.
 */
export function loadFillStylesheet(url: string): Promise<void> {
  let loading = stylesheets.get(url);
  if (loading === undefined) {
    loading = new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = fillHref(url, document.baseURI);
      link.addEventListener("load", () => resolve(), { once: true });
      link.addEventListener(
        "error",
        () => {
          stylesheets.delete(url);
          link.remove();
          reject(new Error(`The stylesheet ${url} didn't load.`));
        },
        { once: true },
      );
      document.head.append(link);
    });
    stylesheets.set(url, loading);
  }
  return loading;
}
