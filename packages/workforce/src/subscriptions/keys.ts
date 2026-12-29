// FIX-2534.
/**
 * Subscriptions' pinned names: where they are stored, and the service
 * flow's two entries. A leaf module.
 */

/** A session's subscriptions, one row each, at user scope. **Pinned**: persisted. */
export const SUBSCRIPTIONS_PATTERN = "workforce/subscriptions/*";

/** The accessor a flow declares the subscriptions under. */
export const SUBSCRIPTIONS_RESOURCE = "workforceSubscriptions";

/** One cursor per subscription, at user scope: the versions it has seen, and its cap's count. **Pinned**: persisted. */
export const SUBSCRIPTION_CURSORS_PATTERN = "workforce/subscription-cursors/*";

/** The accessor a flow declares the cursors under. */
export const SUBSCRIPTION_CURSORS_RESOURCE = "workforceSubscriptionCursors";

// FIX-2788.
/**
 * One mark per task whose subscriptions ended with it (it failed or was
 * cancelled), at user scope: a subscribe that commits after the sweep reads
 * it and ends too. **Pinned**: persisted. Server-only.
 */
export const SUBSCRIPTION_TASK_ENDINGS_PATTERN = "workforce/subscription-task-endings/*";

/** The accessor a flow declares the task endings under. */
export const SUBSCRIPTION_TASK_ENDINGS_RESOURCE = "workforceSubscriptionTaskEndings";

/**
 * The thread index, at org scope: one row per thread key, naming the
 * subscriptions that follow it. It nominates; it grants nothing. **Pinned**:
 * persisted. Server-only.
 */
export const SUBSCRIPTION_INDEX_PATTERN = "workforce/subscription-index/*";

/** The accessor a flow declares the thread index under. */
export const SUBSCRIPTION_INDEX_RESOURCE = "workforceSubscriptionIndex";

// FIX-3353 D1.
/**
 * The reviews the app posted, at org scope: one record per thread, off the subscriptions, whose
 * entries a new follow replaces. **Pinned**: persisted. Server-only.
 */
export const APP_REVIEWS_PATTERN = "workforce/app-reviews/*";

/** The accessor a flow declares the app's reviews under. */
export const APP_REVIEWS_RESOURCE = "workforceAppReviews";

// FIX-2536 D1.
/**
 * The poll schedules, at user scope: one schedule resource per user and thread, keyed by
 * the thread, firing at the user's fastest subscription's cadence. **Pinned**:
 * persisted.
 */
export const SUBSCRIPTION_POLLS_PATTERN = "workforce/subscription-polls/*";

/** The accessor a flow declares the poll schedules under. */
export const SUBSCRIPTION_POLLS_RESOURCE = "workforceSubscriptionPolls";

/** The schedule handler a poll schedule's `kind` names. **Pinned**: persisted. */
export const SUBSCRIPTION_POLL_HANDLER = "subscription-poll";


/** The service flow's routing entry: one normalized event in, run as the service. **Pinned**: an ingestion names it by this string; not on the root. */
export const SUBSCRIPTION_ROUTE_ENTRY = "routeSubscriptionEvent";

/** The service flow's delivery entry: one subscription and one event in, run as that subscription's user. **Pinned**: not on the root. */
export const SUBSCRIPTION_DELIVER_ENTRY = "deliverSubscriptionEvent";

/** The sender a delivery's message names: `service:<provider>` (epic D9). */
export const serviceSender = (provider: string) => `service:${provider}`;
