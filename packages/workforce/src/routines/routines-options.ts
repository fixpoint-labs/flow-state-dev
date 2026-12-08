// FIX-2614.
/**
 * The routine options an installation's `hireWorkforce` was given, kept per
 * installation so the routines capability a worker flow uses reads them
 * without being told twice. A worker flow is built before `hireWorkforce`
 * runs, so the capability reads them when a verb runs, not when it is built.
 */
import type { ScheduleIndex, ScheduleIndexEntry } from "@flow-state-dev/scheduled";
import type { SubscriptionProvider } from "../subscriptions/subscribe";

/** The options the capability reads: the schedule index and the providers. */
export interface RoutinesReach {
  readonly index?: ScheduleIndex;
  readonly providers?: readonly SubscriptionProvider[];
  // FIX-2536.
  /** Polling, when the app polls: its own schedule index (one index ticks one flow) and the default cadence. */
  readonly poll?: { readonly index: ScheduleIndex; readonly everyMinutes?: number };
  /**
   * The app's declared routines: each worker request's seed writes them for
   * its user, and a poll ends a declared event routine whose entry left config.
   */
  readonly declared?: readonly import("./routines").DeclaredRoutine[];
}

/** The providers and declared routines `installation`'s `hireWorkforce` was given, as the seed reads them; empty before it runs. */
export function routineSeedOptionsOf(installation: object): Pick<RoutinesReach, "providers" | "declared"> {
  const reach = given.get(installation);
  return { ...(reach?.providers !== undefined ? { providers: reach.providers } : {}), ...(reach?.declared !== undefined ? { declared: reach.declared } : {}) };
}

const given = new WeakMap<object, RoutinesReach>();

/** Keep `options` for `installation`. `hireWorkforce`'s `routines` calls it. */
export function setRoutinesReach(installation: object, options: RoutinesReach): void {
  given.set(installation, options);
}

/** The declared routines' ids `installation`'s `hireWorkforce` was given; none before it runs. */
export function routineDeclaredOf(installation: object): readonly { readonly id: string }[] {
  return given.get(installation)?.declared ?? [];
}

/** Whether `installation`'s `hireWorkforce` was given polling. */
export function routinePollingOn(installation: object): boolean {
  return given.get(installation)?.poll !== undefined;
}

/** `installation`'s polling index: the one its `hireWorkforce` was given in `routines.poll`, and otherwise nothing. */
export function routinePollIndexOf(installation: object): ScheduleIndex {
  const index = () => given.get(installation)?.poll?.index;
  return {
    upsert: async (entry: ScheduleIndexEntry) => {
      await index()?.upsert(entry);
    },
    ensure: async (entry: ScheduleIndexEntry) => {
      await index()?.ensure(entry);
    },
    remove: async (id) => {
      await index()?.remove(id);
    },
    claimDue: async (now, limit) => (await index()?.claimDue(now, limit)) ?? []
  };
}

/** `installation`'s default polling cadence, in minutes: `routines.poll.everyMinutes`, else 5. */
export function routinePollMinutesOf(installation: object): number {
  return given.get(installation)?.poll?.everyMinutes ?? 5;
}

/** The providers `installation`'s `hireWorkforce` was given; none before it runs. */
export function routineProvidersOf(installation: object): readonly SubscriptionProvider[] {
  return given.get(installation)?.providers ?? [];
}

/**
 * A schedule index that forwards to the one `installation`'s `hireWorkforce`
 * was given, when it was given one, and otherwise does nothing: a clock
 * routine a worker saves is mirrored exactly as one the roster saves.
 */
export function routineIndexOf(installation: object): ScheduleIndex {
  const index = () => given.get(installation)?.index;
  return {
    upsert: async (entry: ScheduleIndexEntry) => {
      await index()?.upsert(entry);
    },
    ensure: async (entry: ScheduleIndexEntry) => {
      await index()?.ensure(entry);
    },
    remove: async (id) => {
      await index()?.remove(id);
    },
    claimDue: async (now, limit) => (await index()?.claimDue(now, limit)) ?? []
  };
}
