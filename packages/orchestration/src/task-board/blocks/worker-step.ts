/**
 * Build the per-iteration worker step for the Task Board pipeline: a block that takes a `Task`
 * (from `claimTask`) and produces the worker's output, composed directly via `.step(workerStep)`.
 *
 * - **Uniform worker**: the block, pre-connected with the pattern's `Task → TaskWorkerInput`
 *   adapter.
 * - **Worker registry** (`Record<assignee, block>`): each worker pre-connected the same way, under
 *   a `utility.keyedRouter` selecting by `task.assignee`; the workers keep their generic schema.
 *
 * A registry miss throws without a `defaultWorker`, reaching `recordError` through `.rescue()`
 * against this worker's own claim. With one, an unknown assignee falls to the router's `fallback`
 * natively, and an absent one through a reserved sentinel route.
 */
import { utility } from "@flow-state-dev/core";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import {
  taskSchema,
  type Task,
  type TaskCollectionRef,
  type TaskWorker,
  type TaskWorkerInput,
} from "../../tasks";
import { shownSteer } from "../../tasks/steers";
import type { ObservationLedgerView, TaskFlowPolicy } from "../../tasks/flow-policy/index";
import type { TaskWorkerRegistry } from "../../tasks/workers/types";

/**
 * True when `workers` is a single block: discriminates on the runtime `run` entry, so a registry
 * with a `"run"` key doesn't misroute.
 */
function isUniformWorker(
  workers: TaskWorker | TaskWorkerRegistry
): workers is TaskWorker {
  return typeof (workers as { run?: unknown }).run === "function";
}

/**
 * Pack a `Task` into `TaskWorkerInput`: dep outputs resolved from the collection under `deps`, and
 * the flow policy's `priorWork` selection when a policy and ledger view are supplied (`ctx` is
 * passed to its `select`).
 */
export async function packWorkerInput(
  task: Task,
  collection: TaskCollectionRef,
  opts?: {
    ctx?: BlockContext;
    flowPolicy?: TaskFlowPolicy;
    ledger?: ObservationLedgerView;
  },
): Promise<TaskWorkerInput> {
  const deps: Record<string, unknown> = {};
  if (task.deps !== undefined) {
    // A dependency has finished: a durable board reads it by id.
    await collection.load?.(task.deps);
    for (const depId of task.deps) {
      const depTask = collection.get(depId);
      if (depTask !== undefined && depTask.output !== undefined) {
        deps[depId] = depTask.output;
      }
    }
  }

  let priorWork: unknown;
  if (opts?.flowPolicy !== undefined && opts.ledger !== undefined && opts.ctx !== undefined) {
    const selected = await opts.flowPolicy.select({
      task,
      ledger: opts.ledger,
      collection,
      ctx: opts.ctx,
    });
    const obs = selected?.observations;
    const narrative = selected?.narrative;
    if ((Array.isArray(obs) && obs.length > 0) || (typeof narrative === "string" && narrative.length > 0)) {
      priorWork = selected;
    }
  }

  // Every optional field is spread conditionally, so an absent one is an absent key: a present key
  // holding `undefined` is refused by the dispatch's JSON-safety gate (`JSON.stringify` would drop
  // it and the far side would see a different shape). Keep new fields on this shape.
  return {
    taskId: task.id,
    goal: task.goal,
    ...(task.title !== undefined ? { title: task.title } : {}),
    ...(task.context !== undefined ? { context: task.context } : {}),
    ...(task.attachments !== undefined && task.attachments.length > 0 ? { attachments: task.attachments } : {}),
    ...(task.input !== undefined ? { input: task.input } : {}),
    attempts: task.attempts,
    ...(task.feedback !== undefined ? { feedback: task.feedback } : {}),
    // Every steer, taken or not: the brief a retry runs from too.
    ...(task.steers !== undefined && task.steers.length > 0
      ? { steers: task.steers.map((steer) => shownSteer(task, steer)) }
      : {}),
    // The task a follow-up follows: a `per-task` dispatch keys its session by it.
    ...(task.followUpOf !== undefined ? { followUpOf: task.followUpOf } : {}),
    ...(task.metadata !== undefined ? { metadata: task.metadata } : {}),
    ...(task.sealed !== undefined ? { sealed: task.sealed } : {}),
    ...(Object.keys(deps).length > 0 ? { deps } : {}),
    ...(priorWork !== undefined ? { priorWork } : {}),
  };
}

/**
 * Reserved `select` return that steers a task with no assignee to the router's `fallback`; used
 * only when a `defaultWorker` is configured. A registry that genuinely holds this key would take
 * those tasks instead (no such caller exists).
 */
const ABSENT_ASSIGNEE_ROUTE = "__no_assignee__";

export interface BuildWorkerStepOptions {
  /** Block-name prefix for the synthesised router (registry path only). */
  name: string;
  workers: TaskWorker | TaskWorkerRegistry;
  /**
   * Optional default worker (the delegation floor), registry path only: the router's `fallback`,
   * reached only for an unknown or absent `assignee`. Omitted, a miss throws.
   */
  defaultWorker?: TaskWorker;
  /**
   * Resolves the active board's collection; called on every claim so dep outputs come from live
   * state.
   */
  collection: (ctx: BlockContext) => Promise<TaskCollectionRef>;
  /**
   * Optional flow-policy resolver; a `{ flowPolicy, ledger }` answer stamps `priorWork`,
   * `undefined` omits it.
   */
  resolveFlowPolicy?: (ctx: BlockContext) => {
    flowPolicy: TaskFlowPolicy;
    ledger: ObservationLedgerView;
  } | undefined;
}

/**
 * A block that takes a `Task` and produces the worker's output: the uniform worker pre-connected,
 * or a `utility.keyedRouter` over pre-connected registry workers. Output is `unknown` because
 * worker outputs are heterogeneous; for a typed shape, use a uniform worker with its own
 * `outputSchema`.
 */
export function buildWorkerStep(
  options: BuildWorkerStepOptions
) {
  const { name, workers, collection: collectionFactory, resolveFlowPolicy, defaultWorker } = options;

  const packOpts = (ctx: BlockContext) => {
    if (resolveFlowPolicy === undefined) return { ctx };
    const resolved = resolveFlowPolicy(ctx);
    return resolved === undefined
      ? { ctx }
      : { ctx, flowPolicy: resolved.flowPolicy, ledger: resolved.ledger };
  };

  if (isUniformWorker(workers)) {
    return workers.connectInput<Task>(async (task, ctx) =>
      packWorkerInput(task, await collectionFactory(ctx), packOpts(ctx))
    );
  }

  // Pre-connect each worker so the router needn't thread the adaptation. Connect each worker
  // identity once: a block may appear under two keys, or as both a registry worker and the
  // `defaultWorker`, and two `connectInput` calls would yield distinct routes with one name, which
  // the router rejects. Reference-equal routes collapse to one.
  const connectedByWorker = new Map<TaskWorker, BlockDefinition<any, any>>();
  const connectOnce = (worker: TaskWorker): BlockDefinition<any, any> => {
    const existing = connectedByWorker.get(worker);
    if (existing !== undefined) return existing;
    const connected = worker.connectInput<Task>(async (task, ctx) =>
      packWorkerInput(task, await collectionFactory(ctx), packOpts(ctx))
    );
    connectedByWorker.set(worker, connected);
    return connected;
  };

  const connectedWorkers: Record<string, BlockDefinition<any, any>> = {};
  for (const [assignee, worker] of Object.entries(workers)) {
    connectedWorkers[assignee] = connectOnce(worker);
  }

  // The same adaptation for the default worker; when it aliases a registry worker it is that same
  // connected definition, so `keyedRouter` doesn't add a duplicate.
  const connectedFallback =
    defaultWorker !== undefined ? connectOnce(defaultWorker) : undefined;

  return utility.keyedRouter({
    name: `${name}-worker-router`,
    inputSchema: taskSchema,
    outputSchema: z.unknown(),
    blocks: connectedWorkers,
    ...(connectedFallback !== undefined ? { fallback: connectedFallback } : {}),
    select: (task: Task) => {
      if (task.assignee === undefined) {
        // An unknown assignee routes to `fallback` natively; an absent one has no key, so steer it, but
        // only when a floor exists.
        if (connectedFallback !== undefined) return ABSENT_ASSIGNEE_ROUTE;
        throw new Error(
          `[task-board] task "${task.id}" has no assignee, but a worker registry was supplied`
        );
      }
      return task.assignee;
    },
  });
}
