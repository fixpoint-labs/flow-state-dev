// FIX-2942; BP-030; BP-031.
/**
 * The one principal a run carries, and the one owner comparison every door
 * applies to it.
 *
 * A principal is set once, at the door: `host.resolvePrincipal` names the user
 * and organization from the caller's credentials and records which resolver
 * answered (`resolvedBy`). Dispatch, sub-flows, owner runs, wakes, schedules
 * and webhooks carry it unchanged; nothing below the door decides who a run is.
 *
 * The owner (user, organization, tenant) is the only access boundary. Nothing
 * on a principal says whether a person or a machine stands behind it: input a
 * stranger wrote enters through its own guarded path (the webhook fence,
 * `fenceNamedReach`), which is where checks on a request's content belong.
 */
import type { ResolvedPrincipal } from "@flow-state-dev/core/types";
import { tenantMatches } from "../stores/scope-keys";

/**
 * The principal a run runs as. Built on core's {@link ResolvedPrincipal}.
 *
 * `resolvedBy` names the resolver that produced it, with the host settings
 * applied to its answer (`requireUser`, `defaultUserId`): a value, so it rides
 * a runner's envelope. Absent on a principal no resolver produced (a
 * schedule's named person, a record stored before the field), and an absent
 * value matches nothing.
 */
export interface Principal extends ResolvedPrincipal {
  readonly tenantId?: string;
  readonly resolvedBy?: string;
}

/** The identity facts an owned record carries: a session, a request record, an in-flight entry. */
export type OwnedIdentity = {
  readonly userId: string;
  readonly orgId?: string | null;
  readonly tenantId?: string | null;
};

/**
 * Whether `record` is `principal`'s: the same user, the same organization and
 * the same tenant, each exact (absent equals only absent). Every principal a
 * door sets names an organization, so a record with none is no one's here,
 * and nothing gives it one from elsewhere: its owner is told it needs
 * migrating (`assertRequestOwner`).
 * The one owner comparison: the session and request routes, the view host
 * rule, the own-resolver verdict and a block's named reach all call it.
 */
export function principalOwns(
  record: OwnedIdentity,
  principal: { readonly userId: string; readonly orgId?: string; readonly tenantId?: string }
): boolean {
  if (record.userId !== principal.userId) return false;
  if ((record.orgId ?? undefined) !== principal.orgId) return false;
  return tenantMatches(record.tenantId ?? undefined, principal.tenantId);
}

/**
 * Whether a principal's `resolvedBy` names the resolver identity `target`.
 * Absent on either side never matches.
 */
export function resolvedByMatches(resolvedBy: string | undefined, target: string | undefined): boolean {
  return resolvedBy !== undefined && target !== undefined && resolvedBy === target;
}
