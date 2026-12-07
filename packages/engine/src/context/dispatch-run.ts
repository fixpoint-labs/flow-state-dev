// FIX-999.
/**
 * Deriving and adopting the session a dispatch runs in.
 *
 * The seam's safety rule: a caller supplies the *target* of an operation and
 * never the *authority* for it. It hands over a routing seed and the seam builds
 * the run's session id from that seed together with the running request's
 * server-derived identity — principal, tenant, **and the session dispatching
 * it**.
 *
 * The dispatching session is in the key material because it is part of what the
 * run **is**: the board a run settles against is the one in the session that
 * dispatched it, so a key that omits that session names a run two callers can
 * both claim, and the loser's work settles onto the wrong board. Conjoining it
 * makes those two different runs, so nothing has to detect the case.
 *
 * The id is derived, not chosen, and that is what makes "adopt if it already
 * exists" the ordinary retry path rather than a conflict. **Neither the `dsx_`
 * prefix nor the hash material may move**: an in-flight run that retries across
 * an upgrade has to land on the session it started, not mint a second one
 * beside it.
 */
import { deepEqual } from "@flow-state-dev/core/helpers";
import { createHash } from "node:crypto";
import type { FlowCardinality } from "@flow-state-dev/core/types";
import { framed } from "@flow-state-dev/core/types";
import { ownsRecord } from "./record-owner";

/** The server-derived facts a run's key is built from. Never caller-supplied. */
export type DerivationIdentity = {
  /** The running request's principal. */
  userId: string;
  /** The tenant the running request belongs to, if multi-tenant. */
  tenantId: string | undefined;
  /** The session dispatching the work — recorded on the run as its provenance. */
  parentSessionId: string;
  // FIX-1068.
  /**
   * The lineage the parent belongs to.
   *
   * In the key material because a session id can be deleted and recreated: the
   * same id, same principal and same seed would otherwise derive the same run,
   * and the new conversation would ADOPT the old lineage's run — silently
   * inheriting an address belonging to a conversation that no longer exists.
   * Conjoining the lineage makes the two runs different sessions, so nothing
   * has to detect the case.
   */
  lineageId: string;
};

/** Prefix so a derived run id is recognisable in a store dump. */
const RUN_ID_PREFIX = "dsx_";

// Fields are length-framed with core's codec so field boundaries cannot be
// confused: without it `("u_ab", "c")` and `("u_a", "bc")` hash identically,
// and since the parent session id is one of the fields that is a cross-lineage
// collision reachable by choosing ids — exactly what the derivation exists to
// prevent. An absent tenant frames as the empty field.

/**
 * The namespace a dispatched run's key is framed under, so no other
 * derivation from the same session can land on a dispatched run by choosing
 * the same string.
 */
const DISPATCH_NAMESPACE = "dispatch";

/**
 * Derive the session id for a `{ key }`-targeted dispatch.
 *
 * The identity material — tenant, principal, parent session and lineage,
 * none of them caller-supplied — with the key
 * framed under its own namespace. Deterministic by design: the same key from
 * the same session lands on the same run, which is what makes "adopt if it
 * already exists" the ordinary retry path rather than a conflict. The key alone
 * discriminates among one session's dispatched runs, so two dispatchers in one
 * flow that compute the same key share one run — a board that wants its
 * per-task runs apart from another board's frames its own id into the key.
 *
 * `targetFlowId` is the **other** flow instance a cross-instance dispatch
 * addresses — its exact id — and is part of the material precisely because
 * the key alone discriminates: without it, one session dispatching key `"job"`
 * to two different instances derives one run id for both, and the second
 * dispatch meets a record another instance owns and is refused `key-occupied`
 * — a collision between two addresses that have nothing to do with each
 * other. Two same-kind peers are two instances here, and get two runs.
 * Appended rather than folded into the existing fields, so a same-instance
 * derivation (which omits it) still produces the id it produced before this
 * shipped: an in-flight retry across the upgrade re-enters the run it
 * started, rather than minting a second one beside it. For two singletons the
 * id is the kind, so the bytes a cross-flow run derived under kind-based
 * addressing are preserved too.
 */
export function deriveDispatchRunSessionId(
  identity: DerivationIdentity,
  key: string,
  targetFlowId?: string
): string {
  const material = [
    framed(identity.tenantId ?? ""),
    framed(identity.userId),
    framed(identity.parentSessionId),
    framed(identity.lineageId),
    framed(DISPATCH_NAMESPACE),
    framed(key),
    ...(targetFlowId !== undefined ? [framed(targetFlowId)] : [])
  ].join("|");

  const digest = createHash("sha256").update(material, "utf8").digest("hex");
  return `${RUN_ID_PREFIX}${digest.slice(0, 32)}`;
}

/** The identity a genuine run of this request must carry. */
export type ExpectedRunIdentity = {
  flowKind: string;
  /** The owning instance's id; a record's stored owner must be exactly this. */
  flowId: string;
  /**
   * The owning instance's cardinality. A record written before owners were
   * stamped carries no `flowId`; it is adoptable only when the owner is the
   * singleton of its kind, which is the one identity such a record can mean.
   */
  flowCardinality: FlowCardinality;
  userId: string;
  tenantId: string | undefined;
  orgId: string | undefined;
  parentSessionId: string;
  /**
   * The parent's lineage. A `{ key }` dispatch always requires the run to
   * share it, since `sharedToLineage` resources in the run resolve against
   * that root. Optional only so a caller that compares nothing else can omit
   * it; absent → not compared.
   */
  lineageId?: string;
};

/** The subset of a stored session record adoption inspects. */
export type AdoptionCandidate = {
  flowKind: string;
  flowId?: string | null;
  userId: string;
  tenantId?: string;
  orgId?: string;
  parentSessionId?: string;
  lineageId?: string;
};

/** Which field disagreed. Reported for diagnostics; the caller refuses by name. */
export type AdoptionMismatch =
  | "flowKind"
  | "flowId"
  | "userId"
  | "tenantId"
  | "orgId"
  | "parentSessionId"
  | "lineageId";

export type AdoptionVerdict =
  | { adoptable: true }
  | { adoptable: false; mismatch: AdoptionMismatch };

/** `null` and `undefined` both mean "absent" on a persisted record: a store may null absent keys. */
function sameOptional(a: string | undefined | null, b: string | undefined | null): boolean {
  const left = a == null ? undefined : a;
  const right = b == null ? undefined : b;
  return left === right;
}

/**
 * The first readonly session-state field whose value the dispatch names and
 * the record already holds differently, or `undefined` when none differs.
 *
 * Adopting such a record would run the dispatch in a session created with
 * another value of a field nothing may change, so the caller refuses it. A
 * field the dispatch doesn't name isn't compared: a dispatch that names no
 * state adopts as it always has.
 *
 * @param readonlyFields The target flow's readonly session-state fields.
 * @param requested The state the dispatch named for a new child.
 * @param stored The adopted record's state.
 */
export function readonlyStateMismatch(
  readonlyFields: readonly string[],
  requested: Readonly<Record<string, unknown>> | undefined,
  stored: Readonly<Record<string, unknown>> | undefined
): string | undefined {
  if (requested === undefined) return undefined;
  for (const field of readonlyFields) {
    if (!Object.hasOwn(requested, field)) continue;
    if (!deepEqual(requested[field], stored?.[field])) return field;
  }
  return undefined;
}

/**
 * Decide whether a record found at the derived key may be adopted.
 *
 * **Why this validates more than the key implies.** The derivation already binds
 * principal, tenant and parent session, so a record the *seam* created at this
 * key necessarily matches. But the seam is not the only writer: the public
 * session-create route lets a caller choose both the session id and its
 * metadata, so a same-principal caller can pre-create a record sitting at the
 * deterministic run id. `createExecutionContext` validates user, tenant and org
 * bindings — but **not `flowKind` and not `parentSessionId`** — so a pre-created
 * top-level record, or one belonging to another flow, would sail through that
 * check and be adopted.
 *
 * Both outcomes are bad in the same way: the flow runs against a session bound to
 * the wrong flow kind, and because every other verb here authorises by descent,
 * the adopted record's parent chain does not reach the real parent, so interrupt
 * and liveness refuse for work that is genuinely the caller's.
 *
 * A mismatch is a **named refusal**, never a silent fall-through to create — the
 * record belongs to someone, and overwriting it is not this verb's call.
 */
export function evaluateAdoption(
  record: AdoptionCandidate,
  expected: ExpectedRunIdentity
): AdoptionVerdict {
  if (record.flowKind !== expected.flowKind) {
    return { adoptable: false, mismatch: "flowKind" };
  }
  // The owner, exactly, on the one stored-owner interpretation: same-kind
  // peers are two owners, and a legacy run with no stored owner belongs to
  // its kind's singleton alone.
  if (
    !ownsRecord(
      { kind: expected.flowKind, id: expected.flowId, cardinality: expected.flowCardinality },
      record
    )
  ) {
    return { adoptable: false, mismatch: "flowId" };
  }
  if (record.userId !== expected.userId) {
    return { adoptable: false, mismatch: "userId" };
  }
  if (!sameOptional(record.tenantId, expected.tenantId)) {
    return { adoptable: false, mismatch: "tenantId" };
  }
  if (!sameOptional(record.orgId, expected.orgId)) {
    return { adoptable: false, mismatch: "orgId" };
  }
  if (!sameOptional(record.parentSessionId, expected.parentSessionId)) {
    return { adoptable: false, mismatch: "parentSessionId" };
  }
  // The lineage is in the derivation, so a record the seam minted carries the
  // parent's lineage by construction. A pre-created record does not: it was
  // minted with whatever lineage the session route gave it, and adopting it
  // would put every lineage-shared resource in the run on a different root
  // than the parent's — the ledger a dispatch must settle against.
  if (expected.lineageId !== undefined && !sameOptional(record.lineageId, expected.lineageId)) {
    return { adoptable: false, mismatch: "lineageId" };
  }
  return { adoptable: true };
}
