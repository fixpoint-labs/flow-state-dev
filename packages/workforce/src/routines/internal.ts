// FIX-2614.
/**
 * The routine names workforce's `/internal` subpath carries: the id and key
 * prefixes other FSD packages, goals and scripts read a stored routine by, and
 * the one seed of the app's declared routines with the key it writes them
 * under, which a startup trigger (a poll host's) calls rather than writing a
 * declared routine itself. And the four worker verbs: as blocks, and as the
 * public actions a check mounts to run them with no model, the caller's own
 * request, so their writes run (a raw verb block writes only on a turn the
 * user started). Not an adopter's surface: a worker flow gets the verbs
 * through the routines mixin.
 */
export { CLOCK_ROUTINE_PREFIX, DECLARED_ROUTINE_KEY_PREFIX, EVENT_ROUTINE_PREFIX } from "./keys";
export { declaredRoutineKey, seedDeclaredRoutines, workerRoutineActions, workerRoutineVerbs, type SeedOutcome } from "./routines";
