// FIX-2614, epic FIX-2471 D12.
/**
 * Routines' pinned names: the four verbs, a routine id's two prefixes, and the
 * key a declared routine is stored under. A leaf module with no imports.
 */

/** The verb a screen lists the user's routines through, on the roster flow. */
export const LIST_ROUTINES_ACTION = "listRoutines";

// FIX-2624.
/** The roster flow's view of the user's routines, read with no session: the stored ones and the app's declared ones. */
export const ROUTINES_VIEW = "routines";

/** The four routine verbs, the same names as roster actions and as a worker's tools. */
export const ROUTINE_VERBS = {
  list: LIST_ROUTINES_ACTION,
  save: "saveRoutine",
  pause: "pauseRoutine",
  delete: "deleteRoutine"
} as const;

/** The mixin that gives a worker the four verbs as tools, and its preset: what a `mixins:` setting picks. */
export const ROUTINES_MIXIN = { name: "routines", preset: "tools" } as const;

// FIX-3540.
/**
 * The mark on a worker flow's `respond` door when its turn carries the
 * routines preset, so every worker on it keeps routines. Enumerable, so it
 * survives the spreads a flow is built with; a registered symbol, so two
 * installed copies of this package read each other's mark.
 */
export const ROUTINES_MARK = Symbol.for("@flow-state-dev/workforce/keeps-routines");

/** A clock routine's id: `clock:<key in the schedule collection>`. */
export const CLOCK_ROUTINE_PREFIX = "clock:";

/** An event routine's id: `event:<subscription id>`. */
export const EVENT_ROUTINE_PREFIX = "event:";

/**
 * The key a declared routine is stored under, in either collection:
 * `cfg_<hash of the roster flow kind and the entry id>`, the key the polled
 * seed uses too.
 * **Pinned**: persisted. A user's save refuses a key with this prefix.
 */
export const DECLARED_ROUTINE_KEY_PREFIX = "cfg_";

// FIX-2536 D3 owns the poll that honours them.
/** The cadences an event routine may poll at, in minutes. Checked here; a pushed provider ignores them. */
export const ROUTINE_CADENCES = [5, 10, 15, 20, 30, 60] as const;
