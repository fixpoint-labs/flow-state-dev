/**
 * The operator credential the DevTool page sends to one app.
 *
 * With no sign-in, an app served behind an operator credential (Teammates)
 * refuses every call that doesn't carry it, and the proxy adds nothing. The
 * DevTool page gets it the way the app's own pages do: after the `#` of the
 * address it was opened with (the DevTool button hands over the copy the app's
 * tab kept, `button.mjs`). It is kept for this tab only, per app, so a reload
 * still has it and a switch to another app never sends it there.
 */
/**
 * Where an app's pages keep the operator credential for their tab (`TAB_CREDENTIAL_KEY` in
 * `packages/devtool/src/react/config.ts`), and the `#` key a link hands it over in
 * (`OPERATOR_CREDENTIAL_FRAGMENT` in `@flow-state-dev/core/types`). The test pins both to their source.
 */
export const TAB_CREDENTIAL_KEY = "fsd.devtool.operatorCredential";
export const CREDENTIAL_FRAGMENT = "fsd-token";

const KEY_PREFIX = "fsd.super.operatorCredential.";

/**
 * Takes the credential out of the address the page was opened with: kept for
 * `appId` in this tab, and removed from the address bar. Nothing without an
 * app to keep it for.
 *
 * @param {string | null} appId  The `?app=` the page was opened with.
 * @param {Window} [win]
 */
export function takeLinkedCredential(appId, win = window) {
  const fragment = new URLSearchParams(win.location.hash.replace(/^#/, ""));
  const linked = fragment.get(CREDENTIAL_FRAGMENT)?.trim();
  if (!linked) return;
  if (appId !== null) {
    try {
      win.sessionStorage.setItem(KEY_PREFIX + appId, linked);
    } catch {
      // A tab that can't keep it opens the app without it.
    }
  }
  fragment.delete(CREDENTIAL_FRAGMENT);
  const rest = fragment.toString();
  win.history.replaceState(win.history.state, "", `${win.location.pathname}${win.location.search}${rest ? `#${rest}` : ""}`);
}

/**
 * The credential this tab keeps for `appId`, if any.
 *
 * @param {string} appId
 * @param {Window} [win]
 * @returns {string | undefined}
 */
export function keptCredential(appId, win = window) {
  try {
    return win.sessionStorage.getItem(KEY_PREFIX + appId) ?? undefined;
  } catch {
    return undefined;
  }
}
