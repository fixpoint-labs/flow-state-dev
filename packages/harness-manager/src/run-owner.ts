/**
 * Whose coding run a row is, on a board kept per organization.
 *
 * On an **organization-scoped** board a second member could drain a row and
 * start it over in a new checkout without the first attempt's record or
 * session: one row, two runs. So the run belongs to the member who started it,
 * recorded on the row on its first run, and two doors enforce it:
 *
 * - {@link runOwnerClaimOrder} narrows the board's claim, so another member's
 *   drain never claims the row and no attempt is spent.
 * - the manager refuses a row another member owns before it derives anything,
 *   for a board not wired with the claim order (this one costs the attempt).
 *
 * **The record lives in the row's `metadata`**, which anyone who can write the
 * board can rewrite: a coordination record, not an access boundary. The
 * checkout, record and session are derived from each request's own identity,
 * never from the row.
 */
import type { ClaimOrder } from "@flow-state-dev/orchestration/tasks";
import { chainTaskRunning } from "./follow-up-chain";
import { z } from "zod";
import type { RunPrincipal } from "./workspace";

/**
 * The metadata key the owner is recorded under. **Pinned**: a status surface
 * reads it, and rows written before a rename would stop being recognised.
 */
export const HARNESS_RUN_OWNER_KEY = "harnessRunOwner";

const runOwnerSchema = z.object({
  userId: z.string().min(1),
  tenantId: z.string().min(1).optional(),
});

/** Who a run belongs to, as recorded on its row. */
export type RunOwner = z.infer<typeof runOwnerSchema>;

/**
 * The owner recorded on a row, or `null` when none is.
 *
 * `null` for a row the manager has never run, for any row written before the
 * rule existed, and for a record that does not parse. The last one is
 * deliberate: the next run records its own principal, which is the same thing
 * that happens to a row nobody has run.
 */
export function runOwnerOf(row: { metadata?: Record<string, unknown> } | undefined): RunOwner | null {
  const parsed = runOwnerSchema.safeParse(row?.metadata?.[HARNESS_RUN_OWNER_KEY]);
  return parsed.success ? parsed.data : null;
}

/**
 * The record for a principal, with no `tenantId` key when there is none.
 *
 * No organization: the record lives on a row of one organization's board, so
 * the owner's organization is the board's.
 */
export function runOwnerFor(principal: RunPrincipal): RunOwner {
  return {
    userId: principal.userId,
    ...(principal.tenantId !== undefined ? { tenantId: principal.tenantId } : {}),
  };
}

/** Is this principal the one the row's run belongs to? Tenant absence is compared as a fact. */
export function isRunOwner(owner: RunOwner, principal: RunPrincipal): boolean {
  return owner.userId === principal.userId && owner.tenantId === principal.tenantId;
}

/** The refusal another member's drain meets, naming whose run it is. */
export function foreignRunMessage(taskId: string, owner: RunOwner): string {
  const tenant = owner.tenantId === undefined ? "" : ` (tenant "${owner.tenantId}")`;
  return (
    `[harness-manager] task ${taskId} is "${owner.userId}"${tenant}'s coding run: they started ` +
    `it, and its checkout, branch, run record and agent session are theirs. Only their drain ` +
    `continues it; this drain leaves the task as it is.`
  );
}

/**
 * What the principal is read from: the request's authenticated identity, and
 * nothing else. Typed by what it reads, so a caller passes a narrower context
 * without a cast that would also accept one with no identity.
 */
export interface RequestIdentityContext {
  user?: { identity?: unknown } | undefined;
  request?: { identity?: unknown } | undefined;
}

/**
 * Who this run belongs to, from the request's RESOLVED identity, never a body.
 * A missing user id is refused rather than defaulted: a default would put every
 * unauthenticated run in one shared checkout.
 */
export function runPrincipal(ctx: RequestIdentityContext): RunPrincipal {
  // `userId`, the bare user, not `id`: `id` is the user record's storage key,
  // which carries the org, and the flow when user state is isolated.
  const identity = ctx.user?.identity as
    | { userId?: unknown; tenantId?: unknown }
    | undefined;
  const userId = identity?.userId;
  if (typeof userId !== "string" || userId === "") {
    throw new Error(
      "[harness-manager] this request has no resolved user identity, so a run cannot be " +
        "isolated to one. Refusing rather than sharing a checkout across principals.",
    );
  }
  // The organization is on the REQUEST identity, the one the request was
  // admitted under; the user-scope identity does not carry it.
  const orgId = (ctx.request?.identity as { orgId?: unknown } | undefined)?.orgId;
  if (typeof orgId !== "string" || orgId === "") {
    throw new Error(
      "[harness-manager] this request has no resolved organization, so a run cannot be " +
        "isolated to one. Refusing rather than sharing a checkout across organizations.",
    );
  }
  return {
    userId,
    orgId,
    ...(typeof identity?.tenantId === "string" && identity.tenantId !== ""
      ? { tenantId: identity.tenantId }
      : {}),
  };
}

/**
 * A board claim order that never claims a row whose coding run another member
 * started: `taskBoard({ claimOrder: runOwnerClaimOrder() })` on a board kept
 * per organization. Refusing at the claim leaves the row as it was. The owner
 * check is an `eligibility` narrow over the collection's own order.
 *
 * A row with no recorded owner is claimable by anyone. When a claim comes back
 * empty only because every claimable row was someone else's, the drain is
 * refused naming whose run it is. It also passes over a task while another of
 * its follow-up chain runs, as `followUpChainClaimOrder` does.
 *
 * @returns A claim order to pass as `taskBoard({ claimOrder })`.
 */
export function runOwnerClaimOrder(): ClaimOrder {
  return {
    async claim(collection, workerId, ctx) {
      const principal = runPrincipal(ctx);
      let refused: { taskId: string; owner: RunOwner } | undefined;
      const claimed = await collection.claim(workerId, {
        eligibility: (task, tasks) => {
          // One task of a follow-up chain runs at a time (`./follow-up-chain`).
          if (chainTaskRunning(task, tasks) !== undefined) return false;
          const owner = runOwnerOf(task);
          if (owner === null || isRunOwner(owner, principal)) return true;
          if (refused === undefined) refused = { taskId: task.id, owner };
          return false;
        },
      });
      if (claimed === null && refused !== undefined) {
        throw new Error(foreignRunMessage(refused.taskId, refused.owner));
      }
      return claimed;
    },
  };
}
