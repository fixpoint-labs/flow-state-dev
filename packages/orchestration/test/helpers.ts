/**
 * Test helpers — fake StateRef and ResourceCollectionRef so the
 * collection backings can be exercised without a full execution
 * context. The fakes implement just enough of the runtime contracts
 * for the substrate to operate.
 */
import type {
  ResourceCollectionRef,
  ResourceIndexValue,
  ResourceRef,
  StateRef,
} from "@flow-state-dev/core/types";
import type { JsonObject } from "@flow-state-dev/core";
import type { TaskChangeEvent } from "../src/tasks/collection/change-event";
import { TASK_LEDGER_INDEXES } from "../src/tasks/collection/define-task-collection";
import { readEveryTask } from "../src/tasks/helpers/every-task";

/** Captured `onChange` events for assertions in tests. */
export interface CapturedChanges {
  events: TaskChangeEvent[];
  onChange: (event: TaskChangeEvent) => void;
}

/** Build a capturing `onChange` callback for tests. */
export function createCapturedChanges(): CapturedChanges {
  const events: TaskChangeEvent[] = [];
  return {
    events,
    onChange: (event) => {
      events.push(event);
    },
  };
}

/**
 * In-memory `StateRef` that exposes the same surface as core's
 * sequencer state ref (read state, atomicState with retry).
 *
 * `atomicState` is single-threaded inside this fake — JS is single-
 * threaded — but each call re-runs the mutator under a Promise tick
 * boundary, mirroring the production behavior where contention forces
 * a retry. Tests that want to simulate concurrent writers fire two
 * `atomicState` invocations in quick succession; the implementation
 * serializes them through an internal queue so the second sees the
 * first's commit.
 */
export interface ReplayOptions<TState> {
  /**
   * Simulate losing one CAS round (FIX-995). When set, the mutation callback
   * runs once against the current state and that result is DISCARDED, this
   * hook is applied to the stored state to stand in for the concurrent writer
   * that won, and the callback runs again against that state — which commits.
   * Mirrors `runWithCAS`, which re-invokes the mutator after a conflict.
   */
  onReplay?: (state: TState) => TState;
}

export function createFakeSequencerState<TState extends Record<string, unknown>>(
  initial: TState,
  replay?: ReplayOptions<TState>
): StateRef<TState> & { __raw: () => TState } {
  let state = { ...initial };
  let version = 0;
  let busy: Promise<unknown> = Promise.resolve();

  const ref: StateRef<TState> & { __raw: () => TState } = {
    name: "fake-sequencer",
    instanceId: "fake-sequencer#0",
    input: undefined,
    get state() {
      return state as Readonly<TState>;
    },
    __raw: () => state,
    async patchState(updates: Partial<TState>) {
      await busy;
      state = { ...state, ...updates };
      version += 1;
      return true;
    },
    async setState(next: TState) {
      await busy;
      state = { ...next };
      version += 1;
      return true;
    },
    async incState(_increments: Record<string, number>) {
      // not exercised in these tests
      return true;
    },
    async pushState(_field: string, _value: unknown) {
      // not exercised in these tests
      return true;
    },
    async setStateRecord(_field: string, _key: string, _value: unknown) {
      // not exercised
      return true;
    },
    async deleteStateRecord(_field: string, _key: string) {
      // not exercised
      return true;
    },
    async atomicState(mutator) {
      const prev = busy;
      const next = (async () => {
        await prev;
        if (replay?.onReplay !== undefined) {
          // The losing attempt: its output is thrown away, exactly as a failed
          // compare-and-swap throws away the mutator's result.
          mutator(state as Readonly<TState>);
          state = replay.onReplay(state);
        }
        const update = mutator(state as Readonly<TState>);
        state = { ...state, ...update };
        version += 1;
        return true;
      })();
      busy = next.catch(() => undefined);
      return next;
    },
  };

  return ref;
}

/** A stored task's values for one of the indexes a task ledger declares (`TASK_LEDGER_INDEXES`). */
export function taskIndexValues(index: string, key: string, state: JsonObject): ResourceIndexValue[] {
  const value = (TASK_LEDGER_INDEXES as Record<string, (key: string, state: never) => unknown>)[index];
  if (value === undefined) throw new Error(`the fake collection keeps no index "${index}"`);
  const found = value(key, state as never);
  return (Array.isArray(found) ? found : [found]).filter((v): v is ResourceIndexValue => v !== undefined && v !== null);
}

/**
 * In-memory `ResourceCollectionRef` that mimics core's per-instance
 * `updateState` semantics. Stores instances in a Map; `updateState`
 * serializes per-instance through an in-flight chain so concurrent
 * `updateState` calls on the same key see each other's writes (matches
 * the production scope-state CAS behavior in spirit).
 */
export function createFakeResourceCollection<TState extends JsonObject>(
  pattern = "tasks/{id}",
  replay?: ReplayOptions<TState>
): ResourceCollectionRef<TState> {
  const instances = new Map<string, TState>();
  const inFlight = new Map<string, Promise<void>>();

  function instanceRef(key: string): ResourceRef<TState> {
    // Deliberately partial: the substrate never reaches these five.
    const instance: Omit<ResourceRef<TState>, "incState" | "pushState" | "getOrPatchState" | "writeFile" | "readFile"> = {
      path: key,
      scope: "session",
      uri: `session/${key}`,
      config: { scope: "session" } as ResourceRef<TState>["config"],
      get state() {
        return (instances.get(key) ?? ({} as TState)) as Readonly<TState>;
      },
      async patchState(updates: Partial<TState>) {
        const prev = instances.get(key) ?? ({} as TState);
        instances.set(key, { ...prev, ...updates } as TState);
      },
      async setState(next: TState) {
        instances.set(key, next);
      },
      async updateState(updater) {
        const queue = inFlight.get(key) ?? Promise.resolve();
        const next = (async () => {
          await queue;
          if (replay?.onReplay !== undefined) {
            // The losing attempt: discarded, as a failed CAS discards it.
            await updater(instances.get(key) ?? ({} as TState));
            instances.set(key, replay.onReplay(instances.get(key) ?? ({} as TState)));
          }
          const prev = instances.get(key) ?? ({} as TState);
          const updated = await updater(prev);
          instances.set(key, updated);
        })();
        inFlight.set(
          key,
          next.catch(() => undefined)
        );
        return next;
      },
      async readContentRaw() {
        return null;
      },
      async readContent() {
        return null;
      },
      async writeContent(_content: string) {
        // not exercised
      },
    };
    return instance as ResourceRef<TState>;
  }

  // Deliberately partial: the substrate never calls upsert.
  const ref: Omit<ResourceCollectionRef<TState>, "upsert"> = {
    pattern,
    scope: "session",
    config: { pattern, scope: "session", indexes: TASK_LEDGER_INDEXES } as unknown as ResourceCollectionRef<TState>["config"],
    async get(key) {
      const k = typeof key === "string" ? key : Object.values(key).join("/");
      if (!instances.has(k)) {
        throw new Error(`Resource instance "${k}" not found`);
      }
      return instanceRef(k);
    },
    async getOptional(key) {
      const k = typeof key === "string" ? key : Object.values(key).join("/");
      return instances.has(k) ? instanceRef(k) : undefined;
    },
    async create(key, initial) {
      const k = typeof key === "string" ? key : Object.values(key).join("/");
      if (instances.has(k)) {
        throw new Error(`Resource instance "${k}" already exists`);
      }
      instances.set(k, (initial ?? {}) as TState);
      return instanceRef(k);
    },
    async getOrCreate(key, initial) {
      const k = typeof key === "string" ? key : Object.values(key).join("/");
      if (!instances.has(k)) {
        instances.set(k, (initial ?? {}) as TState);
      }
      return instanceRef(k);
    },
    async list(prefix) {
      const refs: ResourceRef<TState>[] = [];
      for (const k of instances.keys()) {
        if (prefix === undefined || k.startsWith(prefix)) {
          refs.push(instanceRef(k));
        }
      }
      return refs;
    },
    // The two indexes every task ledger declares, answered by a scan as a store without index verbs does.
    async findBy(index, value) {
      return [...instances.entries()]
        .filter(([k, state]) => taskIndexValues(index, k, state).includes(value))
        .map(([k]) => instanceRef(k));
    },
    async findPage(index, value, page) {
      const keys = [...instances.entries()]
        .filter(([k, state]) => taskIndexValues(index, k, state).includes(value))
        .map(([k]) => k)
        .sort();
      if (page.order === "desc") keys.reverse();
      const after = page.after;
      const past = after === undefined ? keys : keys.filter((k) => (page.order === "desc" ? k < after : k > after));
      const taken = past.slice(0, page.limit);
      return { entries: taken.map(instanceRef), ...(taken.length === page.limit ? { next: taken[taken.length - 1] } : {}) };
    },
    async delete(key) {
      const k = typeof key === "string" ? key : Object.values(key).join("/");
      instances.delete(k);
    },
    async count() {
      return instances.size;
    },
  };

  return ref as ResourceCollectionRef<TState>;
}

/** Every task on a board, for a test's assertion: the tasks in play, then every page of its history. */
export const everyTask = readEveryTask;
