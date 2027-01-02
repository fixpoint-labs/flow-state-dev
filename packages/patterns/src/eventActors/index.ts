/**
 * eventActors pattern: actors subscribe to entry topics through glob patterns.
 * Each emitted entry files one task per matching actor, and a `taskBoard` drains
 * them concurrently. With `reEmit`, entries an actor outputs are appended and
 * dispatched in turn, up to `maxDepth`. The entry log is a separate writable
 * resource; tasks record only actor invocations.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { SequencerDefinition } from "@flow-state-dev/core";
import type {
  BlockContext,
  BlockDefinition,
  DefinedResource,
} from "@flow-state-dev/core/types";
import { z, type ZodTypeAny } from "zod";
import {
  getOrCreateTaskCollection,
  type TaskCapOptions,
  type TaskCollectionRef,
  type TaskInit,
} from "@flow-state-dev/orchestration/tasks";
import {
  resolveTaskCapDefaults,
  RETRY_BUDGET_NOT_APPLICABLE,
  type TaskWorkerRegistry,
} from "@flow-state-dev/orchestration/internal";
import { taskBoard, taskWorkerInputSchema } from "@flow-state-dev/orchestration/task-board";
import { matchTopic } from "./match-topic";
import {
  createEventActorsWorkspaceResource,
  type EventActorsWorkspaceState,
} from "./schemas";
import { createAppendEntry } from "./blocks/append-entry";

export {
  createEventActorsWorkspaceResource,
  eventActorsWorkspaceStateSchema,
} from "./schemas";
export type { EventActorsWorkspaceState } from "./schemas";
export { matchTopic, compilePattern } from "./match-topic";
export { createAppendEntry } from "./blocks/append-entry";

type EntryLike = { type: string; topic: string; body: unknown };

/**
 * Normalizes actor output (an entry, an array, or `{ entries }`) into the entries
 * it holds. Values without a string `type`, a string `topic` and a `body` are dropped.
 */
export function normalizeToEntries(output: unknown): EntryLike[] {
  if (output == null) return [];

  let raw: unknown = output;
  if (
    !Array.isArray(raw) &&
    typeof raw === "object" &&
    Array.isArray((raw as Record<string, unknown>).entries)
  ) {
    raw = (raw as Record<string, unknown>).entries as unknown[];
  }

  const candidates: unknown[] = Array.isArray(raw) ? raw : [raw];
  return candidates.filter(
    (item): item is EntryLike =>
      item != null &&
      typeof item === "object" &&
      typeof (item as Record<string, unknown>).type === "string" &&
      typeof (item as Record<string, unknown>).topic === "string" &&
      "body" in (item as Record<string, unknown>)
  );
}

export interface ActorConfig {
  /** Unique name for this actor; also the worker-registry key. */
  name: string;

  /**
   * Glob patterns over `${type}:${topic}`; at least one. `*` matches a single
   * segment, `**` any number.
   */
  watch: string[];

  /** Runs when a matching entry is emitted, with the entry itself as input. Any block kind. */
  block: BlockDefinition<any, any>;
}

export type Actor = Readonly<ActorConfig>;

/** Freeze an actor descriptor. Throws without a `watch` pattern. */
export function actor(config: ActorConfig): Actor {
  if (config.watch.length === 0) {
    throw new Error(
      `[eventActors] Actor "${config.name}" must have at least one watch pattern`
    );
  }
  return Object.freeze({ ...config });
}

export interface EventActorsWorkspaceConfig {
  /** Workspace name. */
  name: string;
  /** Entry shape, as documentation only: entries are stored unvalidated. */
  entries: ZodTypeAny;
}

/**
 * Creates the writable resource that stores the entry log, passed to
 * `eventActors` as `workspace`.
 */
export function createEventActorsWorkspace(
  _config: EventActorsWorkspaceConfig
) {
  return { workspace: createEventActorsWorkspaceResource() };
}

export interface EventActorsConfig {
  /** Pattern instance name. Block-name prefix and TaskCollection id. */
  name: string;

  /** Result of `createEventActorsWorkspace(...)`. */
  workspace: { workspace: DefinedResource };

  /** Actors to register; at least one. */
  actors: Actor[];

  /** Maximum concurrent workers in the underlying taskBoard. Default: 4. */
  concurrency?: number;

  /**
   * Append entries actors output to the workspace and dispatch them to matching actors.
   * Default: false.
   */
  reEmit?: boolean;

  /**
   * Maximum re-emission depth. At `maxDepth`, actors still run but their output is
   * appended without further dispatch. Default: 3.
   */
  maxDepth?: number;

  /**
   * Creation bounds for the internal board. Defaults 500 total, 100 enqueued; `null` for
   * unbounded on that axis.
   */
  maxTotalTasks?: number | null;
  maxEnqueuedTasks?: number | null;
}

export interface EventActorsHandle {
  /** Sequencer block: appends entry + drains matching actors. */
  emit: SequencerDefinition<any, any>;
  /** The workspace resource. Declare on your flow's `resources`. */
  workspace: DefinedResource;
  /** The registered actors (frozen). */
  actors: readonly Actor[];
}

/** Wires actors to a workspace and returns the `emit` block. Throws without an actor. */
export function eventActors(config: EventActorsConfig): EventActorsHandle {
  const {
    name,
    actors,
    concurrency = 4,
    reEmit = false,
    maxDepth = 3,
  } = config;
  const workspaceResource = config.workspace.workspace as DefinedResource<EventActorsWorkspaceState>;

  if (actors.length === 0) {
    throw new Error(
      `[eventActors] "${name}" must have at least one actor`
    );
  }

  const collectionId = `eventActors:${name}`;
  const RESOURCE_KEY = "eventedActors";
  const appendEntry = createAppendEntry(name, workspaceResource, RESOURCE_KEY);

  // Spread into both the board below and `getCollection`: each ref enforces only
  // the caps it was built with. The retry budget is opted out explicitly, because
  // these tasks set no `maxAttempts` and an omitted axis would be defaulted.
  const boardCaps = resolveTaskCapDefaults(`[eventActors] "${name}"`, {
    maxTotalTasks: config.maxTotalTasks,
    maxEnqueuedTasks: config.maxEnqueuedTasks,
    maxTotalRetries: RETRY_BUDGET_NOT_APPLICABLE,
  });

  function getCollection(ctx: BlockContext): Promise<TaskCollectionRef> {
    return getOrCreateTaskCollection({
      ctx,
      backing: "state",
      collectionId,
      ...boardCaps,
    });
  }

  /**
   * The tasks one entry would spawn, built but not inserted, so several entries go in one
   * batch.
   */
  function taskInitsFor(entry: EntryLike, depth: number): TaskInit[] {
    const topicKey = `${entry.type ?? ""}:${entry.topic ?? ""}`;
    return actors
      .filter((actor) => actor.watch.some((pattern) => matchTopic(pattern, topicKey)))
      .map((actor) => ({
        goal: `${actor.name} on ${entry.type}:${entry.topic}`,
        assignee: actor.name,
        input: entry,
        metadata: { depth, type: entry.type, topic: entry.topic },
      }));
  }

  const spawnInitialTasks = handler({
    name: `${name}-spawn-initial`,
    inputSchema: z.any(),
    resources: { [RESOURCE_KEY]: workspaceResource },
    execute: async (entry, ctx) => {
      const inits = taskInitsFor(entry, 1);
      if (inits.length === 0) return;
      const collection = await getCollection(ctx);
      await collection.createTasks(inits);
    },
  });

  const actorWrapperStateSchema = z.object({
    _taskId: z.string().optional(),
  });

  const workerRegistry: TaskWorkerRegistry = {};
  for (const a of actors) {
    workerRegistry[a.name] = buildActorWorker(a);
  }

  function buildActorWorker(a: Actor) {
    const reEmitTap = handler({
      name: `${name}-${a.name}-reemit`,
      inputSchema: z.any(),
      resources: { [RESOURCE_KEY]: workspaceResource },
      sequencerStateSchema: actorWrapperStateSchema,
      execute: async (output, ctx) => {
        if (!reEmit) return;

        const taskId = ctx.sequencer?.state._taskId;
        if (!taskId) return;

        const collection = await getCollection(ctx);
        const task = collection.get(taskId);
        const depth =
          (task?.metadata as { depth?: number } | undefined)?.depth ?? 1;

        const entries = normalizeToEntries(output);
        if (entries.length === 0) return;

        const workspaceRef = ctx.resources[RESOURCE_KEY];

        // One `createTasks` for the whole output: one call per entry could leave the
        // output partly dispatched when the board's bound is reached.
        const seen = new Set(
          workspaceRef.state.entries.map(
            (e: Record<string, unknown>) => JSON.stringify([e.type, e.topic]),
          ),
        );
        const toAppend: EntryLike[] = [];
        const inits: TaskInit[] = [];
        for (const entry of entries) {
          // Dedup on type+topic, within this batch and against the workspace.
          const key = JSON.stringify([entry.type, entry.topic]);
          if (!seen.has(key)) {
            seen.add(key);
            toAppend.push(entry);
          }
          // Not gated on the dedup: a repeated entry still spawns its actors.
          if (depth + 1 <= maxDepth) inits.push(...taskInitsFor(entry, depth + 1));
        }

        // Append before dispatching: an idle worker can run an actor the moment
        // `createTasks` returns, and it must see every entry. A dispatch refused at
        // the creation bound therefore leaves entries whose actors never ran.
        for (const entry of toAppend) {
          const wsState = workspaceRef.state;
          await workspaceRef.patchState({ entries: [...wsState.entries, entry] });
          ctx.emit.data(
            "rb-entry",
            { type: entry.type, topic: entry.topic, body: entry.body },
            { key: `entry-${wsState.entries.length}`, itemVisibility: { client: true, history: false } }
          );
        }

        if (inits.length > 0) {
          await collection.createTasks(inits);
        }
      },
    });

    const stashTaskId = handler({
      name: `${name}-${a.name}-stash`,
      inputSchema: taskWorkerInputSchema,
      sequencerStateSchema: actorWrapperStateSchema,
      execute: async (input, ctx) => {
        await ctx.sequencer!.patchState({ _taskId: input.taskId });
      },
    });

    return sequencer({
      name: `${name}-actor-${a.name}`,
      inputSchema: taskWorkerInputSchema,
      stateSchema: actorWrapperStateSchema,
    })
      .tap(stashTaskId)
      .map((input) => input.input)
      .step(a.block)
      .tap(reEmitTap);
  }

  const board = taskBoard({
    name: `${name}-board`,
    collection: { collectionId },
    ...boardCaps,
    workers: workerRegistry,
    concurrency,
    claimOrder: "fifo",
    onIdle: "complete",
  });

  const emit = sequencer({
    name: `${name}-emit`,
    inputSchema: z.any(),
    container: { component: "evented-actors" },
  })
    .tap(appendEntry)
    .tap(spawnInitialTasks)
    .step(board.drain);

  return {
    emit,
    workspace: workspaceResource,
    actors: Object.freeze([...actors]),
  };
}

