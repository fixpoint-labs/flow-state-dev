/**
 * The guard for an adapter route that sets or clears a secret (a key, a token) and so must not
 * be written from another site, by someone the host doesn't sign in, or by a no-preflight form
 * post. An adapter's dedicated route answers before the router's own refusals, so it makes them
 * itself, through this one function.
 */
import { isJsonMediaType } from "@flow-state-dev/contracts/helpers";
import type { PrincipalResolutionContext } from "@flow-state-dev/core/types";
import type { Principal } from "../context/principal";
import { jsonResponse } from "../routes/route-utils";
import { PrincipalResolutionError } from "./errors";
import type { InboundTransportHost } from "./types";

/** What {@link guardSecretRoute} checks, and the words each refusal says. */
export interface SecretRouteGuard {
  /** The adapter's source, stamped on the principal lookup. */
  readonly source: PrincipalResolutionContext["source"];
  /** The envelope the host's resolver reads: the flow and the action the route stands for. */
  readonly envelope: PrincipalResolutionContext["envelope"];
  /** Refuse a request a browser marks `sec-fetch-site: cross-site` with 403, saying this. Absent: a read, not refused. */
  readonly crossSite?: string;
  /** Refuse a body that isn't `application/json` with 415, saying this. Absent: the route reads no body. */
  readonly jsonBody?: string;
}

/**
 * Check `request` as `guard` says: from another site (403), then the caller (the host's
 * `resolvePrincipal`; a refusal answers with its own 4xx), then the body's media type (415).
 * Each refusal answers `{ error, message }` as JSON.
 *
 * @returns The caller, or the `Response` that refuses the request.
 * @throws What `resolvePrincipal` throws that isn't a caller refused: a host that can't sign anyone in stays a server error.
 */
export async function guardSecretRoute(host: Pick<InboundTransportHost, "resolvePrincipal">, request: Request, guard: SecretRouteGuard): Promise<Principal | Response> {
  if (guard.crossSite !== undefined && request.headers.get("sec-fetch-site") === "cross-site") {
    return jsonResponse(403, { error: "cross-site", message: guard.crossSite });
  }
  let principal: Principal;
  try {
    principal = await host.resolvePrincipal({ source: guard.source, request, envelope: guard.envelope });
  } catch (error) {
    if (error instanceof PrincipalResolutionError && error.status >= 400 && error.status < 500) {
      return jsonResponse(error.status, { error: "unauthorized", message: error.message });
    }
    throw error;
  }
  if (guard.jsonBody !== undefined && !isJsonMediaType(request.headers.get("content-type"))) {
    return jsonResponse(415, { error: "unsupported-media-type", message: guard.jsonBody });
  }
  return principal;
}
