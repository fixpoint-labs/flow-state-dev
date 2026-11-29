// FIX-735; FIX-1323; FIX-1538; FIX-435; FIX-1790.
/**
 * Storage key derivation for user- and org-scope records and their resources.
 *
 * Two storage concerns key off the user/org identity, and they are kept
 * apart because they answer different questions:
 *
 *   - The **scope record** (`stores.user` / `stores.org`) holds scope-level
 *     `state` (`ctx.user.state`). It is a single blob per scope, so its key
 *     is a flow-wide decision: the flow's `isolateUserState` / `isolateOrgState`
 *     flag. `resolveUserStorageKey` / `resolveOrgStorageKey` answer this.
 *
 *   - **Resources** (`stores.resourceState` / `stores.content`) key per
 *     resource. Each user/org-scoped resource keys at the shared bucket
 *     when shared (effective `flowIsolation` false) or the bucket plus the
 *     flow id when isolated (effective `flowIsolation` true) — honoring the
 *     resource-level override the API advertises rather than a
 *     flow-wide OR. `resolveResourceIsolation` + `resolveResourceScopeId`
 *     answer this per resource; `resourceScopeIds` enumerates the distinct
 *     buckets a read path must consult.
 *
 * They once shared one key derived from a flow-wide OR, so
 * a `flowIsolation: false` resource was silently isolated whenever any sibling
 * was isolated. The opt-out direction is now honored.
 *
 * The isolation coordinate is the **instance** `id`, not the `kind`.
 * Two registered copies of one collection definition are two flows for every
 * purpose except their shared schema, so private data that keyed off the kind
 * was private from other definitions and shared between copies of the same
 * one. For a singleton the two coordinates are the same string (`id === kind`),
 * so its keys are byte-identical to what it wrote before — no dual-read, and
 * nothing to migrate. A collection deployment written under the old kind
 * coordinate needs the attributable offline cutover in
 * `apps/docs/docs/persistence/overview.md`; there is deliberately no kind
 * fallback here, because a runtime cannot discover which copy owned a key.
 *
 * Because instance ids are arbitrary caller-supplied strings, the isolated key
 * escapes each component before joining them (`encodeScopeKeyComponent`) so
 * the pair is recoverable from the key. Concatenating them raw was ambiguous —
 * two different (identity, instance) pairs could name one cell — which is the
 * opposite of what isolation promises.
 *
 * Every **user** key carries the organization. A user's shared data
 * lives in one cell per (user, org), `<user>:~org:<org>`, and flow-isolated
 * data adds the instance, `<user>:~org:<org>:<flow>`. The org is the admitted
 * run's or the stored session's, never a request field's, and it is a
 * required argument: a missing or malformed one throws `OrgRequiredError`
 * rather than build a key that every org would read. The shared form is the
 * cell owner-pinned instances once had, so a hired worker's shared data
 * did not move; it now shares that cell with every other flow in the org, as
 * any two flows share user data. The pin no longer chooses a key.
 *
 * The `~org` marker keeps the new forms apart from each other and from the
 * one- and two-part user keys older releases wrote, because the encoding is
 * decodable. Nothing reads an older user key, not even to see whether it
 * exists: a user starts empty in each org. Org and session keys are unchanged.
 */

import { isValidOrgId } from "@flow-state-dev/core";
import type { InstanceOwnerPin } from "@flow-state-dev/core/types";
import { OrgRequiredError } from "../transports/errors";
import type { RequestRecord, SessionParentage, SessionRecord } from "./types";

/**
 * Minimal flow shape carrying the scope-isolation flags plus the instance
 * `id` every isolated key is namespaced by. A `FlowInstance` satisfies it
 * directly; a caller holding a looser shape coerces through
 * {@link toIsolationFlow}.
 */
export interface IsolationFlow {
  id: string;
  isolateUserState: boolean;
  isolateOrgState: boolean;
  // FIX-435.
  /**
   * Flat resource declarations. Consulted by `resourceScopeIds`
   * to enumerate the per-resource isolation buckets in play for a scope.
   */
  resources?: Record<string, { scope?: string; flowIsolation?: boolean }>;
  // FIX-1798.
  /**
   * The owner pin of an owner-pinned instance. Accepted and ignored: no key
   * reads it, since every user key takes the org as an argument. Removed with
   * owner pins.
   */
  ownerPin?: InstanceOwnerPin;
}

/**
 * The identity a user- or org-scoped resource key is built from: the user and
 * the org of the admitted run or the stored session. An org-scoped key reads
 * only `orgId`.
 */
export interface CellIdentity {
  userId: string;
  orgId: string;
}

// FIX-1323.
/**
 * Coerce a flow-ish object into {@link IsolationFlow}, defaulting the two
 * optional isolation flags. One copy, because a second coercion that dropped
 * `id` would silently route a read back into a kind-wide bucket — which is
 * how the two that once existed drifted apart. Its one caller is
 * `getPersistedData`, the single persisted-read function every read-side
 * projection (`/state`, the resource routes, the debug snapshot, sibling
 * transports) goes through.
 *
 * The `resources?: unknown` parameter is deliberate: `ResourceOwnerFlow` and
 * `FlowInstance` both carry `resources` at a looser type than the isolation
 * rules read, so narrowing it here would move one cast into every call site
 * rather than remove it.
 */
export function toIsolationFlow(flow: {
  id: string;
  isolateUserState?: boolean;
  isolateOrgState?: boolean;
  resources?: unknown;
}): IsolationFlow {
  return {
    id: flow.id,
    isolateUserState: flow.isolateUserState ?? false,
    isolateOrgState: flow.isolateOrgState ?? false,
    resources: flow.resources as
      | Record<string, { scope?: string; flowIsolation?: boolean }>
      | undefined
  };
}

// FIX-1323.
/**
 * Escape one component of an isolation storage key. `\` and the `:`
 * delimiter are backslash-escaped; every other character passes through, so a
 * component carrying neither encodes to **itself** — every ordinary id, and
 * every singleton's `id === kind`, keys byte-identically to what the
 * deployment already wrote, and nothing moves.
 *
 * This is what makes the key injective. Plain concatenation was not: user `u`
 * on instance `a:b` and user `u:a` on instance `b` both derived `u:a:b`, and
 * neither component is validated, so two accounts could read and overwrite
 * each other's isolated cell. Escaped, they derive `u:a\:b` and `u\:a:b`.
 *
 * The **shared** (single-component) form is escaped for the same reason: a
 * user id of `u:a` would otherwise land on the exact key user `u` isolated to
 * instance `a` writes.
 *
 * Nothing decodes these keys — they are opaque bucket addresses — but the
 * encoding *is* decodable (scan left to right; `\` escapes the next
 * character, an unescaped `:` is the delimiter), and that is what makes
 * distinctness a property rather than a hope.
 *
 * An id containing `:` or `\` therefore keys differently than it did before
 * instance-keyed storage — such a deployment already had ambiguous keys, and re-keys through
 * the same offline cutover in `apps/docs/docs/persistence/overview.md`.
 */
function encodeScopeKeyComponent(value: string): string {
  return value.replace(/[\\:]/g, "\\$&");
}

/**
 * The isolated two-component key: each component escaped, joined by `:`.
 * One copy, because the scope record and the per-resource buckets must agree
 * character for character or a write and its read land in different cells.
 */
function joinIsolationKey(identityId: string, flowId: string): string {
  return `${encodeScopeKeyComponent(identityId)}:${encodeScopeKeyComponent(flowId)}`;
}

/**
 * The key a user's data lives at in one org: `<user>:~org:<org>`, plus the
 * instance id when `isolated` (flow-isolated data), each part escaped.
 * One copy, because the scope record and the per-resource buckets must land in
 * the same cell, and because it is the one place the org is checked.
 *
 * @throws OrgRequiredError when `orgId` is missing, blank or not well-formed.
 */
function userCellKey(userId: string, orgId: string, flowId: string, isolated: boolean): string {
  if (!isValidOrgId(orgId)) throw new OrgRequiredError(flowId, "A user storage key");
  const cell = `${encodeScopeKeyComponent(userId)}:~org:${encodeScopeKeyComponent(orgId)}`;
  return isolated ? `${cell}:${encodeScopeKeyComponent(flowId)}` : cell;
}

/**
 * The key a user's scope *record* (`ctx.user.state`) lives at in one org:
 * `<userId>:~org:<orgId>`, or `<userId>:~org:<orgId>:<flow.id>` when the flow
 * isolates user state, each part escaped. Resources route per-resource via
 * `resolveResourceScopeId`; for a shared resource the two agree by
 * construction.
 *
 * @param orgId The admitted run's or the stored session's organization. Never
 *   defaulted: a missing, blank or malformed one throws `OrgRequiredError`, so
 *   no call builds a key that every org would read.
 */
export function resolveUserStorageKey(
  userId: string,
  orgId: string,
  flow: Pick<IsolationFlow, "id" | "isolateUserState">
): string {
  return userCellKey(userId, orgId, flow.id, flow.isolateUserState);
}

/**
 * The cell a user-scoped collection that is shared across flows (one with
 * `flowIsolation: false`) keeps a user's rows in, for a request that starts
 * from outside any run: `<userId>:~org:<orgId>`. The one derivation the
 * scheduled-dispatch endpoint hands its resolver and the host's owner-run
 * check reads, so the two can't drift apart.
 *
 * @param flowKind Named in the `OrgRequiredError` a malformed org throws.
 */
export function resolveSharedUserCellKey(userId: string, orgId: string, flowKind: string): string {
  return resolveUserStorageKey(userId, orgId, { id: flowKind, isolateUserState: false });
}

/**
 * Whether a user-state record belongs to a canonical shared user cell,
 * directly or through a flow-isolated record. The separating colon follows
 * the fully escaped cell, so an organization whose name merely starts with
 * another's cannot match it. No identity or instance id is decoded.
 */
export function isUserStorageKeyInCell(storageKey: string, cell: string): boolean {
  return storageKey === cell || storageKey.startsWith(`${cell}:`);
}

/**
 * Bare `orgId` unless the flow isolates the org scope; then
 * `${orgId}:${flow.id}`. Governs the scope *record* (`ctx.org.state`)
 * only — resources route per-resource via `resolveResourceScopeId`.
 */
export function resolveOrgStorageKey(
  orgId: string,
  flow: Pick<IsolationFlow, "id" | "isolateOrgState">
): string {
  return flow.isolateOrgState
    ? joinIsolationKey(orgId, flow.id)
    : encodeScopeKeyComponent(orgId);
}

// FIX-682.
/**
 * Tenant-namespaced session storage key. Bare `sessionId` for
 * single-tenant requests (no tenant header, or an empty one); when a tenant is
 * present, `${tenantId}:${sessionId}`. Used for the session record key and the
 * session-scoped content / resource-state `scopeId`, so two tenants sharing a
 * session id never collide on one record.
 *
 * Mirrors the user/org storage-key convention above — the `:` separator and the
 * "bare unless namespaced" shape are identical, and the same caveat applies:
 * ids must not contain `:` ambiguously (an existing, accepted constraint).
 * The empty-string guard makes an empty `x-tenant-id` header behave exactly
 * like an absent one (bare keys).
 */
export function resolveSessionStorageKey(
  sessionId: string,
  tenantId: string | undefined
): string {
  return tenantId !== undefined && tenantId.length > 0
    ? `${tenantId}:${sessionId}`
    : sessionId;
}

// FIX-682.
/**
 * Inverse of {@link resolveSessionStorageKey}: recover the bare
 * session id from a tenant-namespaced storage key. Used to shape HTTP
 * responses so clients receive the id they passed in (the namespaced key is an
 * internal storage detail; surfacing it would make clients double-namespace on
 * follow-up calls). A no-op when there is no tenant or the prefix is absent.
 */
export function toBareSessionId(
  storageKey: string,
  tenantId: string | undefined
): string {
  if (tenantId === undefined || tenantId.length === 0) return storageKey;
  const prefix = `${tenantId}:`;
  return storageKey.startsWith(prefix) ? storageKey.slice(prefix.length) : storageKey;
}

// FIX-682.
/**
 * Whether a stored record's tenant matches a request's tenant,
 * treating `undefined` and absent identically (single-tenant). The canonical
 * tenant-binding predicate: the `${tenantId}:${sessionId}` key is ambiguous
 * when the caller controls `sessionId`, so a key collision must never be acted
 * on across the boundary. Used by the session binding guard, the route session
 * loader, the `latestRequestId` update, and resource/debug reads — one
 * predicate keeps the rule greppable.
 */
export function tenantMatches(
  recordTenantId: string | undefined,
  requestTenantId: string | undefined
): boolean {
  return scopeValueMatches(recordTenantId, requestTenantId);
}

// BP-030.
/**
 * The NULL-safe equality **every** scope-identity comparison uses: a record
 * that encodes "unbound" as `null` and one that omits the key are the same
 * record, and both match a filter of `undefined`.
 *
 * The parameters admit `null` deliberately, even though `SessionRecord.orgId`
 * and `tenantId` are declared `string | undefined`. Persisted records reach
 * these predicates carrying either shape — a JSON round-trip through the
 * filesystem store, or any custom store that nulls absent keys — so
 * the coalescing is load-bearing, not defensive noise. A signature that hid
 * the `null` would invite a later reader to delete the `??` as dead code.
 *
 * This exists because the SQL adapters already compare NULL-safely — `IS ?` on
 * SQLite, `IS NULL` / `IS NOT DISTINCT FROM` on Postgres — and a strict `===`
 * here made the same call return different rows depending on which store was
 * configured. NULL-safety is one rule, so it lives in one function rather than
 * being restated at each comparison site.
 */
function scopeValueMatches(
  recordValue: string | null | undefined,
  filterValue: string | null | undefined
): boolean {
  return (recordValue ?? undefined) === (filterValue ?? undefined);
}

// FIX-682.
/**
 * Tenant list-filter predicate with present-vs-absent semantics:
 * - When the `tenantId` key is **absent** from `options`, every record passes
 *   (admin/debug "list everything" callers stay unfiltered).
 * - When the key is **present** (including an explicit `undefined`), the record
 *   must exact-match — `undefined` matches only records with no tenant.
 *
 * Used by the in-memory / filesystem store list filters. The SQLite adapter
 * cannot import this (type-only boundary to `@flow-state-dev/engine`) and
 * implements the same predicate as a NULL-safe `tenant_id IS ?` clause.
 */
export function matchesTenantFilter(
  options: { tenantId?: string } | undefined,
  recordTenantId: string | undefined
): boolean {
  if (options === undefined || !("tenantId" in options)) return true;
  return scopeValueMatches(recordTenantId, options.tenantId);
}

// FIX-1010.
/**
 * Org list-filter predicate, with exactly the present-vs-absent
 * semantics of {@link matchesTenantFilter} — deliberately, because `orgId` is
 * optional on both session and request records and a plain equality test would
 * silently drop every unbound one.
 *
 * Org is an enforced identity boundary at adoption (`createExecutionContext`
 * throws `OrgBindingMismatchError` on a mismatch), so a read that enumerates
 * across it treats as one conversation what the runtime treats as two
 * identities. The SQL adapters mirror this as a NULL-safe `org_id IS ?` /
 * `org_id IS NOT DISTINCT FROM $n` clause.
 */
export function matchesOrgFilter(
  options: { orgId?: string } | undefined,
  recordOrgId: string | undefined
): boolean {
  if (options === undefined || !("orgId" in options)) return true;
  return scopeValueMatches(recordOrgId, options.orgId);
}

// FIX-1009; BP-030.
/**
 * Parentage list-filter predicate. The canonical definition of the
 * three modes; the memory and filesystem session stores call it directly, and
 * the SQLite / Postgres adapters mirror it in their `WHERE` builders because
 * the filter has to be a SQL clause there.
 *
 * Absence narrows: no `parentage` (and an explicit `undefined`) means
 * `"top-level"`, so a caller that passes no filter gets only the sessions a
 * person started. This is deliberately the **opposite** of
 * {@link matchesTenantFilter}, where absence widens — see
 * `SessionListOptions.parentage` for why the two differ.
 *
 * The top-level test is `== null` rather than `=== undefined` so a record
 * persisted before `parentSessionId` existed, and one round-tripped through a
 * store that nulls absent keys, both read as top-level.
 */
export function matchesParentageFilter(
  options: { parentage?: SessionParentage } | undefined,
  recordParentSessionId: string | undefined
): boolean {
  const parentage = options?.parentage ?? "top-level";
  if (parentage === "all") return true;
  if (parentage === "top-level") return recordParentSessionId == null;
  return recordParentSessionId === parentage.parentOf;
}

/**
 * Session-state list-filter predicate: every entry of `filter` names a
 * top-level state field that holds exactly that string. Absent matches every
 * record. The memory and filesystem session stores call it directly; the SQL
 * adapters restate it in their `WHERE` builders.
 */
export function matchesStateFilter(
  filter: Readonly<Record<string, string>> | undefined,
  state: Record<string, unknown> | undefined
): boolean {
  if (filter === undefined) return true;
  for (const [field, value] of Object.entries(filter)) {
    if (state === undefined || !Object.hasOwn(state, field) || state[field] !== value) return false;
  }
  return true;
}

// FIX-435.
/**
 * Effective isolation for a single resource: its own `flowIsolation` when
 * set, otherwise the scope's flow-level default. Resource-level declarations
 * always win, in both the opt-in and opt-out directions.
 */
export function resolveResourceIsolation(
  resourceFlowIsolation: boolean | undefined,
  flow: Pick<IsolationFlow, "isolateUserState" | "isolateOrgState">,
  scope: "user" | "org"
): boolean {
  if (resourceFlowIsolation !== undefined) return resourceFlowIsolation;
  return scope === "user" ? flow.isolateUserState : flow.isolateOrgState;
}

/**
 * The `scopeId` a resource's per-resource storage (`resourceState` / `content`)
 * lives at. At user scope: the user's cell in the org, plus the resolved
 * instance when isolated, so two copies of one definition occupy two buckets.
 * At org scope: the bare org id, or `${orgId}:${flow.id}` when isolated.
 *
 * @throws OrgRequiredError at user scope when `identity.orgId` is missing,
 *   blank or not well-formed.
 */
export function resolveResourceScopeId(
  identity: CellIdentity,
  flow: Pick<IsolationFlow, "id">,
  scope: "user" | "org",
  isolated: boolean
): string {
  if (scope === "user") {
    return userCellKey(identity.userId, identity.orgId, flow.id, isolated);
  }
  return isolated
    ? joinIsolationKey(identity.orgId, flow.id)
    : encodeScopeKeyComponent(identity.orgId);
}

/**
 * The instance a user- or org-scoped resource cell is isolated to, read back
 * from the `scopeId` {@link resolveResourceScopeId} built: `null` for a shared
 * cell, `undefined` for a `scopeId` of no shape it builds. The inverse of the
 * escaping in `encodeScopeKeyComponent`.
 */
export function resourceCellInstance(scope: "user" | "org", scopeId: string): string | null | undefined {
  const parts: string[] = [];
  let part = "";
  for (let i = 0; i < scopeId.length; i++) {
    const char = scopeId[i]!;
    if (char === "\\" && i + 1 < scopeId.length) part += scopeId[++i];
    else if (char === ":") {
      parts.push(part);
      part = "";
    } else part += char;
  }
  parts.push(part);
  if (scope === "user") {
    if (parts.length < 3 || parts.length > 4 || parts[1] !== "~org") return undefined;
    return parts[3] ?? null;
  }
  if (parts.length > 2) return undefined;
  return parts[1] ?? null;
}

/**
 * The distinct storage `scopeId`s a flow's user/org-scoped resources occupy
 * for a given identity — at most two (the shared bucket and the
 * instance-namespaced bucket). Read paths consult every returned id and merge,
 * since a flow may declare both shared and isolated resources at one scope.
 *
 * When the flow declares no resources at the scope, falls back to the
 * scope-record bucket (the flow-flag key) so callers still resolve a key.
 */
export function resourceScopeIds(
  identity: CellIdentity,
  flow: IsolationFlow,
  scope: "user" | "org"
): string[] {
  const ids = new Set<string>();
  const entries = flow.resources === undefined ? [] : Object.values(flow.resources);
  for (const entry of entries) {
    if (entry.scope !== scope) continue;
    const isolated = resolveResourceIsolation(entry.flowIsolation, flow, scope);
    ids.add(resolveResourceScopeId(identity, flow, scope, isolated));
  }
  if (ids.size === 0) {
    const flowDefault = scope === "user" ? flow.isolateUserState : flow.isolateOrgState;
    ids.add(resolveResourceScopeId(identity, flow, scope, flowDefault));
  }
  return [...ids];
}

/**
 * Await a set of per-bucket store reads (one per `resourceScopeIds` entry) and
 * merge them into one map. A resource lives in exactly one isolation bucket, so
 * keys never collide and merge order is immaterial; an empty input yields `{}`.
 */
export async function mergeScopeReads<T>(
  reads: Array<Promise<Record<string, T>>>
): Promise<Record<string, T>> {
  const results = await Promise.all(reads);
  return Object.assign({}, ...results) as Record<string, T>;
}

// FIX-1068.
/**
 * The lineage address of a session, applying the fallback for records written
 * before `SessionRecord.lineageId` existed.
 *
 * **The prefix is load-bearing, not decoration.** The fallback must never equal
 * the session storage key: the resource layer decides a storage scope by
 * comparing a resolved address against that key, so an unstamped session whose
 * lineage id *was* its key would make unshared resources indistinguishable from
 * lineage-shared ones and route them into the wrong namespace.
 *
 * One copy, because every reader must agree: the execution context resolves it
 * per request, the resource layer resolves it per address, and the dispatch
 * seam writes it onto an `id` delivery at acceptance and compares it again
 * where the delivery runs. A seam and its own guard disagreeing about a legacy
 * record would drop every delivery to one.
 *
 * @param session Storage key and stored lineage id — a `SessionRecord`, or the
 * pair read from one.
 */
export function resolveLineageId(session: {
  id: string;
  lineageId?: string | null;
}): string {
  return session.lineageId ?? `lin_${session.id}`;
}

/**
 * How far any walk up a session's `parentSessionId` chain goes: the request
 * host's descendant check, and a session's kind backfill. A corrupted parent
 * cycle cannot hang a read.
 */
export const MAX_LINEAGE_DEPTH = 32;

// FIX-2942.
/**
 * The value that names one incarnation of a session record: the moment it
 * was born and the lineage it was born into, both written once. A session id
 * deleted and taken again names another incarnation, so a child that records
 * its parent's (`SessionRecord.parentIncarnation`) is bound to that record,
 * not to the reusable id.
 */
export function sessionIncarnation(session: Pick<SessionRecord, "id" | "createdAt" | "lineageId">): string {
  return JSON.stringify([session.createdAt, resolveLineageId(session)]);
}

// FIX-2942; BP-030.
/**
 * Whether `parent`, the record `child.parentSessionId` names now, is provably
 * the session that dispatched `child`: the same owner, organization and
 * tenant, as the dispatch seam requires of a child it adopts, and the same
 * incarnation. A child records its parent's incarnation at birth
 * (`parentIncarnation`); one born before that field proves it by the lineage
 * it inherited at spawn, which a recreated parent never has. Anything else is
 * no proof.
 */
export function provesDispatchingParent(child: SessionRecord, parent: SessionRecord): boolean {
  if (parent.userId !== child.userId) return false;
  if (parent.orgId == null || parent.orgId !== child.orgId) return false;
  if (!scopeValueMatches(parent.tenantId, child.tenantId)) return false;
  if (child.parentIncarnation != null) return child.parentIncarnation === sessionIncarnation(parent);
  return child.lineageId != null && child.lineageId === resolveLineageId(parent);
}

/**
 * Whether `current`, read again by the same key, is still the session
 * `earlier` was: the same tenant, owner, organization and flow instance, born
 * at the same moment.
 *
 * A session id can be deleted and used again, by anyone, under any flow. The
 * record created in its place is another session, though its version starts
 * over: it has its own `createdAt` and lineage, and both are written once,
 * when a record is born. Anything that read a session (a route's owner check,
 * a request's admission, a stream opening) and reads it again to go on uses
 * this, so the second read never stands in for the first.
 */
export function isSameSession(earlier: SessionRecord, current: SessionRecord): boolean {
  return (
    scopeValueMatches(current.tenantId, earlier.tenantId) &&
    current.userId === earlier.userId &&
    scopeValueMatches(current.orgId, earlier.orgId) &&
    current.flowKind === earlier.flowKind &&
    scopeValueMatches(current.flowId, earlier.flowId) &&
    current.createdAt === earlier.createdAt &&
    resolveLineageId(current) === resolveLineageId(earlier)
  );
}

// BP-030.
/**
 * The incarnation a request record answers to: its stored token, or, for a
 * record written before tokens were stamped, one derived from its `createdAt`.
 *
 * The derived form is stable across reads of one record, and its `legacy_`
 * prefix is one no minted token (`inc_…`) takes, so a legacy record never
 * answers to a stamped request's value. This is the value `ctx.request.
 * incarnation` exposes, and the one `isSameRequest` compares.
 *
 * @param record The stored record, or the two fields read from one.
 */
export function resolveRequestIncarnation(record: {
  createdAt: number;
  incarnation?: string | null;
}): string {
  return record.incarnation ?? `legacy_${record.createdAt}`;
}

/**
 * Whether `current`, read by the id an earlier read found, is still the
 * request `earlier` was: made in the same session, under the same tenant,
 * owner, organization and flow instance, and the same incarnation.
 *
 * A request id is the caller's to choose. One that retention deleted can be
 * used again, by anyone, between a read that found it and a read by its id,
 * and the record then under the id is another request. Two records that both
 * carry a token are compared by it, since two can share a millisecond; two
 * legacy records compare by `createdAt`, as they always did; a legacy record
 * and a stamped one are never the same request.
 */
export function isSameRequest(earlier: RequestRecord, current: RequestRecord): boolean {
  return (
    scopeValueMatches(current.sessionId, earlier.sessionId) &&
    scopeValueMatches(current.tenantId, earlier.tenantId) &&
    current.userId === earlier.userId &&
    scopeValueMatches(current.orgId, earlier.orgId) &&
    current.flowKind === earlier.flowKind &&
    scopeValueMatches(current.flowId, earlier.flowId) &&
    resolveRequestIncarnation(current) === resolveRequestIncarnation(earlier)
  );
}
