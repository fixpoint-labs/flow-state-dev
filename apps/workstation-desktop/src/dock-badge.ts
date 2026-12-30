/**
 * The Dock icon's badge: how many workstation have something for you, read off the page's title.
 * The page already counts them there for a browser tab, `(2) Workstation` (`titleFor` in
 * Workstation's `lib/attention.ts`), so the window needs no channel of its own and the badge and the
 * title never disagree. Any other title, the app's own pages' included, is no badge.
 */

/** The count a page title carries, `(N) …`, or 0 when it carries none. */
export function badgeCount(title: string): number {
  const count = /^\((\d+)\) /.exec(title)?.[1];
  return count === undefined ? 0 : Number(count);
}
