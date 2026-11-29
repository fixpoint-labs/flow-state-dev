// FIX-2078 D1.
/**
 * The request host's wake verb: how a running request owes, reads
 * and settles a debt's due time.
 *
 * A wake names a session, an internal entry, a due time and the owner the
 * sweeper fires it as. Everything but the entry and the due time is
 * server-written here: for the request's own session, from its identity; for
 * another session (a task session owing its filer), from that session's stored
 * record, once it is checked to be this principal's, in this tenant and org.
 * The caller supplies the target, never the authority (`RequestHost`).
 *
 * The fence: a wake carries the time its guarded write must have landed by,
 * this request's lease (the stale threshold, past which the request counts as
 * dead and its recovery reruns it). A settle that would clear the wake before
 * then moves it there instead, so a writer that stalls between its wake and
 * its write can't lose the wake to a pass.
 *
 * Owing a wake in this process tells the sweeper listening on the same store
 * ({@link onWakeOwed}), so it comes forward rather than wait for its interval.
 */
import type { RequestWakes, WakeSettleResult, WakeView } from "@flow-state-dev/core/internal";
import { logRuntimeEvent, type RuntimeLogger } from "../execution/logging";
import { isTerminalStartRefusal } from "../execution/terminal-refusal";
import { resolveSessionStorageKey } from "../stores/scope-keys";
import type { SessionStore, WakeRecord, WakeStore } from "../stores/types";
import { dispatchInternalAs } from "./dispatch-internal";
import { resolveSessionKind, type BirthWindow } from "../context/session-kind";
import type { InboundTransportHost } from "../transports/types";

type Listener = (dueAt: number) => void;

const listeners = new WeakMap<WakeStore, Set<Listener>>();

/** Listen for wakes owed on `store` in this process. Returns the unsubscribe. */
export function onWakeOwed(store: WakeStore, listener: Listener): () => void {
  let set = listeners.get(store);
  if (set === undefined) {
    set = new Set();
    listeners.set(store, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
  };
}

/** Tell the sweepers listening on `store` in this process that a wake is owed at `dueAt`. */
export function noteWakeOwed(store: WakeStore, dueAt: number): void {
  for (const listener of listeners.get(store) ?? []) listener(dueAt);
}

/**
 * Fire a wake through a host (the durability sweeper's `fireWake`): dispatch
 * the internal entry it names, in its session, as its owner, the way the
 * dispatch seam starts a dispatched request. Resolves once the host accepted
 * it; rejects when the host refused or failed to. `onStarted` receives the
 * run's completion, the wake's clear on a refusal included, and a way to abort
 * it, so a host that closes its stores can wait for both, for a while. `window`
 * is the host's queued grace, which bounds where a session from before kinds
 * finds its birth request.
 *
 * A run refused at its start for good ({@link isTerminalStartRefusal}) clears
 * the wake it fired, at the version the fire read, and says so once: its
 * session will refuse every run, so its pass, the only thing that clears the
 * wake, never runs. A debt owed since the fire keeps its wake. So does one
 * fired inside its fence (`landBy`), however late its run ends: it fires once
 * more, past the fence, and is cleared then, so a writer landing its debt
 * late can't lose its wake.
 */
// FIX-2849: the terminal-refusal clear.
export async function fireWakeThrough(
  host: Pick<InboundTransportHost, "dispatch" | "stores" | "logger">,
  wake: WakeRecord,
  onStarted?: (run: { finished: Promise<unknown>; abort(): void }) => void,
  window: BirthWindow = {}
): Promise<void> {
  const controller = new AbortController();
  // Decided as the fire starts, the moment the refused run reads its board:
  // a run that read it inside the fence may have missed a debt landing late,
  // however long it takes to end.
  const firedInsideFence = Date.now() < wake.landBy;
  // FIX-2942: a wake stores no principal kind of its own; it runs as its
  // session's owner, with the kind that session was born with (a machine's
  // when the session is gone), and the resolver identity its row is kept
  // under: its writers', since a wake is kept per resolver. Only that
  // resolver's writers owe the row, so the turn holds it for the whole turn,
  // and reads and settles that row (`createRequestWakes`). A wake stored
  // before the field names none, and admits no own-resolver session.
  const session = await host.stores.session.get(resolveSessionStorageKey(wake.sessionId, wake.tenantId));
  const kind = session === undefined ? "machine" : await resolveSessionKind(host.stores, session, window);
  const handle = dispatchInternalAs(host, {
    flowKind: wake.flowKind,
    entry: wake.entry,
    input: {},
    sessionId: wake.sessionId,
    as: {
      userId: wake.userId,
      orgId: wake.orgId,
      ...(wake.tenantId !== undefined ? { tenantId: wake.tenantId } : {}),
      kind,
      ...(wake.resolvedBy !== undefined ? { resolvedBy: wake.resolvedBy } : {})
    },
    metadata: { wake: { entry: wake.entry, dueAt: wake.dueAt } },
    signal: controller.signal
  });
  // Never rejects: a refusal's clear (or its failure) is logged here.
  const cleanup = handle.finished.then(undefined, async (error: unknown) => {
    const store = host.stores.wakes;
    if (!isTerminalStartRefusal(error) || store === undefined) return;
    try {
      // Inside its fence, a writer that owed this wake may still be landing
      // its debt: the wake is kept until the fence, as a pass's settle keeps
      // it, and the fire past it, refused again, clears it.
      if (firedInsideFence) {
        const kept = await store.get(wake);
        // `move` keeps the version, so this is the wake as the fire left it.
        if (kept !== null && kept.version === wake.version && kept.dueAt < wake.landBy) await store.move(wake, wake.version, wake.landBy);
        return;
      }
      if (!(await store.clear(wake, wake.version))) return;
      logRuntimeEvent(host.logger, "warn", "[flow-state] a wake's run was refused for good, so the wake was cleared", {
        sessionId: wake.sessionId,
        entry: wake.entry,
        error: (error as Error).message
      });
    } catch (clearError) {
      logRuntimeEvent(host.logger, "warn", "[flow-state] a wake whose run was refused for good couldn't be cleared: it fires again", {
        sessionId: wake.sessionId,
        entry: wake.entry,
        error: clearError instanceof Error ? clearError.message : String(clearError)
      });
    }
  });
  // The run's completion as a host waits for it: the run, then the clear its
  // refusal starts, so a host closing its stores doesn't cut the clear off and
  // leave the wake to fire on the next host.
  onStarted?.({ finished: cleanup.then(() => handle.finished), abort: () => controller.abort() });
  if (handle.accepted !== undefined) await handle.accepted;
}

/** The default most a debt may stay outstanding past its due time: 24 hours. */
const DEFAULT_MAX_DEBT_AGE_MS = 86_400_000;

/** Process-wide, so a host built many times (tests, a worker beside a router) says it once. */
let warnedNoWakes = false;

/**
 * Install the wake verb's construction input on a host's request-host inputs,
 * checked once as the host starts: a host with durable execution whose stores
 * keep wakes offers `RequestHost.wakes`. Any other host logs once that it pays
 * debts on their fast paths only, and offers none.
 */
export function installWakes(
  requestHost: { wakes?: { readonly maxDebtAgeMs: number } },
  host: {
    readonly stores: { readonly wakes?: WakeStore };
    readonly durable: boolean;
    readonly maxDebtAgeMs?: number;
    readonly logger: RuntimeLogger;
  }
): void {
  if (requestHost.wakes !== undefined) return;
  if (host.durable && host.stores.wakes !== undefined) {
    requestHost.wakes = { maxDebtAgeMs: host.maxDebtAgeMs ?? DEFAULT_MAX_DEBT_AGE_MS };
    return;
  }
  if (warnedNoWakes) return;
  warnedNoWakes = true;
  logRuntimeEvent(host.logger, "info", "[flow-state] this host keeps no wakes: debts are paid on their fast paths only", {
    reason: host.durable ? "the store registry has no `wakes` store" : "no durable execution"
  });
}

/** Process-wide, like {@link warnedNoWakes}: an unreadable wake store is said once. */
let warnedUnreadable = false;

/**
 * Read the wake store once as the host starts, and withdraw the verb when it
 * can't: a database upgraded without the schema migration that adds wakes
 * (a host that runs its migrations itself) has the store and no table. Logged
 * once; debts are then paid on their fast paths only, as on a host that keeps
 * none, and the sweeper's wake step stays off.
 */
export async function probeWakes(
  requestHost: { wakes?: { readonly maxDebtAgeMs: number } },
  stores: { readonly wakes?: WakeStore },
  logger: RuntimeLogger
): Promise<void> {
  if (requestHost.wakes === undefined || stores.wakes === undefined) return;
  try {
    await stores.wakes.earliestDueAt();
  } catch (error) {
    requestHost.wakes = undefined;
    if (warnedUnreadable) return;
    warnedUnreadable = true;
    logRuntimeEvent(
      logger,
      "warn",
      "[flow-state] this host's wake store can't be read, so it keeps no wakes: debts are paid on their fast paths only. Rerun your store's schema migration (or let it initialize its schema) after upgrading",
      { error: (error as Error).message }
    );
  }
}

/** What {@link createRequestWakes} is built from. */
export type RequestWakesInputs = {
  store: WakeStore;
  sessions: Pick<SessionStore, "get">;
  /**
   * The running request's server-derived identity. `resolvedBy` is its
   * principal's resolver identity (`Principal.resolvedBy`): the wakes it owes
   * are kept under it, and the wake it reads and settles is its own
   * resolver's (the one that fired it, for a woken run). Absent, it holds none.
   */
  identity: { userId: string; tenantId: string | undefined; orgId: string; sessionId: string; resolvedBy?: string };
  /** The running flow instance's id: the address the request's own session's wakes fire on. */
  flowId: string;
  /** How long a write this request owes may take to land: its lease. */
  fenceMs: number;
  maxDebtAgeMs: number;
  now?: () => number;
};

/** Build the wake verb for one request. */
export function createRequestWakes(inputs: RequestWakesInputs): RequestWakes {
  const { store, sessions, identity } = inputs;
  const now = inputs.now ?? Date.now;
  const tenant = identity.tenantId !== undefined && identity.tenantId.length > 0 ? identity.tenantId : undefined;
  const keyOf = (sessionId: string, entry: string) => ({
    ...(tenant !== undefined ? { tenantId: tenant } : {}),
    sessionId,
    entry,
    ...(identity.resolvedBy !== undefined ? { resolvedBy: identity.resolvedBy } : {})
  });

  /** The flow `sessionId` runs on, when it is a session this request may reach. */
  const flowOf = async (sessionId: string): Promise<string | undefined> => {
    if (sessionId === identity.sessionId) return inputs.flowId;
    const record = await sessions.get(resolveSessionStorageKey(sessionId, tenant));
    if (
      record === undefined ||
      record.userId !== identity.userId ||
      (record.tenantId ?? undefined) !== tenant ||
      (record.orgId ?? undefined) !== identity.orgId
    ) {
      return undefined;
    }
    return record.flowId ?? record.flowKind;
  };

  return {
    maxDebtAgeMs: inputs.maxDebtAgeMs,

    async owe(spec) {
      const sessionId = spec.sessionId ?? identity.sessionId;
      const flowKind = await flowOf(sessionId);
      if (flowKind === undefined) return false;
      const record = await store.owe({
        ...keyOf(sessionId, spec.entry),
        flowKind,
        userId: identity.userId,
        orgId: identity.orgId,
        dueAt: spec.dueAt,
        landBy: now() + inputs.fenceMs
      });
      // The due time the wake keeps after coalescing, not the one asked for.
      noteWakeOwed(store, record.dueAt);
      return true;
    },

    async read(entry): Promise<WakeView | undefined> {
      const wake = await store.get(keyOf(identity.sessionId, entry));
      return wake === null ? undefined : { dueAt: wake.dueAt, landBy: wake.landBy, version: wake.version };
    },

    async settle(entry, read, next): Promise<WakeSettleResult> {
      const key = keyOf(identity.sessionId, entry);
      // Nothing owed, but a writer may still be landing what it owes: wait for it.
      const dueAt = next ?? (now() < read.landBy ? read.landBy : null);
      if (dueAt === null) return (await store.clear(key, read.version)) ? "cleared" : "stale";
      if (!(await store.move(key, read.version, dueAt))) return "stale";
      // A sweeper armed for later (the fire moved the wake on before this
      // pass ran) comes forward to the new due time.
      noteWakeOwed(store, dueAt);
      return "moved";
    }
  };
}

// FIX-2166.
/**
 * Bring a session's kept wakes forward to `now`, for a request in it the stale
 * sweep just marked interrupted. What a pass held for that request
 * while it ran is owed now that it never will end on its own, so the pass is
 * owed now rather than at its backoff. A wake's entry pays only what is due,
 * so a wake fired early costs one pass and moves itself on.
 *
 * A wake is kept per resolver identity, and a pass reads and settles the
 * wake of the resolver it runs under, so what the request held is under its
 * own resolver identity or under none (a pass the sweeper fired from a wake
 * no resolver owed). Those are the wakes brought forward; a wake under
 * another resolver fires at its own due time, and any pass pays what is due.
 *
 * One read per entry the session's flow declares and resolver identity, and
 * one write per wake kept there that is due later; nothing else is read. The write is an `owe` from
 * the wake just read: it keeps the earlier due time and bumps the version, so
 * a pass that read the wake before this write and settles it after finds it
 * changed (`stale`) and leaves it due now, rather than moving it back to its
 * backoff. A wake a pass cleared between the read and the write is kept
 * again, due now: its fire finds nothing owed and clears it.
 *
 * @param entries The internal entries of the session's flow: the only keys a
 *   wake in it can have.
 */
export async function bringSessionWakesForward(
  store: WakeStore,
  session: { readonly tenantId?: string | null; readonly sessionId: string; readonly resolvedBy?: string | null },
  entries: readonly string[],
  now: number
): Promise<void> {
  const tenant = session.tenantId != null && session.tenantId.length > 0 ? session.tenantId : undefined;
  const resolvers = session.resolvedBy != null ? [undefined, session.resolvedBy] : [undefined];
  for (const entry of entries) {
    for (const resolvedBy of resolvers) {
      const key = {
        ...(tenant !== undefined ? { tenantId: tenant } : {}),
        sessionId: session.sessionId,
        entry,
        ...(resolvedBy !== undefined ? { resolvedBy } : {})
      };
      const wake = await store.get(key);
      if (wake === null || wake.dueAt <= now) continue;
      const { version: _version, createdAt: _createdAt, updatedAt: _updatedAt, ...owed } = wake;
      const kept = await store.owe({ ...owed, dueAt: now });
      noteWakeOwed(store, kept.dueAt);
    }
  }
}
