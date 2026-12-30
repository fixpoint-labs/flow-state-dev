/**
 * The start secret `start` reports with `ready` rides only on requests to that page's own origin,
 * added in the main process's request filter. The page never reads it, so a script in the page can
 * use it only against its own server, as in a browser tab `start` opened; no other origin gets it.
 */
import { APP_START_SECRET_HEADER } from "@flow-state-dev/app/react";

/** The header the app kit's guarded actions and routes read the secret from. */
export const START_SECRET_HEADER = APP_START_SECRET_HEADER;

/** The page the secret belongs to, and the secret; `undefined` while no page is ready. */
export interface GrantedSecret {
  readonly origin: string;
  readonly secret: string;
}

/**
 * `headers` for a request to `url`: with the secret when `url` is on the granted origin (scheme,
 * host and port alike), and with any copy of the header removed otherwise.
 */
export function withStartSecretHeader(url: string, headers: Readonly<Record<string, string>>, granted: GrantedSecret | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) if (name.toLowerCase() !== START_SECRET_HEADER) out[name] = value;
  let origin: string | undefined;
  try {
    origin = new URL(url).origin;
  } catch {
    origin = undefined;
  }
  if (granted !== undefined && origin === granted.origin) out[START_SECRET_HEADER] = granted.secret;
  return out;
}
