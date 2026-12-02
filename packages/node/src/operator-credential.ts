/**
 * The operator credential: a bearer made for one start of the server, so a
 * caller on loopback who doesn't hold it (a coding run on the same machine,
 * say) can't act as the person who started it.
 *
 * `operatorCredential()` returns the host's `{ resolvePrincipal, devtool }` as
 * one value to spread into `createFlowState`, so the link `fsdev dev` prints
 * and the resolver that checks it can't be wired apart. The bearer lives in
 * this process's memory only: `fsdev dev` prints a link carrying it after the
 * `#` and opens that link, and never writes it into a page.
 */
import { randomBytes } from "node:crypto";
import { createBearerSecretPrincipalResolver } from "@flow-state-dev/engine";
import { createSchedulerPrincipalResolver, ensureCronSecret } from "@flow-state-dev/engine/internal";
import type { OperatorCredential, PrincipalResolver } from "@flow-state-dev/engine/host";

/** Options for {@link operatorCredential}. */
export interface OperatorCredentialOptions {
  /** Who a caller holding the credential is: the one user the app runs as. */
  userId: string;
  /** That user's organization. */
  orgId: string;
}

/** What {@link operatorCredential} returns: spread it into `createFlowState`. */
export interface OperatorCredentialHost {
  /** Takes the minted bearer as the operator, and refuses every other caller with 401. */
  resolvePrincipal: PrincipalResolver;
  /** `fsdev dev`'s connection block: the page's user, and the credential it hands over by link. */
  devtool: { userId: string; bearerToken: OperatorCredential };
}

/**
 * Mint the operator credential for this start, and the resolver that checks it.
 *
 * On every source but the schedule tick, a caller is the operator only with
 * `Authorization: Bearer <credential>`; a missing or wrong bearer gets 401.
 * The tick (`source === "scheduled"`, which only the router's scheduled
 * endpoint stamps) passes with `CRON_SECRET`, and then as the scheduler, never
 * the operator. With `CRON_SECRET` unset, one is made for this process, so the
 * server's own tick keeps firing.
 *
 * @example
 * ```ts
 * createFlowState({ flows, ...operatorCredential({ userId: "you", orgId: "my-app" }) });
 * ```
 */
export function operatorCredential(options: OperatorCredentialOptions): OperatorCredentialHost {
  const secret = randomBytes(32).toString("base64url");
  ensureCronSecret();
  const scheduler = createSchedulerPrincipalResolver({ orgId: options.orgId });
  const operator = createBearerSecretPrincipalResolver({
    secret,
    principal: { userId: options.userId, orgId: options.orgId },
    requireBearer: true,
    message: "This server needs the operator credential: open the link `fsdev dev` printed.",
  });
  const resolvePrincipal: PrincipalResolver = async (context) => (await scheduler(context)) ?? operator(context);
  return { resolvePrincipal, devtool: { userId: options.userId, bearerToken: { secret, resolvePrincipal } } };
}
