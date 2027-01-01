/**
 * The provenance a dispatched request carries, and the **one** reader that is
 * allowed to trust it.
 *
 * The dispatch seam stamps `metadata.dispatch` onto every request it starts,
 * exactly as a webhook rides `metadata.webhook`. And exactly like that, **the
 * bag is not authority**: `metadata` is the caller's own free-form bag, spread
 * verbatim into the dispatch envelope by the HTTP action route, so a public
 * action invoked over HTTP with `{ metadata: { dispatch: { … } } }` presents as
 * a dispatched request to anything that reads the bag directly.
 *
 * What makes it trustworthy is the trusted **`source`**, which the seam stamps
 * and no caller can set: the HTTP action route hard-codes `source: "http"`, and
 * nothing anywhere derives `source` from a request body. So every consumer goes
 * through {@link readDispatchStamp}, which checks the source first and hands
 * back `undefined` otherwise. One reader rather than a check per consumer: a
 * rule applied at three call sites is a rule the fourth call site skips.
 */
import { isFrameworkStampedSource } from "./transport-sources";

/**
 * The server-assembled provenance the seam stamps. Everything here is derived
 * by the seam from values it closed over — the address, the sending block and
 * session, the key a child was derived from, and for a delivery into an
 * existing session the recipient's lineage at acceptance.
 */
export type DispatchStamp = {
  readonly type: "internal" | "task";
  readonly action: string;
  /**
   * The flow the entry was resolved on, present only when the dispatch crossed
   * a flow boundary. Absent is same-flow.
   */
  readonly flowKind?: string;
  /**
   * The resolved flow INSTANCE's id, alongside `flowKind` and under the same
   * condition. Provenance: it says which instance the seam resolved the entry
   * on. It is the same value the request record's own top-level `flowId`
   * (its durable owner) carries — both come off the one instance the seam
   * resolved — so a reader that needs the owner reads the record field; this
   * stamp only says the delivery crossed an instance boundary.
   */
  readonly flowId?: string;
  readonly from: {
    readonly block: string;
    readonly sessionId: string;
    // FIX-3474.
    /**
     * The request that sent this dispatch, so a reader of the sending session
     * can tell which of its requests did. Correlation only: nothing routes on
     * it. Absent on a record stored before it was stamped, which still reads.
     */
    readonly requestId?: string;
    /**
     * The sender incarnation at stamp time. `{ from: true }` compares it
     * against the live session, so a deleted and recreated sender is not
     * treated as who dispatched this request.
     */
    readonly lineageId: string;
  };
  readonly key?: string;
  /**
   * The recipient incarnation the seam approved, present only for an
   * existing-session delivery (`id` or `from`). Acceptance and execution are
   * not the same moment — a delivery can be accepted, wait behind a held
   * concurrency key, and run later — and a recipient deleted and recreated
   * under the same id in that window gets a new lineage that nothing
   * downstream re-checks. `runAction`'s incarnation guard compares against this.
   */
  readonly recipientLineageId?: string;
};

/**
 * Read the dispatch stamp off a request, **only** when the runtime stamped a
 * dispatch source. Returns `undefined` for every other source, including a
 * caller who wrote a perfectly shaped `metadata.dispatch` into an HTTP body.
 *
 * Shape-checked rather than cast: the bag has survived a store round-trip, so
 * a stamp in any other shape (one an earlier release wrote included) reads as
 * none. "No stamp" is not safe on its own for a request the runtime did
 * stamp: the recipient guard and a waiter both read the stamp, so a run
 * checks {@link hasUnreadableDispatchStamp} first and refuses such a request
 * by name. A waiter on it is not resumed by its end and waits out its
 * deadline.
 */
export function readDispatchStamp(
  source: string | undefined,
  metadata: unknown
): DispatchStamp | undefined {
  if (!isFrameworkStampedSource(source)) return undefined;
  const dispatch = (metadata as { dispatch?: unknown } | undefined)?.dispatch;
  if (dispatch === null || typeof dispatch !== "object") return undefined;
  const candidate = dispatch as Partial<DispatchStamp>;
  if (
    (candidate.type !== "internal" && candidate.type !== "task") ||
    typeof candidate.action !== "string" ||
    candidate.from === null ||
    typeof candidate.from !== "object" ||
    typeof candidate.from.block !== "string" ||
    typeof candidate.from.sessionId !== "string" ||
    typeof candidate.from.lineageId !== "string"
  ) {
    return undefined;
  }
  if (candidate.from.requestId !== undefined && typeof candidate.from.requestId !== "string") {
    return undefined;
  }
  if (candidate.flowKind !== undefined && typeof candidate.flowKind !== "string") {
    return undefined;
  }
  if (candidate.flowId !== undefined && typeof candidate.flowId !== "string") {
    return undefined;
  }
  if (candidate.recipientLineageId !== undefined && typeof candidate.recipientLineageId !== "string") {
    return undefined;
  }
  return candidate as DispatchStamp;
}

/** The reason a framework-stamped request whose stamp can't be read is refused. */
export const UNREADABLE_DISPATCH_STAMP = "unreadable_dispatch_stamp" as const;

/**
 * Whether the runtime stamped this request (a dispatch source carrying
 * `metadata.dispatch`) but {@link readDispatchStamp} can't read the stamp: one
 * an earlier release wrote. Such a request is refused by name, never run as an
 * unguarded one.
 */
export function hasUnreadableDispatchStamp(source: string | undefined, metadata: unknown): boolean {
  if (!isFrameworkStampedSource(source)) return false;
  const dispatch = (metadata as { dispatch?: unknown } | null | undefined)?.dispatch;
  return dispatch !== undefined && readDispatchStamp(source, metadata) === undefined;
}
