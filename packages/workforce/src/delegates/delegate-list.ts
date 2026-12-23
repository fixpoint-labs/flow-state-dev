// FIX-1793; FIX-1802 D1.
/**
 * A session's delegates: the records in its server-written session state,
 * and the one way they change. Any worker whose file lists `delegates:` has
 * them, on any flow that carries this list; a coordinator routes
 * its posts to them, and any worker files tasks for the ones that take one.
 *
 * A delegate record is a worker, an optional note on what it's good at, and an
 * optional target. Records are told apart by worker and target together, so
 * one worker with two targets is two delegates; uniqueness and the cap go by
 * the record. No delegate action writes a target, and a task that names one
 * is refused at filing.
 *
 * The list is `null` until it is changed, or a coordinator routes its first
 * message, and is then a copy of the worker's defaults. The defaults are
 * never written back, so a change stays in the session it was made in.
 *
 * {@link currentDelegates} is the one read of who a worker can hand work to:
 * the session's list, or the defaults while it has none, less the workers the
 * worker's `delegatesExcept` names. The stored list keeps those, so taking an
 * exception off brings the worker back.
 *
 * Every change is one versioned write that recomputes on retry: two changes
 * arriving together both land, and neither is lost. Only this module writes
 * the list; a flow declares its fields `serverOwned`, so a session create
 * can't seed them.
 */
import { withOutcome } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { DELEGATES_STATE, FALLBACK_STATE, MAX_DELEGATES } from "./delegate-keys";

/** The delegate a post goes to: a worker, and the target a caller resolved for it, if any. */
export const delegateRefSchema = z.object({
  worker: z.string().min(1),
  target: z.string().min(1).optional()
});

export type DelegateRef = z.infer<typeof delegateRefSchema>;

/** One key per delegate record: a worker with two targets is two delegates. */
export function delegateKey(delegate: DelegateRef): string {
  return JSON.stringify([delegate.worker, delegate.target ?? null]);
}

/** One delegate record. */
export const delegateRecordSchema = delegateRefSchema.extend({
  /** What it's good at, for best fit. Preferred over the worker's description. */
  note: z.string().min(1).optional()
});

export type DelegateRecord = z.infer<typeof delegateRecordSchema>;

/**
 * A session's delegate list, as a flow spreads it into its session
 * `stateSchema`: server-written, and declared `serverOwned`
 * ({@link DELEGATE_SERVER_OWNED}) so a session create can't seed it.
 */
export const delegateStateShape = {
  [DELEGATES_STATE]: z.array(delegateRecordSchema).nullable().default(null),
  [FALLBACK_STATE]: delegateRefSchema.nullable().default(null)
} as const;

/** The delegate list's fields: only this module writes them. */
export const DELEGATE_SERVER_OWNED: readonly string[] = [DELEGATES_STATE, FALLBACK_STATE];

export const delegateSessionStateSchema = z.object(delegateStateShape);

// FIX-2081 D2.
/**
 * A worker's defaults: the worker ids its configuration lists, and its
 * fallback.
 *
 * `all`: the configuration says `delegates: all`, and
 * `delegates` holds the roster as it stands, read for this call. Such a list
 * is never copied into the session by a routed message, so it follows the
 * roster; a change writes it, and from then on it is a written list.
 *
 * `except`: the workers its `delegatesExcept` names, which it can't hand work
 * to whatever either list says.
 */
export type DelegateDefaults = {
  delegates: readonly string[];
  all?: boolean;
  except?: readonly string[];
  fallback?: string;
};

/** The conversation's delegates and fallback, seeded from the defaults when never set. */
export type DelegateList = { delegates: DelegateRecord[]; fallback: DelegateRef | null };

/** How a record reads to a user and to the evaluator: its worker, with its target when it has one. */
export function delegateLabel(delegate: DelegateRef): string {
  return delegate.target === undefined ? delegate.worker : `${delegate.worker} (${delegate.target})`;
}

/** Whether two values name the same delegate record. */
export function sameDelegate(a: DelegateRef, b: DelegateRef): boolean {
  return delegateKey(a) === delegateKey(b);
}

/** The conversation's list as stored, or the defaults when it was never set, excepted workers included: what a change is applied to. */
function heldDelegates(state: Readonly<Record<string, unknown>>, defaults: DelegateDefaults): DelegateList {
  const delegates = (state[DELEGATES_STATE] ?? null) as DelegateRecord[] | null;
  if (delegates === null) {
    return {
      delegates: defaults.delegates.map((worker) => ({ worker })),
      fallback: defaults.fallback === undefined ? null : { worker: defaults.fallback }
    };
  }
  return { delegates, fallback: (state[FALLBACK_STATE] ?? null) as DelegateRef | null };
}

/** Whether the worker's `delegatesExcept` names `worker`. */
const isExcepted = (defaults: DelegateDefaults, worker: string): boolean => defaults.except?.includes(worker) === true;

/** `list` without the workers `defaults.except` names. */
function withoutExcepted(list: DelegateList, defaults: DelegateDefaults): DelegateList {
  return {
    delegates: list.delegates.filter((record) => !isExcepted(defaults, record.worker)),
    fallback: list.fallback !== null && isExcepted(defaults, list.fallback.worker) ? null : list.fallback
  };
}

// FIX-3295 D3.
/**
 * Who the worker can hand work to in this conversation now: the conversation's
 * list, or the defaults when it was never set, less `delegatesExcept`. Every
 * reader asks this; nothing writes its answer back.
 */
export function currentDelegates(state: Readonly<Record<string, unknown>>, defaults: DelegateDefaults): DelegateList {
  return withoutExcepted(heldDelegates(state, defaults), defaults);
}

/** A change to a conversation's delegates. */
export type DelegateChange =
  | { readonly add: DelegateRecord }
  | { readonly remove: DelegateRef }
  | { readonly fallback: DelegateRef | null };

/** What a change came to: the list after it, or why it was refused. */
export type DelegateChangeOutcome = { ok: true; list: DelegateList } | { ok: false; message: string };

/**
 * Apply one change to a list. Pure: the refusals that depend on the list
 * (already there, the cap, not on the list) are decided here, on whatever list
 * the write is retried against.
 */
export function applyDelegateChange(list: DelegateList, change: DelegateChange): DelegateChangeOutcome {
  if ("add" in change) {
    if (list.delegates.some((record) => sameDelegate(record, change.add))) {
      return { ok: false, message: `"${delegateLabel(change.add)}" is already a delegate in this conversation.` };
    }
    if (list.delegates.length >= MAX_DELEGATES) {
      return {
        ok: false,
        message: `This conversation already has ${MAX_DELEGATES} delegates, the most it can hold. Remove one first.`
      };
    }
    return { ok: true, list: { ...list, delegates: [...list.delegates, { ...change.add }] } };
  }
  if ("remove" in change) {
    if (!list.delegates.some((record) => sameDelegate(record, change.remove))) {
      return { ok: false, message: `"${delegateLabel(change.remove)}" isn't a delegate in this conversation.` };
    }
    const fallback = list.fallback !== null && sameDelegate(list.fallback, change.remove) ? null : list.fallback;
    return {
      ok: true,
      list: { delegates: list.delegates.filter((record) => !sameDelegate(record, change.remove)), fallback }
    };
  }
  if (change.fallback === null) return { ok: true, list: { ...list, fallback: null } };
  const named = change.fallback;
  const record = list.delegates.find((candidate) => sameDelegate(candidate, named));
  if (record === undefined) {
    return {
      ok: false,
      message: `"${delegateLabel(named)}" isn't a delegate in this conversation, so it can't be the fallback.`
    };
  }
  return {
    ok: true,
    list: {
      ...list,
      fallback: { worker: record.worker, ...(record.target === undefined ? {} : { target: record.target }) }
    }
  };
}

/** The session-state patch that writes a list. */
function listPatch(list: DelegateList): Partial<z.infer<typeof delegateSessionStateSchema>> {
  return { [DELEGATES_STATE]: list.delegates, [FALLBACK_STATE]: list.fallback };
}

type StateWriter = Pick<BlockContext["session"], "atomicState">;

/**
 * Change a conversation's delegates, as one versioned write that recomputes
 * on retry. A refused change writes nothing. Adding a worker `delegatesExcept`
 * names, or making it the fallback, is refused, naming the setting: the change
 * would do nothing here.
 *
 * @param session The conversation's session handle.
 * @param defaults The coordinator's defaults, copied in when the list was never set.
 * @param change The change.
 */
export async function changeDelegates(
  session: StateWriter,
  defaults: DelegateDefaults,
  change: DelegateChange
): Promise<DelegateChangeOutcome> {
  const named = "add" in change ? change.add : "fallback" in change ? change.fallback : null;
  if (named !== null && isExcepted(defaults, named.worker)) {
    return {
      ok: false,
      message:
        `"${named.worker}" can't be a delegate here: this worker's \`delegatesExcept\` setting names it. ` +
        "Take it off that setting first."
    };
  }
  const outcome = await withOutcome(
    (mutator: (state: Readonly<Record<string, unknown>>) => Record<string, unknown>) =>
      session.atomicState(mutator as never),
    (state: Readonly<Record<string, unknown>>) => {
      const result = applyDelegateChange(heldDelegates(state, defaults), change);
      return { state: result.ok ? listPatch(result.list) : {}, result };
    }
  );
  if (outcome === undefined) throw new Error("The change to this conversation's delegates was not written.");
  return outcome.ok ? { ok: true, list: withoutExcepted(outcome.list, defaults) } : outcome;
}

/**
 * Write a coordinator conversation's list, if it was never set, from the
 * defaults: its first routed message fixes who the conversation routes to.
 * `delegates: all` follows the roster, so it is never written here.
 */
export async function seedDelegates(session: StateWriter, defaults: DelegateDefaults): Promise<void> {
  if (defaults.all === true) return;
  await session.atomicState(((state: Readonly<Record<string, unknown>>) =>
    (state[DELEGATES_STATE] ?? null) === null ? listPatch(heldDelegates(state, defaults)) : {}) as never);
}
