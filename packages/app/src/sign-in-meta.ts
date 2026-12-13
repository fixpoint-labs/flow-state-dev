/**
 * The `<meta>` name the app host writes on every page `start` serves behind its sign-in. A leaf with
 * no imports, so the page (`@flow-state-dev/app/react`) and the host (`@flow-state-dev/app/host`)
 * share one name without the page bundling the host.
 */

/**
 * The `<meta>` name (`<app>-sign-in`) on every page `start` serves with the sign-in on, so a page can
 * tell it is signed in and offer Sign out (`POST /sign-out`). Not a secret: it says only that the
 * sign-in is on.
 */
export function signInMeta(app: string): string {
  return `${app}-sign-in`;
}
