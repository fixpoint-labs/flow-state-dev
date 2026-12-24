// FIX-1802 D1.
/**
 * A worker's delegates: the workers it hands work to, which any worker's
 * file may list as `delegates:`.
 *
 * - The pinned names: the four delegate actions an app sends
 *   (`addDelegate`, `removeDelegate`, `setFallback`, `listDelegates`) and the
 *   most delegates one session holds.
 * - `delegateRecordSchema`: one delegate record, as `listDelegates` answers it.
 * - `DelegateTakes`: what `listDelegates` says each delegate takes.
 * - `TaskDelegates`: a session's delegates as a task sees them.
 * - `turnDelegates`: who the running worker can hand work to now, each with its
 *   roster entry, for an app's own prompt line about them.
 *
 * A flow carries them, with the task board they file onto, through
 * `workerFlow`.
 */
export { ADD_DELEGATE, ALL_DELEGATES, LIST_DELEGATES, MAX_DELEGATES, REMOVE_DELEGATE, SET_FALLBACK } from "./delegate-keys";
export { delegateRecordSchema, type DelegateRecord } from "./delegate-list";
export type { DelegateTakes } from "./delegate-check";
export { turnDelegates, type TaskDelegates, type TurnDelegate } from "./worker-delegates";
