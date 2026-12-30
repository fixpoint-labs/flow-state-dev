/**
 * The schedule tick's principal resolver, and the `CRON_SECRET` it checks.
 *
 * A host whose own resolver refuses unknown callers still has to let its
 * schedule tick in: the tick dispatches with `Authorization: Bearer
 * <CRON_SECRET>` on the scheduled source. Put this resolver first and fall
 * through to the host's own on `null`:
 *
 * ```ts
 * ensureCronSecret();
 * const scheduler = createSchedulerPrincipalResolver({ orgId: "my-app" });
 * const resolvePrincipal: PrincipalResolver = async (context) => (await scheduler(context)) ?? host(context);
 * ```
 */
import { randomBytes } from "node:crypto";
import { SCHEDULED_SOURCE } from "../../execution/transport-sources";
import type { PrincipalResolutionContext, PrincipalResolver } from "../types";
import { createBearerSecretPrincipalResolver } from "./createBearerSecretPrincipalResolver";

/** Options for {@link createSchedulerPrincipalResolver}. */
export interface CreateSchedulerPrincipalResolverOptions {
  /** The organization the tick runs in. */
  orgId: string;
  /** Who the tick is taken as. Default: `"scheduler"`. */
  userId?: string;
}

/**
 * `CRON_SECRET`, made for this process when the environment leaves it unset
 * or empty, so the server's own schedule tick has a secret to send. Returns it.
 */
export function ensureCronSecret(): string {
  const set = process.env.CRON_SECRET;
  if (set !== undefined && set !== "") return set;
  const made = randomBytes(32).toString("hex");
  process.env.CRON_SECRET = made;
  return made;
}

/**
 * A resolver for the schedule tick. On the scheduled source (which only the
 * router's scheduled endpoint stamps) it takes `CRON_SECRET` as the
 * scheduler, and refuses a call without it or with another bearer (401). On
 * every other source it returns `null`, so holding the tick's secret makes no
 * one the scheduler there.
 *
 * Reads `CRON_SECRET` once, when built, and throws when it is unset: call
 * {@link ensureCronSecret} first.
 */
export function createSchedulerPrincipalResolver(options: CreateSchedulerPrincipalResolverOptions): PrincipalResolver {
  const secret = process.env.CRON_SECRET;
  if (secret === undefined || secret === "") {
    throw new Error("createSchedulerPrincipalResolver: CRON_SECRET is unset. Call ensureCronSecret() first.");
  }
  const scheduler = createBearerSecretPrincipalResolver({
    secret,
    principal: { userId: options.userId ?? "scheduler", orgId: options.orgId },
    requireBearer: true,
    message: "A scheduled dispatch needs the scheduler's secret."
  });
  return (context: PrincipalResolutionContext) => (context.source === SCHEDULED_SOURCE ? scheduler(context) : null);
}
