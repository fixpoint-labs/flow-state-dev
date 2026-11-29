/**
 * Which principal a request record belongs to, and the id a caller gets when
 * the one it supplied is already someone else's.
 *
 * A request id is an address, not an ownership. Callers may choose their own
 * (`body.requestId` on an action call) so a retry reaches the same request,
 * and the id is never secret: it comes back in the `x-request-id` header and
 * the 202 body, and travels in URLs and logs. So an id alone must never let
 * one user's dispatch write, adopt or re-parent another user's record.
 *
 * `record-owner.ts` answers the other owner question, which flow instance a
 * record belongs to. Both must agree before a dispatch touches a record.
 *
 * Two surfaces, two contracts, on purpose. The HTTP action route is where a
 * caller's own id arrives, so it remaps (`resolveCallerRequestId`): reusing
 * another principal's id gets the caller its own request. Below it,
 * `host.dispatch`, `runAction` and the execution context never remap: they
 * refuse a record another principal holds with `RequestOwnerMismatchError`
 * (`claimRequestRecord`). A remap there would hand a server-side caller an id
 * it did not ask for; a refusal is the answer every other entry point and
 * every race gets. An HTTP caller succeeding where a direct dispatch is
 * refused is this contract, not a gap in it.
 *
 * A record written before organizations were stamped is no one's
 * (`assertRequestOwner`): its owner keeps the id at the HTTP route, so the
 * claim below can tell them it needs migrating, and it is never given an
 * organization from elsewhere.
 */
import { createHash } from "node:crypto";
import type { FlowInstance } from "@flow-state-dev/core/types";
import type { ActiveRequestEntry, RequestRecord, StoreRegistry } from "../stores/types";
import { resolveRequestIncarnation, tenantMatches } from "../stores/scope-keys";
import { FlowInstanceBindingMismatchError, RequestOwnerMismatchError } from "./binding-errors";
import { isOrgAttributed, UnattributedOrgError } from "./org-attribution";
import { principalOwns, type OwnedIdentity, type Principal } from "./principal";
import { foreignRecordRefusal, ownsRecord } from "./record-owner";

/** Who a request id is resolved for: the identity half of the run's principal. */
type RequestCaller = Pick<Principal, "userId" | "orgId" | "tenantId">;

/** Who a record is checked against: a principal, or the record a dispatch writes for one. */
type OwnerCaller = Parameters<typeof principalOwns>[1];

// BR-14.
/**
 * Whether `record` is `caller`'s own record from before organizations were
 * stamped: no organization, the same user and the same tenant. Nothing says
 * which organization it was written in (its session's id may have been
 * deleted and taken again, in another one), so it is refused, never owned.
 */
function isOwnUnattributed(record: OwnedIdentity, caller: OwnerCaller): boolean {
  return (
    !isOrgAttributed(record) &&
    record.userId === caller.userId &&
    tenantMatches(record.tenantId ?? undefined, caller.tenantId)
  );
}

// BR-14.
/**
 * Refuse a dispatch the request record or in-flight entry under `requestId`
 * does not belong to. The caller's own record passes (`principalOwns`). Their
 * own record from before organizations throws `UnattributedOrgError`, the
 * `migration-required` refusal every other door gives its owner; anyone
 * else's throws `RequestOwnerMismatchError`. Nothing is written either way.
 */
export function assertRequestOwner(record: OwnedIdentity, caller: OwnerCaller, requestId: string): void {
  if (principalOwns(record, caller)) return;
  if (isOwnUnattributed(record, caller)) throw new UnattributedOrgError("reusing this request id");
  throw new RequestOwnerMismatchError(requestId);
}

/**
 * The request id `principal` gets for a `suppliedId` another principal holds.
 * Deterministic, so the caller's own retries under the same supplied id reach
 * the same request, and distinct per principal, so two callers reusing one id
 * never meet.
 */
function principalRequestId(suppliedId: string, principal: RequestCaller): string {
  const digest = createHash("sha256")
    .update([principal.tenantId ?? "", principal.orgId ?? "", principal.userId, suppliedId].join("\u0000"))
    .digest("hex")
    .slice(0, 32);
  return `req_${digest}`;
}

/**
 * Resolve a caller-supplied request id to the id its dispatch runs under.
 *
 * Unchanged when nothing holds the id, or when `principal` already does (a
 * retry), or holds it in a record from before organizations (refused at the
 * claim as needing migration, never remapped around). When another
 * principal's record or in-flight entry holds it, the caller gets its own
 * request under {@link principalRequestId} instead; the
 * other principal's record is never read further or touched. A race that
 * creates a foreign record after this read is refused at the write by the
 * owner fences in the host and the execution context, never overwritten.
 */
export async function resolveCallerRequestId(
  stores: Pick<StoreRegistry, "request" | "activeRequests">,
  suppliedId: string,
  principal: RequestCaller
): Promise<string> {
  const [record, active] = await Promise.all([
    stores.request.get(suppliedId),
    stores.activeRequests.get(suppliedId)
  ]);
  const holder: RequestRecord | ActiveRequestEntry | undefined = record ?? active;
  if (holder === undefined || principalOwns(holder, principal) || isOwnUnattributed(holder, principal)) {
    return suppliedId;
  }
  return principalRequestId(suppliedId, principal);
}

/**
 * Write `record` create-if-absent, or take it over only from its own flow
 * instance and principal. The one claim every writer of a fresh request
 * record makes: the host's enqueue-time stub, `runAction` before it registers
 * or acknowledges anything, and the execution context's create race.
 *
 * A lost race against the same owner (a retry reusing its id) keeps the
 * last-write-wins hand-off it always was, except for the holder's
 * `incarnation`: that is the request's identity, stamped once, so the
 * hand-off writes the holder's value rather than its own. A legacy holder's
 * derived value is written out, since the hand-off also replaces the
 * `createdAt` it was derived from. A record another flow instance owns throws
 * `FlowInstanceBindingMismatchError`; one another principal owns, or the
 * caller's own from before organizations, throws as `assertRequestOwner`
 * says. Either way nothing is written.
 *
 * @returns The record as written, whose `incarnation` is the one the store
 * kept. A caller that goes on to run the request uses this, never `record`.
 */
export async function claimRequestRecord<T extends RequestRecord>(
  stores: Pick<StoreRegistry, "request">,
  flow: FlowInstance,
  record: T
): Promise<T> {
  const created = await stores.request.set(record.id, record, "absent");
  if (created.ok) return record;
  const holder = created.conflict.currentValue;
  if (holder === undefined || !ownsRecord(flow, holder)) {
    const refusal = holder === undefined ? undefined : foreignRecordRefusal(flow, holder);
    throw new FlowInstanceBindingMismatchError(
      "request",
      record.id,
      flow.id,
      refusal === undefined
        ? "a request with this id exists and could not be read back"
        : `a request with this id: ${refusal.detail}`,
      refusal?.reason
    );
  }
  assertRequestOwner(holder, record, record.id);
  const claimed: T = { ...record, incarnation: resolveRequestIncarnation(holder) };
  await stores.request.set(record.id, claimed, "any");
  return claimed;
}
