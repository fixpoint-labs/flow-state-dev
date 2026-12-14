// FIX-3227 (open 2, decided): the page's half of the start secret.
/**
 * The start secret on the page: `start` opens the page with it as the
 * {@link APP_START_SECRET_PARAM} address parameter. {@link withStartSecret}
 * reads it there once, keeps it in `sessionStorage` (this tab's session, never
 * `localStorage`), takes it off the visible address, and wraps the client's
 * fetch so every request to the admin flows and their routes, on this page's
 * own origin, carries it as {@link APP_START_SECRET_HEADER}. Transport only:
 * the page hands the wrapped fetch to the one client its hooks share.
 */
import type { ClientFetch } from "@flow-state-dev/client";
import { APP_ADMIN_FLOW, APP_START_SECRET_HEADER, APP_START_SECRET_PARAM } from "../admin/contract";

/** Where the tab keeps the secret for its session. */
const SESSION_KEY = "fsd-start-secret";

/**
 * The start secret this tab holds: taken from the address when it carries one (kept for the
 * session, and removed from the address bar), else the one the session kept; `undefined` when
 * neither has one, or outside a browser.
 */
export function readStartSecret(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const address = new URL(window.location.href);
  const given = address.searchParams.get(APP_START_SECRET_PARAM);
  if (given !== null && given !== "") {
    try {
      window.sessionStorage.setItem(SESSION_KEY, given);
    } catch {
      // A tab that keeps no session storage still sends the secret for as long as this page lives.
    }
    address.searchParams.delete(APP_START_SECRET_PARAM);
    window.history.replaceState(window.history.state, "", address.href);
    return given;
  }
  try {
    return window.sessionStorage.getItem(SESSION_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * `fetcher` (default the browser's `fetch`), sending the tab's start secret ({@link readStartSecret},
 * read once, now) on every request to an admin flow or route (an address with a segment that is
 * `app-admin` or starts `app-admin-`) on this page's origin, and on no other. Pass it as the
 * client's `fetcher`, outermost, so every admin hook's request carries it.
 */
export function withStartSecret(fetcher?: ClientFetch): ClientFetch {
  const secret = readStartSecret();
  const send: ClientFetch = fetcher ?? ((input, init) => fetch(input, init));
  if (secret === undefined) return send;
  return (input, init) => {
    if (!addressesAdmin(input)) return send(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(APP_START_SECRET_HEADER, secret);
    return send(input, { ...init, headers });
  };
}

/** Whether `input` is a request to an admin flow or route on this page's own origin. */
function addressesAdmin(input: RequestInfo | URL): boolean {
  const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) return false;
  return url.pathname.split("/").some((segment) => segment === APP_ADMIN_FLOW || segment.startsWith(`${APP_ADMIN_FLOW}-`));
}
