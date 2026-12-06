/**
 * Lease renewal: the worker half of durable-job recovery. A running worker keeps its own task's
 * lease alive, so an expired lease means no live worker holds the task and the claim path can
 * hand it out again.
 *
 * **One driver, every seam.** The task board's worker body, its dispatched-task entry and
 * `routedSpecialists` all use {@link startLeaseRenewal}, so cadence, single-flight and
 * decline-to-abort live once.
 *
 * **The span is claim to the write that records the result**, not to the worker returning:
 * `complete()`/`fail()` are fenced on the claim, and a lapsed lease would refuse a healthy
 * worker's result. Each seam's recorder stops the driver after its own write
 * ({@link withLeaseRenewalScope} for a worker composed as several steps).
 *
 * **This module holds the driver only.** The `AsyncLocalStorage` seam lives in
 * `./lease-renewal-scope` because `node:async_hooks` cannot be bundled for a browser and the
 * `tasks` entry is browser-safe; importing it from anything that entry reaches breaks browser
 * consumers (`test/tasks-subpath-browser-safe.spec.ts` guards this).
 *
 * Renewal is not what makes the lease correct; the substrate's write fence is. The abort below
 * only stops a worker paying for work it can no longer record.
 */
import type { TaskClaimTicket } from "./claim-ticket";
import { committedLeaseSpan } from "./collection/internal";
import type { Task } from "./schema/task";
import type { TaskCollectionRef } from "./collection/types";

/**
 * How many renewals fit inside one lease. Ticks fall at `T/3`, `2T/3` and `T`, and the fence
 * refuses a write at `leaseUntil <= now`, so three survives exactly **one** missed renewal
 * (generally `RENEWAL_DIVISOR - 2`). Raise it if that is too thin, at one more write per lease.
 */
export const RENEWAL_DIVISOR = 3;

/**
 * Floor on the **first** delay only: below it the driver renews inline instead of setting a timer
 * it cannot trust to land in time. Not a cadence floor, and it clamps to zero, so it adds no
 * ticks; a helper that starts on time never hits it.
 */
export const MIN_RENEWAL_DELAY_MS = 50;

/** Schedule `fn` after `ms`; returns a cancel. Injected in tests. */
export type RenewalTimer = (fn: () => void, ms: number) => () => void;

const defaultTimer: RenewalTimer = (fn, ms) => {
  const handle = setTimeout(fn, ms);
  // Never hold the process open for a renewal of work nobody is waiting on.
  (handle as unknown as { unref?: () => void }).unref?.();
  return () => clearTimeout(handle);
};

export interface LeaseRenewalOptions {
  /** The board holding the claimed row. */
  collection: TaskCollectionRef;
  /** The ticket minted from this claim — renewal's ownership assertion. */
  ticket: TaskClaimTicket;
  /**
   * The task **as `claim()` committed it**. The renewal span is read off this row, so the claim's
   * lease and the driver's cadence cannot disagree.
   */
  claimedTask: Task;
  /** The ambient signal, normally `ctx.signal`; renewal stops when it aborts. */
  signal?: AbortSignal;
  /**
   * The clock renewal reasons against. **Defaults to the collection's own**, never `Date.now`:
   * `leaseUntil` was stamped on that clock. Override only in a test.
   */
  now?: () => number;
  /** Timer injection for tests. Default: an unref'd `setTimeout`. */
  timer?: RenewalTimer;
}

/**
 * A running renewal driver. Run the work under {@link signal} and
 * {@link stop} it when the work returns, on every path.
 */
export interface LeaseRenewalDriver {
  /**
   * Aborted when the substrate refuses a renewal because the row is no longer this worker's.
   *
   * It aborts at the refusal, not at the loss: up to `span / RENEWAL_DIVISOR` later. Treat it as a
   * bounded stop, not a substitute for the write fence. Compose it with the request's signal
   * (`.step(block, { abortSignal })` does); {@link withLeaseRenewal} hands its callback the
   * composition.
   */
  readonly signal: AbortSignal;
  /** Stop renewing. Idempotent, and safe to call before the first tick. */
  stop(): void;
}

/**
 * Start renewing `claimedTask`'s lease until {@link LeaseRenewalDriver.stop}.
 *
 * **The span is the one the claim committed** ({@link committedLeaseSpan}, shared with the claim
 * gate's takeover), not the one left: a late start would otherwise shrink the cadence into a
 * write storm. **The lease that is left sets the phase**: the first tick is phased against it
 * (a full span-third wait could land after the lease died), every later tick uses the span.
 *
 * It keeps a healthy worker's claim only when the driver starts with more lease left than one
 * store write takes; below that nothing can, and the work is re-run.
 */
export function startLeaseRenewal(options: LeaseRenewalOptions): LeaseRenewalDriver {
  const { collection, ticket, claimedTask } = options;
  // Called through the collection, never extracted: a custom ref's `now()` may use `this`, and
  // extracting it would throw on the first clock read with the task already claimed.
  const now = options.now ?? (() => collection.now());

  const lost = new AbortController();
  const leaseUntil = claimedTask.leaseUntil;
  const span = committedLeaseSpan(claimedTask);

  // Nothing to renew (no lease, a non-positive span, or a signal already aborted): inert, not
  // fatal; the caller's work runs unrenewed.
  if (span === undefined || span <= 0 || options.signal?.aborted === true) {
    return { signal: lost.signal, stop: () => {} };
  }

  const ticker = startTicker({
    cadenceMs: Math.max(1, Math.floor(span / RENEWAL_DIVISOR)),
    // Phased against the lease that is left. Below the floor the ticker renews at once, which makes
    // the loss of an already-dead lease prompt.
    firstDelayMs: Math.floor((leaseUntil! - now()) / RENEWAL_DIVISOR),
    now,
    timer: options.timer,
    // A cancelled request is not a live worker.
    signal: options.signal,
    tick: renew,
  });

  async function renew(): Promise<void> {
    try {
      const outcome = await collection.renewLease(
        claimedTask.id,
        now() + span!,
        { ifAllowed: true, claim: ticket }
      );
      if (ticker.stopped) return;
      if (outcome.outcome !== "declined") return;
      // A decline is the only stop condition (a throw is the unknown case), and two kinds of decline
      // mean different things to the worker.
      if (outcome.reason === "disallowed" || outcome.reason === "open-question") {
        // The row no longer takes a lease, but nobody displaced the worker: it left the leased status
        // (`disallowed`) or waits on a person with an open hold. Stop renewing, but don't abort a turn
        // that did what it meant to.
        ticker.stop();
        return;
      }
      // Every other decline means the row is not ours any more.
      ticker.stop();
      lost.abort(
        new Error(
          `[tasks] lost the claim on task "${claimedTask.id}" (${outcome.reason}) — ` +
            `its lease was not renewed in time, or it was settled by someone else.`
        )
      );
    } catch {
      // A store that threw tells us nothing about who holds the row: do not extend, do not abort, try
      // again next tick.
    }
  }

  return { signal: lost.signal, stop: ticker.stop };
}

/** What {@link startTicker} runs. */
export interface TickerOptions {
  /** The interval between ticks, on the grid the first tick starts. */
  cadenceMs: number;
  /** When the first tick falls; below {@link MIN_RENEWAL_DELAY_MS}, it runs at once. */
  firstDelayMs: number;
  /** One tick. Never run while the previous one is in flight. */
  tick: () => Promise<void>;
  /** Stops the ticker when it aborts. */
  signal?: AbortSignal;
  /** The clock the grid is phased on. */
  now: () => number;
  /** Timer injection for tests. Default: an unref'd `setTimeout`. */
  timer?: RenewalTimer;
}

/** A running {@link startTicker}. */
export interface Ticker {
  /** Stop ticking. Idempotent; a tick already in flight runs to its end. */
  stop(): void;
  /** Whether {@link stop} ran, or the signal aborted. */
  readonly stopped: boolean;
  /** Settles once no tick is in flight: after `stop()`, nothing writes once it has. */
  idle(): Promise<void>;
}

/**
 * The lease driver's timing, for any write a running request repeats while it works: ticks on a
 * fixed grid phased from the first, single-flight (a tick whose predecessor is in flight is
 * skipped), stopped on {@link Ticker.stop} or the signal, on an unref'd timer.
 *
 * Each successor is phased against when its tick was DUE, not when it finished, so a slow write
 * doesn't push the next renewal past the lease it was meant to save.
 */
export function startTicker(options: TickerOptions): Ticker {
  const { cadenceMs, now } = options;
  const timer = options.timer ?? defaultTimer;
  let stopped = false;
  let cancelTimer: (() => void) | undefined;
  let inFlight: Promise<void> | undefined;

  function stop(): void {
    if (stopped) return;
    stopped = true;
    cancelTimer?.();
    cancelTimer = undefined;
    options.signal?.removeEventListener("abort", stop);
  }

  if (options.signal?.aborted === true) stopped = true;
  else options.signal?.addEventListener("abort", stop, { once: true });

  function run(): Promise<void> {
    if (stopped || inFlight !== undefined) return Promise.resolve();
    const current = options.tick().finally(() => {
      inFlight = undefined;
    });
    inFlight = current;
    return current;
  }

  let dueAt = now();

  function schedule(delayMs: number): void {
    if (stopped) return;
    dueAt = now() + delayMs;
    cancelTimer = timer(() => {
      cancelTimer = undefined;
      void run().then(() => {
        // The successor's grid position. Floored at `MIN_RENEWAL_DELAY_MS` rather than zero so an
        // instantly failing write cannot spin.
        const nextDueAt = dueAt + cadenceMs;
        schedule(Math.max(nextDueAt - now(), MIN_RENEWAL_DELAY_MS));
      });
    }, delayMs);
  }

  if (!stopped) {
    if (options.firstDelayMs < MIN_RENEWAL_DELAY_MS) {
      void run().then(() => schedule(Math.max(dueAt + cadenceMs - now(), MIN_RENEWAL_DELAY_MS)));
    } else {
      schedule(options.firstDelayMs);
    }
  }

  return {
    stop,
    get stopped() {
      return stopped;
    },
    idle: () => inFlight ?? Promise.resolve(),
  };
}

/**
 * Run `run` while renewing the claim's lease, stopping on every path out: the convenience form of
 * {@link startLeaseRenewal} for a caller driving `claim` by hand.
 *
 * **Settle the task inside `run`.** Renewal stops when `run` returns, so a later fenced
 * `complete()`/`fail()` can be refused; otherwise use {@link startLeaseRenewal} and `stop()` after
 * the settlement.
 *
 * `run` receives the signal already composed (`options.signal` or lease loss, whichever fires
 * first), because `options.signal` stops only the driver and a worker given the bare lease signal
 * would keep spending after its request was cancelled.
 */
export async function withLeaseRenewal<T>(
  options: LeaseRenewalOptions & { run: (signal: AbortSignal) => Promise<T> }
): Promise<T> {
  const driver = startLeaseRenewal(options);
  const signal =
    options.signal === undefined
      ? driver.signal
      : AbortSignal.any([options.signal, driver.signal]);
  try {
    return await options.run(signal);
  } finally {
    driver.stop();
  }
}
