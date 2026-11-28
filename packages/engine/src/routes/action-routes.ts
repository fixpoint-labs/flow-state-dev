/**
 * Action execution route handler.
 *
 * Builds an `InboundRequestEnvelope` from an HTTP request and dispatches it
 * through the `InboundTransportHost`. The host owns the `runAction`
 * machinery — this file is the HTTP-specific glue (body parsing, principal
 * resolution context, SSE response shaping) only.
 */
import type { FlowRegistry } from "../registry/flow-registry";
import { SessionCreateRefusedError } from "../context/session-birth";
import type { StoreRegistry } from "../stores/types";
import type { InboundTransportHost } from "../transports/types";
import { OrgRequiredError, PrincipalResolutionError } from "../transports/errors";
import { concurrencyRefusalResponse } from "./concurrency-refusal";
import { generateId } from "../utils/generate-id";
import {
  FlowInstanceBindingMismatchError,
  OrgBindingMismatchError,
  RequestOwnerMismatchError,
  UserBindingMismatchError
} from "../context/binding-errors";
import { resolveCallerRequestId } from "../context/request-principal";
import { UnattributedOrgError } from "../context/org-attribution";
import type { Principal } from "../context/principal";
import type { ResolvedPrincipal } from "@flow-state-dev/core/types";
import { UnknownFlowError } from "../context/instance-pin";
import {
  asObject,
  extractTenantId,
  getString,
  jsonResponse,
  parseJsonBody,
  SSE_HEADERS,
  sessionCreateRefusedResponse,
  unknownSessionResponse
} from "./route-utils";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import type { InternalRouteSeams, RequestContext } from "./http-handlers";
import { claimRequestAttachments } from "./attachment-claim";
import { resolveActionCore } from "../execution/resolve-action-core";
import { asServerResourceSend, DEFAULT_WRITE_FLOW, isWriteSessionId, WRITE_SESSION_PREFIX } from "../resources/default-write-flow";
import { isScheduleSessionId, ScheduleSessionIdError } from "../transports/scheduled/schedule-session-id";
import type { ResourceSend } from "./scope-routes";

type ActionRunInput = {
  flowKind: string;
  actionName: string;
  input: unknown;
  userId: string;
  sessionId: string;
  requestId: string;
  /** Always set — it comes from the resolved principal, which requires one. */
  orgId: string;
  tenantId?: string;
  metadata?: Record<string, unknown>;
  signal?: AbortSignal;
};

type ActionRouteContext = {
  host: InboundTransportHost;
  /** Convenience aliases — same instances the host holds. */
  registry: FlowRegistry;
  stores: StoreRegistry;
  seams: InternalRouteSeams;
  bootstrapMetadata: Record<string, unknown>;
  requestContext: RequestContext;
  // FIX-406 6D.
  /** Header carrying the tenant id; defaults to `x-tenant-id`. */
  tenantIdHeader?: string;
};

// FIX-2624: `resourceSend`.
// FIX-2942.
/** The door's `kind` and `resolvedBy`, kept for the run; the identity is kept only while the seam left the caller as resolved. */
function doorPrincipalFields(
  door: ResolvedPrincipal & Partial<Pick<Principal, "kind" | "resolvedBy">>,
  run: { userId: string; orgId: string }
): Partial<Pick<Principal, "kind" | "resolvedBy">> {
  const same = door.userId === run.userId && door.orgId === run.orgId;
  return {
    ...(door.kind !== undefined ? { kind: door.kind } : {}),
    ...(same && door.resolvedBy !== undefined ? { resolvedBy: door.resolvedBy } : {})
  };
}

/**
 * Run an action. `resourceSend` is a send addressed to a user or org resource
 * (`scope-routes.ts`): the writing flow, the writer's session and the caller,
 * already resolved through the resource's declaring flow.
 */
export async function handleExecuteAction(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "execute_action" }>,
  ctx: ActionRouteContext,
  resourceSend?: ResourceSend
): Promise<Response> {
  const body = await parseJsonBody(request);
  const namedSessionId = resourceSend?.sessionId ?? route.sessionId ?? getString(body.sessionId);
  // Every run names its session, and only the caller knows which
  // conversation it means: a send with none is refused by name, before the
  // flow is looked up, the caller is resolved or anything is written (so it
  // answers the same for every address). The server never makes one up.
  if (namedSessionId === undefined || namedSessionId.length === 0) {
    return jsonResponse(400, {
      error: "session-required",
      message:
        "Name the session this action runs in, in the path or as `sessionId` in the body: " +
        "a session from createSession(), or oneOffSessionId() from @flow-state-dev/core/helpers for a run of its own."
    });
  }
  const sessionId: string = namedSessionId;

  const flowKind = resourceSend?.flowKind ?? route.flowKind;
  const flow = ctx.registry.get(flowKind);
  // The default write flow runs only on a send addressed to a resource.
  if (flow === undefined || (resourceSend === undefined && flow.id === DEFAULT_WRITE_FLOW)) {
    return jsonResponse(404, {
      error: `Unknown flow "${flowKind}"`
    });
  }
  // A write session is the server's to find or make for its writer (FIX-2624):
  // a client that names one could take another writer's.
  if (resourceSend === undefined && isWriteSessionId(sessionId)) {
    return jsonResponse(400, {
      error: "reserved-session-id",
      message: `Session ids starting with "${WRITE_SESSION_PREFIX}" are the server's write sessions; a client can't name one.`
    });
  }
  // FIX-2886: only the scheduled dispatch runs in a schedule session, a
  // resource send included.
  if (isScheduleSessionId(sessionId)) {
    return jsonResponse(400, { error: "reserved-session-id", message: new ScheduleSessionIdError(sessionId).message });
  }
  const metadata = asObject(body.metadata);
  // FIX-406 6D: optional tenant id from a configurable header.
  const tenantId = extractTenantId(request, ctx.tenantIdHeader);

  // Build principal-resolution context. The body is exposed under
  // `metadata.body` so the default body-userId resolver can read it
  // without re-parsing the request.
  let principal;
  try {
    principal = resourceSend?.principal ?? await ctx.host.resolvePrincipal({
      source: "http",
      request,
      envelope: {
        flowKind: flow.id,
        action: route.actionName,
        sessionId,
        metadata: { ...(metadata ?? {}), body },
        input: body.input
      }
    });
  } catch (error) {
    if (error instanceof PrincipalResolutionError) {
      // Preserve the legacy 400 status for missing body.userId so existing
      // tests and clients keep working. Other PrincipalResolutionErrors map
      // to whatever status the resolver chose (typically 401).
      const status =
        error.status === 401 && error.message.includes("userId")
          ? 400
          : error.status;
      return jsonResponse(status, { error: error.message });
    }
    throw error;
  }

  // A caller may choose its own request id, so a retry reaches the same
  // request. The id is an address, not an ownership: one another principal
  // already holds gets this caller its own request instead.
  const suppliedRequestId = getString(body.requestId);
  const requestId =
    suppliedRequestId === undefined
      ? generateId("req")
      : await resolveCallerRequestId(ctx.stores, suppliedRequestId, {
          userId: principal.userId,
          orgId: principal.orgId,
          tenantId
        });

  const actionInput: ActionRunInput = {
    // The address — the instance's exact id — so the host resolves this same
    // instance, not whichever shares its kind.
    flowKind: flow.id,
    actionName: route.actionName,
    input: body.input,
    userId: principal.userId,
    sessionId,
    requestId,
    // Org identity comes from the resolved principal only — never from
    // `body.orgId`, which a caller controls (BP-031). Principal resolution
    // requires one, so this is always present: a verified organization, or
    // `DEFAULT_ORG_ID` for an app that configures no resolver.
    // See `docs/architecture/authentication.md`.
    orgId: principal.orgId,
    tenantId,
    metadata: {
      ...ctx.bootstrapMetadata,
      ...(metadata ?? {})
    }
    // Intentionally no `signal: request.signal`. The HTTP request signal
    // is a wire-level concern (closes the SSE readable on disconnect);
    // propagating it into runAction would tie execution durability to
    // the originating connection and kill the run on a tab refresh,
    // breaking resume-via-GET-stream. Explicit cancellation flows
    // through `runAction`'s registered abort controller (the abort
    // endpoint), not through this signal.
  };

  const actionOverrides =
    (await ctx.seams.enrichActionRunInput?.(actionInput, {
      ...ctx.requestContext,
      body
    })) ?? {};

  const resolvedActionInput: ActionRunInput = {
    ...actionInput,
    ...actionOverrides,
    metadata: {
      ...(actionInput.metadata ?? {}),
      ...(actionOverrides.metadata ?? {})
    }
  };

  const envelope = {
    source: "http" as const,
    flowKind: resolvedActionInput.flowKind,
    action: resolvedActionInput.actionName,
    input: resolvedActionInput.input,
    sessionId: resolvedActionInput.sessionId,
    requestId: resolvedActionInput.requestId,
    orgId: resolvedActionInput.orgId,
    tenantId: resolvedActionInput.tenantId,
    // FIX-2942: the door's principal, carried unchanged. A seam that moves the
    // run to another user or org keeps the kind but not the resolver identity,
    // which named the caller the door resolved.
    principal: {
      userId: resolvedActionInput.userId,
      orgId: resolvedActionInput.orgId,
      ...doorPrincipalFields(principal, resolvedActionInput)
    },
    metadata: resolvedActionInput.metadata,
    signal: resolvedActionInput.signal
  };

  // The files this message names: checked against the limits and the
  // action's user line, then claimed into its session before any block runs
  // (FIX-824, FIX-2517). Handed back if the send is refused before it is
  // admitted. An action this route can't resolve is refused by the dispatch
  // below, as without files.
  const claimed = await claimRequestAttachments(body.attachments, {
    stores: ctx.stores,
    sessionId,
    tenantId,
    uploader: { userId: resolvedActionInput.userId, orgId: resolvedActionInput.orgId },
    takesFiles: resolveActionCore(flow, route.actionName, "http", undefined)?.userMessage !== undefined
  });
  if ("refused" in claimed) return claimed.refused;
  const built = {
    ...envelope,
    ...(claimed.attachments.length > 0 ? { attachments: claimed.attachments } : {})
  };
  // Only the server's own resource send may reach the default write flow or a write session.
  const dispatchEnvelope = resourceSend === undefined ? built : asServerResourceSend(built);
  let admitted = false;
  try {
    try {
      await ctx.host.validateDispatch(dispatchEnvelope);
    } catch (e) {
      if (e instanceof OrgRequiredError) {
        return jsonResponse(400, {
          error: "OrgRequired",
          message: e.message
        });
      }
      if (e instanceof UnknownFlowError) {
        return jsonResponse(404, { error: e.message });
      }
      throw e;
    }

    let handle;
    try {
      handle = ctx.host.dispatch(dispatchEnvelope);
    } catch (error) {
      // A concurrency `reject` refusal arrives through `accepted` below on every
      // backend (the place is taken after the ownership check, FIX-1837). It is
      // still mapped here, the same way, so a refusal thrown from `dispatch`
      // could not fall through to a 500 — see `concurrencyRefusalResponse`.
      const refused = concurrencyRefusalResponse(error, "action");
      if (refused !== undefined) return refused;
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("active stream capacity")) {
        return jsonResponse(503, { error: message });
      }
      if (error instanceof UnknownFlowError) {
        return jsonResponse(404, { error: error.message });
      }
      throw error;
    }

    // Hold the ack until the request is accepted, so a 202 means "discoverable"
    // and a store-write or enqueue failure becomes a failed POST rather than an
    // ack for a request that never runs (FIX-828). What acceptance costs differs
    // by dispatch path — see `InboundDispatchHandle.accepted` — but the ack's meaning
    // does not: in-process now waits for the run's own registration rather than
    // acking a request whose registry write could still fail (FIX-982).
    if (handle.accepted !== undefined) {
      try {
        await handle.accepted;
      } catch (error) {
        // Concurrency `reject`, on any backend: refused at admission with
        // nothing written — see `concurrencyRefusalResponse`.
        const refused = concurrencyRefusalResponse(error, "action");
        if (refused !== undefined) return refused;
        // A session another user or organization owns: refused at admission
        // with nothing written, and answered as the session routes answer it,
        // as an id with no session behind it. Neither the owner, its
        // organization, nor the session's existence reaches the caller.
        if (error instanceof UserBindingMismatchError || error instanceof OrgBindingMismatchError) {
          return unknownSessionResponse(error.sessionId);
        }
        // A session this action would have created, refused by the flow: an
        // action carries no initial state, so a flow whose sessions need some
        // is created through the session-create route instead.
        if (error instanceof SessionCreateRefusedError) return sessionCreateRefusedResponse(error);
        // A request id another principal took between the check above and the
        // dispatch's write. Nothing of theirs was touched, and the same call
        // retried resolves to this caller's own request.
        // The caller's own request from before organizations, under the id
        // they reused: refused as every request route refuses it (BR-14),
        // with nothing run and the record left as it was stored.
        if (error instanceof UnattributedOrgError) {
          return jsonResponse(409, { error: "migration-required", message: error.message });
        }
        if (error instanceof RequestOwnerMismatchError) {
          return jsonResponse(409, {
            error: "request-id-in-use",
            message: `Request "${error.requestId}" cannot be used by this caller`
          });
        }
        // A session or request this instance does not own: refused at admission
        // with nothing written, named by which record, without disclosing who
        // does own it. Deterministic and non-retryable until the caller
        // addresses the owning instance.
        if (error instanceof FlowInstanceBindingMismatchError) {
          return jsonResponse(409, {
            error:
              error.reason === "migration-required"
                ? "migration-required"
                : error.record === "session"
                  ? "wrong-instance-session"
                  : "wrong-instance-request",
            message:
              `${error.record === "session" ? "Session" : "Request"} "${error.recordId}" is not ` +
              `owned by flow instance "${error.addressedFlowId}"`
          });
        }
        const message = error instanceof Error ? error.message : String(error);
        return jsonResponse(500, { error: "DispatchFailed", message });
      }
    }

    // Admitted: the session check passed and the request runs, so its files stay claimed.
    admitted = true;
    // Bookkeeping after the request already runs: a failure here must not answer
    // 500, or a client's retry starts a second run. An unconfirmed send stays
    // pending, which keeps its files in the session all the same.
    try {
      await claimed.confirm();
    } catch (error) {
      console.warn("[flow-state] confirming a send's attachments failed:", error);
    }

    // Inline streaming: when the client sends Accept: text/event-stream, return
    // the SSE stream directly from the POST response. This keeps the action
    // execution and stream delivery on the same function instance — essential
    // for serverless platforms where POST and GET may hit different instances.
    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/event-stream") && handle.liveStream !== null) {
      return new Response(handle.liveStream.readable, {
        status: 200,
        headers: {
          ...SSE_HEADERS,
          // Vercel/Nginx proxy anti-buffering headers — needed here because
          // the Vercel adapter skips heartbeat wrapping for POST responses.
          "cache-control": "no-cache, no-transform",
          "x-accel-buffering": "no",
          "x-request-id": handle.requestId,
          "x-session-id": resolvedActionInput.sessionId ?? ""
        }
      });
    }

    // Nobody reads the live stream past a 202 (the caller follows the
    // request through its GET stream): close it so it fills no further.
    handle.liveStream?.close();
    const accepted = jsonResponse(202, {
      status: "in_progress",
      request: {
        id: handle.requestId,
        flowKind: flow.kind,
        flowId: flow.id,
        actionName: resolvedActionInput.actionName,
        status: "in_progress"
      },
      session:
        resolvedActionInput.sessionId === undefined
          ? undefined
          : {
              id: resolvedActionInput.sessionId
            }
    });
    // The id the request runs under, as the SSE path sends it: a caller whose
    // supplied id was already another principal's reads its own here.
    accepted.headers.set("x-request-id", handle.requestId);
    return accepted;
  } finally {
    if (!admitted) await claimed.release();
  }
}
