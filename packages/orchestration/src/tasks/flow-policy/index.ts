/**
 * Task flow policy. The board keeps a per-run observation ledger of every tool call (and its
 * result or error) any worker made; before dispatching a task, the configured `TaskFlowPolicy`
 * picks which observations go on the worker's `TaskWorkerInput.priorWork`. Ledger:
 * `createObservationLedger`. Policies: `flowPolicy.none()`, `declaredDepsOnly()`, `ancestors()`,
 * `recentTrajectory()`, `allCompleted()`, `compact()`, `custom(fn)`.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Task } from "../schema/task";
import type { TaskCollectionRef } from "../collection/types";

// ---------------------------------------------------------------------------
// Observation
// ---------------------------------------------------------------------------

/** One recorded tool-call observation. Cheap to copy; values are not cloned. */
export interface Observation {
  /** Monotonic sequence within the ledger; assigned on append. */
  seq: number;
  /** The Task Board collection id that owns this ledger. */
  collectionId: string;
  /** Id of the task whose worker made the call. May be absent for non-board generators. */
  taskId?: string;
  /** Stable id of the worker block / iteration that made the call. */
  workerId?: string;
  toolName: string;
  args: unknown;
  /** Set when the call succeeded (or returned a cached hit). */
  result?: unknown;
  /** Set when the call threw. Errors do NOT populate `result`. */
  error?: string;
  /** True when the call was served from the per-tool memoization cache. */
  cached: boolean;
  /** `Date.now()` at observation time. */
  ts: number;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

/** Read-only projection helpers over a ledger. Policies use this to select. */
export interface ObservationLedgerView {
  /** All observations, oldest first. Read-only snapshot. */
  all(): readonly Observation[];
  /** The most recent N observations (chronological, newest last). */
  recent(n: number): Observation[];
  /** Observations whose `taskId` is in the supplied set. */
  fromTasks(taskIds: readonly string[]): Observation[];
  /**
   * Observations from the supplied task's declared deps (and, when
   * `transitive: true`, the deps' deps). Resolved against the live
   * collection so a replan-introduced dep is honored.
   */
  fromAncestors(
    task: Task,
    collection: TaskCollectionRef,
    opts?: { transitive?: boolean },
  ): Observation[];
  /** Observations from tasks the collection currently marks `"completed"`. */
  fromCompleted(collection: TaskCollectionRef): Observation[];
  /** Token-bounded slice of the supplied observations, by a ~4 chars/token heuristic. */
  bounded(observations: Observation[], maxTokens: number): Observation[];
}

export interface ObservationLedger {
  view(): ObservationLedgerView;
  /** Append a new observation; `seq` is assigned. Returns the stored value. */
  append(o: Omit<Observation, "seq">): Observation;
  /** Drop every observation. Called by the board's run-end cleanup. */
  clear(): void;
  size(): number;
}

export function createObservationLedger(opts: {
  maxEntries?: number;
} = {}): ObservationLedger {
  const maxEntries = opts.maxEntries ?? 10_000;
  const entries: Observation[] = [];
  let nextSeq = 1;

  function view(): ObservationLedgerView {
    return {
      all: () => entries,
      recent(n) {
        if (n <= 0) return [];
        return entries.slice(Math.max(0, entries.length - n));
      },
      fromTasks(taskIds) {
        const set = new Set(taskIds);
        return entries.filter((e) => e.taskId !== undefined && set.has(e.taskId));
      },
      fromAncestors(task, collection, fromAncestorsOpts) {
        const transitive = fromAncestorsOpts?.transitive === true;
        const ancestorIds = new Set<string>();
        const stack: string[] = [...(task.deps ?? [])];
        while (stack.length > 0) {
          const id = stack.pop()!;
          if (ancestorIds.has(id)) continue;
          ancestorIds.add(id);
          if (transitive) {
            const dep = collection.get(id);
            if (dep !== undefined && Array.isArray(dep.deps)) {
              for (const d of dep.deps) stack.push(d);
            }
          }
        }
        return entries.filter(
          (e) => e.taskId !== undefined && ancestorIds.has(e.taskId),
        );
      },
      fromCompleted(collection) {
        const completedIds = new Set(
          collection.list({ status: "completed" }).map((t) => t.id),
        );
        return entries.filter(
          (e) => e.taskId !== undefined && completedIds.has(e.taskId),
        );
      },
      bounded(observations, maxTokens) {
        if (maxTokens <= 0 || observations.length === 0) return [];
        const out: Observation[] = [];
        let used = 0;
        for (let i = observations.length - 1; i >= 0; i--) {
          const o = observations[i]!;
          // safeStringify, so circular or non-JSON values don't crash the policy.
          const approx = Math.ceil(
            (safeStringify(o.args).length +
              safeStringify(o.result ?? o.error ?? "").length) /
              4,
          );
          if (used + approx > maxTokens) break;
          out.unshift(o);
          used += approx;
        }
        return out;
      },
    };
  }

  return {
    view,
    append(o) {
      const stored: Observation = { ...o, seq: nextSeq++ };
      entries.push(stored);
      if (entries.length > maxEntries) {
        entries.splice(0, entries.length - maxEntries);
      }
      return stored;
    },
    clear() {
      entries.length = 0;
    },
    size: () => entries.length,
  };
}

// ---------------------------------------------------------------------------
// TaskPriorWork & TaskFlowPolicy
// ---------------------------------------------------------------------------

/**
 * What the board stamps on `TaskWorkerInput.priorWork`: the observations, and a pre-rendered
 * `narrative` when a policy produced one.
 */
export interface TaskPriorWork {
  observations: ReadonlyArray<{
    taskId?: string;
    toolName: string;
    args: unknown;
    result?: unknown;
    error?: string;
    cached: boolean;
    ts: number;
  }>;
  /** Optional pre-rendered prompt-ready summary. */
  narrative?: string;
  /** Selection metadata for observability / DevTool. */
  meta?: {
    policy: string;
    selected: number;
    available: number;
    tokensApprox?: number;
  };
}

/**
 * Decides which observations a soon-to-dispatch worker sees on `priorWork`; `select` runs once per
 * dispatch with the live ledger view and the task.
 */
export interface TaskFlowPolicy {
  /** Human-readable label stamped on `priorWork.meta.policy`. */
  readonly name: string;
  select(args: {
    task: Task;
    ledger: ObservationLedgerView;
    collection: TaskCollectionRef;
    ctx: BlockContext;
  }): TaskPriorWork | Promise<TaskPriorWork>;
}

// ---------------------------------------------------------------------------
// Built-in policies
// ---------------------------------------------------------------------------

function toPriorWork(
  name: string,
  observations: Observation[],
  available: number,
): TaskPriorWork {
  return {
    observations: observations.map((o) => ({
      taskId: o.taskId,
      toolName: o.toolName,
      args: o.args,
      ...(o.result !== undefined ? { result: o.result } : {}),
      ...(o.error !== undefined ? { error: o.error } : {}),
      cached: o.cached,
      ts: o.ts,
    })),
    meta: { policy: name, selected: observations.length, available },
  };
}

function none(): TaskFlowPolicy {
  return {
    name: "none",
    select: () => ({ observations: [], meta: { policy: "none", selected: 0, available: 0 } }),
  };
}

function declaredDepsOnly(): TaskFlowPolicy {
  return {
    name: "declaredDepsOnly",
    select: ({ task, ledger }) => {
      const all = ledger.all();
      if (task.deps === undefined || task.deps.length === 0) {
        return toPriorWork("declaredDepsOnly", [], all.length);
      }
      const selected = ledger.fromTasks(task.deps);
      return toPriorWork("declaredDepsOnly", selected, all.length);
    },
  };
}

function ancestors(opts: { transitive?: boolean } = {}): TaskFlowPolicy {
  return {
    name: "ancestors",
    select: ({ task, ledger, collection }) => {
      const selected = ledger.fromAncestors(task, collection, opts);
      return toPriorWork("ancestors", selected, ledger.all().length);
    },
  };
}

function recentTrajectory(opts: { n: number; maxTokens?: number }): TaskFlowPolicy {
  return {
    name: "recentTrajectory",
    select: ({ ledger }) => {
      let selected = ledger.recent(opts.n);
      if (opts.maxTokens !== undefined) {
        selected = ledger.bounded(selected, opts.maxTokens);
      }
      return toPriorWork("recentTrajectory", selected, ledger.all().length);
    },
  };
}

function allCompleted(opts: { maxTokens?: number } = {}): TaskFlowPolicy {
  return {
    name: "allCompleted",
    select: ({ ledger, collection }) => {
      let selected = ledger.fromCompleted(collection);
      if (opts.maxTokens !== undefined) {
        selected = ledger.bounded(selected, opts.maxTokens);
      }
      return toPriorWork("allCompleted", selected, ledger.all().length);
    },
  };
}

/**
 * Keeps the most recent N observations verbatim and drops older ones. `summarizer` is accepted
 * for forward compatibility and not yet used.
 */
function compact(opts: { recentN: number; summarizer?: unknown }): TaskFlowPolicy {
  return {
    name: "compact",
    select: ({ ledger }) => {
      const all = ledger.all();
      const recent = ledger.recent(opts.recentN);
      return toPriorWork("compact", recent, all.length);
    },
  };
}

function custom(
  selectFn: TaskFlowPolicy["select"],
  label = "custom",
): TaskFlowPolicy {
  return { name: label, select: selectFn };
}

/** Built-in flow policies, e.g. `flowPolicy.recentTrajectory({ n: 8 })`. */
export const flowPolicy = {
  none,
  declaredDepsOnly,
  ancestors,
  recentTrajectory,
  allCompleted,
  compact,
  custom,
};

// ---------------------------------------------------------------------------
// Format helper
// ---------------------------------------------------------------------------

/**
 * Render prior-work observations for a worker prompt as a Markdown-ish list:
 * `[#seq] toolName(args) → result | error`, under a header naming the source task.
 */
export function formatPriorWork(priorWork: TaskPriorWork): string {
  if (priorWork.observations.length === 0) return "";
  const lines = priorWork.observations.map((o, i) => {
    const head = o.taskId !== undefined ? `[${o.taskId}] ` : "";
    const argStr = truncate(safeStringify(o.args), 200);
    const resultStr =
      o.error !== undefined
        ? `error: ${truncate(o.error, 200)}`
        : `result: ${truncate(safeStringify(o.result), 400)}`;
    const cachedFlag = o.cached ? " (cached)" : "";
    return `- ${head}${o.toolName}(${argStr}) → ${resultStr}${cachedFlag}`;
  });
  return ["Prior work in this run:", ...lines].join("\n");
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}
