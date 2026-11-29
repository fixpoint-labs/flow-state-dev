/**
 * Abort route handler for cancelling in-flight requests.
 */
import type { StoreRegistry } from "../stores/types";
import type { ResolvedPrincipal } from "../transports/types";
import { recordRequestStop } from "../execution/record-request-stop";
import type { SuspendedStopDeps } from "../durability/stop-suspended";
import { callerReachesRequest, jsonResponse, unattributedRequestResponse, unknownRequestResponse } from "./route-utils";
import type { ParsedFlowRoute } from "./parseFlowRoute";

type AbortRouteContext = {
  stores: StoreRegistry;
  // FIX-682.
  /** Caller's tenant, extracted as every other request route does. */
  tenantId?: string;
  /** The authenticated caller, when route-level authentication is active. */
  principal?: ResolvedPrincipal;
  /** How this host stops a parked request; absent without durable execution. */
  parked?: SuspendedStopDeps;
};

// FIX-2377.
/**
 * POST /api/flows/:flowKind/requests/:requestId/abort
 *
 * Records the cancellation durably on the request record and, when the request
 * is running in this process, fires its in-memory AbortController immediately.
 *
 * When it is running somewhere else, the process that owns the run picks the
 * intent up on its next heartbeat tick and fires the same controller there, so
 * a cancel issued anywhere stops a run anywhere. Delivery is bounded by the
 * flow's `heartbeatIntervalMs` and needs a request store shared across
 * processes; with `heartbeatIntervalMs: 0` there is no tick and therefore no
 * delivery to a running request, only the one check each run makes as it
 * starts.
 *
 * Returns 204 when the in-memory controller was fired here, 202 when the
 * intent was recorded for the running process to pick up, 404 if the request
 * doesn't exist or is not the caller's, 409 if it's already terminal. An
 * `interrupted` request no gate holds is ended `aborted` and answers 204: a
 * dead turn nobody will continue is one the caller has stopped.
 */
export async function handleAbortRequest(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "abort_request" }>,
  ctx: AbortRouteContext
): Promise<Response> {
  const { requestId } = route;

  const record = await ctx.stores.request.get(requestId);
  if (record === undefined || !callerReachesRequest(record, ctx.tenantId, ctx.principal)) {
    return unknownRequestResponse(requestId);
  }
  const unattributed = unattributedRequestResponse(record);
  if (unattributed !== undefined) return unattributed;

  const stop = await recordRequestStop(ctx.stores.request, record, ctx.parked);
  switch (stop.kind) {
    case "gone":
      return unknownRequestResponse(requestId);
    case "finished":
      return jsonResponse(409, {
        error: `Request "${requestId}" is already in terminal state "${stop.status}"`
      });
    case "fired":
    case "stopped-parked":
    case "ended":
      return new Response(null, { status: 204 });
    case "already-resolved":
      return jsonResponse(409, {
        error: `Request "${requestId}" was resumed before the stop reached it; stop it again to stop the running turn`
      });
    case "recorded":
      return new Response(null, { status: 202 });
  }
}
