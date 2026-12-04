/**
 * Resume endpoint handler for durable action suspension resolution.
 */
import { Validator } from "@cfworker/json-schema";
import type { Schema } from "@cfworker/json-schema";
import type { ResumeAction } from "@flow-state-dev/core/types";
import type { FlowRegistry } from "../registry/flow-registry";
import { ownsRecord } from "../context/record-owner";
import { namesSession } from "../context/record-session";
import type { StoreRegistry } from "../stores/types";
import type { InboundTransportHost, ResolvedPrincipal } from "../transports/types";
import type { DurabilityProvider } from "../durability/types";
import { isRequestPublicReentryAllowed } from "./public-reentry";
import { isWaitGate } from "@flow-state-dev/core/internal";
import { expireUnderLease, resumeUnderLease } from "../durability/resume-under-lease";
import {
  callerReachesRequest,
  unattributedRequestResponse,
  jsonResponse,
  parseJsonBody,
  getString,
  legacySessionlessResponse,
  SSE_HEADERS,
  unknownRequestResponse
} from "./route-utils";
import type { ParsedFlowRoute } from "./parseFlowRoute";

/** The resolution actions the resume endpoint accepts on the wire. */
export const RESUME_ACTIONS: readonly ResumeAction[] = ["approve", "reject", "submit", "skip"];

/** Narrow an arbitrary string to a known resume action. */
export function isResumeAction(value: string | undefined): value is ResumeAction {
  return value !== undefined && (RESUME_ACTIONS as readonly string[]).includes(value);
}

/**
 * The 409 for an action outside the suspension's permitted set (`allow`), or
 * for a record stored without `allow`, which older versions wrote and which is
 * not resolved; `undefined` when the action is permitted. The set is the
 * suspension's contract, not a malformed request, hence a 409.
 */
export function actionRefusal(
  suspension: { readonly allow?: readonly ResumeAction[] },
  suspensionId: string,
  action: ResumeAction
): Response | undefined {
  const allowed = suspension.allow;
  if (allowed === undefined) {
    return jsonResponse(409, {
      error: `Suspension "${suspensionId}" was stored without \`allow\` by an older version and can't be resolved`
    });
  }
  if (allowed.includes(action)) return undefined;
  return jsonResponse(409, {
    error: `Action "${action}" not permitted for this suspension (allowed: ${allowed.join(", ")})`
  });
}

/**
 * Validate a resume `data` payload against the suspension's persisted JSON
 * Schema. Returns `null` when valid (or when there is no schema to check
 * against); otherwise a path-keyed error map (JSON-pointer field → message)
 * mirroring rjsf's `extraErrors` shape so a client can pin each error to its
 * field. Only `submit`/`approve` carry a payload — `skip`/`reject` skip this.
 */
export function validateResumePayload(
  schema: Record<string, unknown> | undefined,
  data: unknown
): Record<string, string> | null {
  if (schema === undefined) return null;
  // Match the draft `zod-to-json-schema` emits (draft-07), and disable
  // short-circuiting so every failing field is reported, not just the first.
  const validator = new Validator(schema as Schema, "7", false);
  let result: ReturnType<Validator["validate"]>;
  try {
    result = validator.validate(data);
  } catch {
    // The validator throws on an unsupported instance (e.g. `undefined` when a
    // `submit` carries no `data`) or an unresolved `$ref`. Treat any such throw
    // as a validation failure, not a 500 — the payload did not satisfy the
    // schema. Keyed at the root since there is no per-field location.
    return { "": "Resume payload does not satisfy the suspension's resumeSchema" };
  }
  if (result.valid) return null;
  const errors: Record<string, string> = {};
  for (const unit of result.errors) {
    // `instanceLocation` is a JSON pointer ("" for the root, "/field" for a
    // property). Strip the leading slash for a bare field key; keep "" → "".
    const key = unit.instanceLocation.replace(/^\//, "");
    // Keep the first error per field — the most specific keyword failure.
    if (errors[key] === undefined) errors[key] = unit.error;
  }
  return errors;
}

type ResumeRouteContext = {
  host: InboundTransportHost;
  registry: FlowRegistry;
  stores: StoreRegistry;
  durabilityProvider?: DurabilityProvider;
  // FIX-999.
  /**
   * The host's `publicReentrySources`, read straight off the runtime
   * config like `durabilityProvider` above. Absent → only the built-in sources
   * are re-enterable.
   */
  publicReentrySources?: readonly string[];
  // FIX-682.
  /** Caller's tenant, extracted as every other request route does. */
  tenantId?: string;
  /** The authenticated caller, when route-level authentication is active. */
  principal?: ResolvedPrincipal;
};

export async function handleResumeSuspension(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "resume_suspension" }>,
  ctx: ResumeRouteContext
): Promise<Response> {
  const flow = ctx.registry.get(route.flowKind);
  if (flow === undefined) {
    return jsonResponse(404, { error: `Unknown flow "${route.flowKind}"` });
  }

  const originalRequest = await ctx.stores.request.get(route.requestId);
  // Not found and owned by another instance answer the same way: the record
  // is not this address's to resume, and its existence is not disclosed.
  if (
    originalRequest === undefined ||
    !ownsRecord(flow, originalRequest) ||
    !callerReachesRequest(originalRequest, ctx.tenantId, ctx.principal)
  ) {
    return unknownRequestResponse(route.requestId);
  }
  const unattributed = unattributedRequestResponse(originalRequest);
  if (unattributed !== undefined) return unattributed;

  // Only a caller-facing source may be resumed here: resuming re-enters the
  // handler with caller-supplied gate data. Shares the allow-list with the
  // retry/continue routes (FIX-999) and runs before anything else can act on the
  // record, returning the same not-found shape as a missing record so a refused
  // request is indistinguishable from one that does not exist.
  if (!isRequestPublicReentryAllowed(originalRequest, ctx.publicReentrySources)) {
    return unknownRequestResponse(route.requestId);
  }

  const provider = ctx.durabilityProvider;
  if (provider === undefined) {
    return jsonResponse(400, {
      error: "No DurabilityProvider configured. Resume requires durable execution."
    });
  }

  const body = await parseJsonBody(request);
  const suspensionId = getString(body.suspensionId);
  const action = getString(body.action);
  const resumeData = body.data;

  if (suspensionId === undefined) {
    return jsonResponse(400, { error: "Missing required field: suspensionId" });
  }

  // Distinguish a missing field from a wrong value (mirrors suspensionId above),
  // so an absent `action` reads as "missing" rather than "invalid value".
  if (action === undefined) {
    return jsonResponse(400, { error: "Missing required field: action" });
  }

  if (!isResumeAction(action)) {
    return jsonResponse(400, {
      error: `Field "action" must be one of ${RESUME_ACTIONS.join(", ")}`
    });
  }

  if (originalRequest.status !== "suspended") {
    return jsonResponse(409, {
      error: `Request is "${originalRequest.status}", not "suspended"`
    });
  }

  // A request recorded with no session is history: it is stopped, never
  // resumed. Refused before its gate is touched, so the gate stays pending.
  if (!namesSession(originalRequest)) return legacySessionlessResponse("resuming this request");

  const suspension = await provider.loadSuspension(route.requestId, suspensionId);
  // A wait gate is never resumed from here, whatever source the waiting turn
  // arrived on: its answer is the waited-on task's ending, and only the waiting turn's
  // own conversation (`RequestHost.resumeWait`) delivers it. Answered exactly as a missing gate, so a caller cannot tell the two
  // apart, and cannot hand the turn a forged answer.
  if (suspension === null || isWaitGate(suspension)) {
    return jsonResponse(404, {
      error: `Suspension "${suspensionId}" not found`
    });
  }
  if (suspension.status !== "pending") {
    return jsonResponse(409, {
      error: `Suspension "${suspensionId}" has already been resolved (status: "${suspension.status}")`
    });
  }

  // Enforce expiry at the endpoint, not just in the sweeper, and BEFORE the
  // allow/payload guards — otherwise an expired gate could be held pending
  // indefinitely by a client sending disallowed actions or invalid payloads
  // (each short-circuiting before this check). The sweeper flips pending ->
  // expired only every sweepIntervalMs (and only when retention is configured),
  // so without this an expired gate stays approvable between ticks — or forever
  // if retention is off. Mark it expired now and reject. Fenced like every
  // expiry write: the gate read above may be stale, and another caller's
  // accepted resume, written under the turn's lease, must not be overwritten
  // with `expired` (the sweep would then re-drive it as a rejection).
  if (suspension.expiresAt != null && suspension.expiresAt <= Date.now()) {
    await expireUnderLease(provider, suspension);
    return jsonResponse(410, {
      error: `Suspension "${suspensionId}" expired at ${suspension.expiresAt}`
    });
  }

  const refused = actionRefusal(suspension, suspensionId, action);
  if (refused !== undefined) return refused;

  // Validate the submitted payload against the persisted resumeSchema before any
  // state transition, so an invalid submission is a clean 400 and the suspension
  // stays pending. A `submit` always carries the typed answer, so it is always
  // validated (a missing required payload is a 400). An `approve` is binary and
  // its payload is optional metadata, so validate it only when the resumer
  // actually sent data — a bare approve against a schema with an optional field
  // must still resolve. `skip`/`reject` carry no payload.
  const shouldValidate =
    action === "submit" || (action === "approve" && resumeData !== undefined);
  if (shouldValidate) {
    const validationErrors = validateResumePayload(suspension.resumeSchema, resumeData);
    if (validationErrors !== null) {
      return jsonResponse(400, {
        error: "Resume payload failed validation against the suspension's resumeSchema",
        validationErrors
      });
    }
  }

  // Who resumed is the signed-in caller, never a field of the body (BP-031).
  const resumedBy = ctx.principal?.userId ?? originalRequest.userId;

  // Lease, resolve, continue the SAME request (FIX-811), and revert if setup
  // fails before the run starts: the path every resume shares. Reverting is
  // only safe because nothing that runs after the run starts can reach the
  // revert; see `resumeUnderLease` and FIX-1095.
  const resumed = await resumeUnderLease(
    { provider, continueRequest: (options) => ctx.host.continueRequest(options) },
    {
      requestId: route.requestId,
      holder: "resume",
      admit: async () => ({ suspension }),
      action,
      data: resumeData,
      resumedBy
    }
  );

  if (!resumed.ok) {
    if ("busy" in resumed) {
      return jsonResponse(409, {
        error: "Concurrent resume in progress. Try again later."
      });
    }
    // `admit` above never refuses, so a refusal here is a broken invariant,
    // not a caller's mistake.
    return jsonResponse(500, { error: "Resume refused unexpectedly." });
  }

  const handle = resumed.handle;
  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("text/event-stream") && handle.liveStream !== null) {
    return new Response(handle.liveStream.readable, {
      status: 200,
      headers: {
        ...SSE_HEADERS,
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
        "x-request-id": handle.requestId
      }
    });
  }

  // Nobody reads the live stream past a 202 (the caller follows the
  // request through its GET stream): close it so it fills no further.
  handle.liveStream?.close();
  return jsonResponse(202, {
    requestId: route.requestId
  });
}
