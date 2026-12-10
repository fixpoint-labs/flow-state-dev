/**
 * The page's import of one built fill, by the address the view lists,
 * read against the page's base URL. Its own module so a test stands it in.
 */
export function importFill(url: string): Promise<Record<string, unknown>> {
  return import(/* @vite-ignore */ /* webpackIgnore: true */ new URL(url.replace(/^\//, ""), document.baseURI).href) as Promise<Record<string, unknown>>;
}
