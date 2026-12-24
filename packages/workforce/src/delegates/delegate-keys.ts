/**
 * The names a worker's delegates pin: the four actions that change a
 * session's delegates, the most one session holds, and the server-written
 * session state they live in.
 *
 * A leaf with no imports, so the worker contract, the delegate module and
 * every flow that carries delegates share one spelling of each.
 */

/** The four delegate actions. **Pinned**: an app sends them by name. */
export const ADD_DELEGATE = "addDelegate";
export const REMOVE_DELEGATE = "removeDelegate";
export const SET_FALLBACK = "setFallback";
export const LIST_DELEGATES = "listDelegates";

// FIX-2776 D1.
/** The session view that answers what `listDelegates` does, read live. **Pinned**: an app watches it by name. */
export const DELEGATES_VIEW = "delegates";

// FIX-2081 D2.
/**
 * A worker file's `delegates: all`: the whole roster, read on
 * every call, rather than a written list.
 */
export const ALL_DELEGATES = "all";

// FIX-3295 D3.
/** The worker settings that say who it can hand work to: every worker's, and shown on its roster row. */
export const DELEGATE_SETTINGS = ["delegates", "delegatesExcept"] as const;

/** The most delegate records one session holds, and the most a worker's `delegates:` lists. */
export const MAX_DELEGATES = 25;

/** Server-written session state: the session's delegate records, `null` until changed, or a coordinator's first routed message. */
export const DELEGATES_STATE = "delegates";
/** Server-written session state: the session's fallback delegate record, or `null`. */
export const FALLBACK_STATE = "fallback";
