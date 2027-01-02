/**
 * How a composed worker reaches the lease-renewal driver of its claim. Kept out of
 * `./lease-renewal` because it needs `node:async_hooks`, and the browser-safe
 * `@flow-state-dev/orchestration/tasks` entry must not reach a Node built-in.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { LeaseRenewalDriver } from "./lease-renewal";

/**
 * The running driver for the claim whose async chain this call is in. Not a closure: a worker body
 * is built once and shared by every concurrent worker on a board. Not sequencer state: that is
 * validated and persisted, and an `AbortController` can be neither.
 */
const renewalScope = new AsyncLocalStorage<RenewalSlot>();

/** The per-iteration cell the driver is published through; see {@link openLeaseRenewalScope}. */
type RenewalSlot = { driver?: LeaseRenewalDriver };

/**
 * Open this worker iteration's renewal slot. Call it before the first `await` in the block that
 * claims the task.
 *
 * `enterWith` changes the current async resource. At the top of a block's body that is the
 * caller's, so the sequencer's later steps see the slot; after an `await` it is a continuation's,
 * and every reader silently gets `undefined`. Hence a slot opened first and filled later by
 * {@link stampLeaseRenewal}.
 */
export function openLeaseRenewalScope(): void {
  renewalScope.enterWith({});
}

/**
 * Publish `driver` into the slot {@link openLeaseRenewalScope} opened, so later steps can run under
 * its signal and stop it when they settle the task.
 *
 * @throws When no slot is open, after stopping `driver`: one nobody can reach renews its lease forever.
 */
export function stampLeaseRenewal(driver: LeaseRenewalDriver): void {
  const slot = renewalScope.getStore();
  if (slot === undefined) {
    driver.stop();
    throw new Error(
      `[tasks] stampLeaseRenewal() was called with no renewal scope open. ` +
        `Call openLeaseRenewalScope() before the first await in the block that ` +
        `claims the task — after an await the scope is published to nobody.`
    );
  }
  slot.driver = driver;
}

/** The renewal driver of the claim whose async chain this call is in, or `undefined` outside one. */
export function currentLeaseRenewal(): LeaseRenewalDriver | undefined {
  return renewalScope.getStore()?.driver;
}

/**
 * Run the block body that claims a task inside a fresh renewal scope, and stop the driver that body
 * stamped if it throws. Call it as the block's first statement, before any `await`
 * ({@link openLeaseRenewalScope}).
 *
 * The worker step's `onSettled` stops the driver once that step is reached. A failure between the
 * claim and that step would otherwise leave it renewing a row nobody works, which no other worker
 * could then recover. It doesn't settle the task or release the claim: the lease lapses and the
 * next worker takes the row.
 */
export async function withLeaseRenewalScope<T>(setup: () => Promise<T>): Promise<T> {
  openLeaseRenewalScope();
  try {
    return await setup();
  } catch (err) {
    currentLeaseRenewal()?.stop();
    throw err;
  }
}
