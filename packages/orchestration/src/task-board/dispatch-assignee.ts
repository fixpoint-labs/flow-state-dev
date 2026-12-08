/**
 * The dispatcher assignee: how a board dispatches a row. A `dispatcher({ type: "task" })` at an
 * assignee position (on a `mode: "delegation"` board) routes each row claimed for that assignee to
 * a child session, into the block the flow declares at `flow.task.actions[action]`. This module
 * only reads assignees (a bare block runs inline, a dispatcher dispatches, anything else is
 * refused) and makes the construction-time refusals; execution is `blocks/dispatch-task.ts` and
 * `task-entry.ts`.
 *
 * The dispatcher's `session` policy decides which child session a row runs in:
 *
 * | `session`         | keyed on                                   | use it when |
 * |-------------------|--------------------------------------------|-------------|
 * | `"per-task"`      | the task id                                | work is independent — a checkout per issue |
 * | `"per-worker"`    | this assignee, one child per claiming session  | the worker should remember what it already did |
 * | `{ key: fn }`     | a value the function reads off the task    | one issue across spec, implement and review |
 * | `{ by: fn }`      | per row: a key, or an existing session's id | some rows run apart, others join a running session |
 *
 * The entry is a string `action`, or `{ among, by }` picking a declared name per row. A shared
 * session serialises its rows: `defineFlow` defaults such an entry to `queue` concurrency.
 */
import { type DispatchHandle } from "@flow-state-dev/core";
import { getBaseCapability } from "@flow-state-dev/core/capability";
import type { BlockDefinition, DispatchAddress, TaskDispatchInput } from "@flow-state-dev/core/types";
import type { TaskWorker } from "../tasks";
import type { TaskWorkerInput, TaskWorkerRegistry } from "../tasks/workers/types";
import type { TaskBoardBacking } from "./index";

/** The address a `dispatcher({ type: "task" })` assignee carries: its entry and session policy. */
export type TaskAssigneeAddress = Extract<DispatchAddress, { type: "task" }>;

/** The block `dispatcher({ type: "task" })` builds: its input is the claim envelope. */
export type TaskDispatcherBlock = BlockDefinition<any, any, TaskDispatchInput, DispatchHandle>;

/** What a board assignee holds: a worker that runs inline, or a task dispatcher that dispatches. */
export type TaskAssignee<TIn = unknown, TOut = unknown> = TaskWorker<TIn, TOut> | TaskDispatcherBlock;

/**
 * Any one assignee, whatever its payload and output: what a registry value or `defaultWorker`
 * may hold. Not `TaskAssignee`, because block types are invariant under `strictFunctionTypes`;
 * payload and output are `any`, the rest of the envelope stays checked.
 */
export type AnyTaskAssignee =
  | TaskWorker<any, any>
  | BlockDefinition<any, any, TaskWorkerInput<any> & { input: any }, any>
  | TaskDispatcherBlock;

/**
 * A worker registry whose values may also be task dispatchers. Not parameterized by the board's
 * payload types: registry workers each declare their own.
 */
export type TaskAssigneeRegistry = Record<string, AnyTaskAssignee>;

/** True when `block` carries a `task` address, so it dispatches rather than runs inline. */
export function isTaskDispatcher(block: unknown): block is TaskWorker & { dispatch: TaskAssigneeAddress } {
  if (typeof block !== "object" || block === null) return false;
  const candidate = block as { run?: unknown; dispatch?: { type?: unknown } };
  return typeof candidate.run === "function" && candidate.dispatch?.type === "task";
}

/** One assignee that dispatches: its assignee name and the address it carries. */
export interface DispatchingAssignee {
  /**
   * The assignee's name (the row's `assignee`, which addresses the dispatch). Empty at a uniform or
   * floor position.
   */
  name: string;
  /**
   * Where the dispatcher sat: a named assignee, the uniform `workers` block, the `defaultWorker`
   * fallback, or a plan board's `newSession` (rows filed `session: "new"`).
   */
  kind: "named" | "uniform" | "floor" | "newSession";
  /** `assignee:<name>`, `uniform`, `floor` or `newSession` — the readable form, for refusals. Never branched on. */
  label: string;
  dispatch: TaskAssigneeAddress;
}

/**
 * Read one assignee's value: its block and, for a task dispatcher, its address. Anything else is
 * refused.
 */
function resolveWorkerSlot(
  slot: unknown,
  where: string
): { block: TaskWorker; dispatch?: TaskAssigneeAddress } {
  if (isTaskDispatcher(slot)) return { block: slot, dispatch: slot.dispatch };
  if (typeof slot === "object" && slot !== null && typeof (slot as { run?: unknown }).run === "function") {
    return { block: slot as TaskWorker };
  }
  const fix =
    `An assignee is a block. To run it inline, put the block there; to dispatch it, put a ` +
    `\`dispatcher({ action, session })\` there and declare the block on the flow ` +
    `as \`tasks: { [target]: { block } }\`.`;
  throw new Error(`[task-board] ${where} is not a block (got ${describe(slot)}). ${fix}`);
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  return `an object with keys ${JSON.stringify(Object.keys(value))}`;
}

/**
 * Flatten a board's worker declarations into the blocks the drain composes (a dispatcher is a
 * block like any other) and the assignees that dispatch. A dispatcher at a uniform or floor
 * position is collected with an empty name, for {@link assertDispatchBoardSupported} to refuse.
 */
export function resolveWorkerSlots(config: {
  name: string;
  workers: TaskWorker | TaskAssigneeRegistry;
  defaultWorker?: TaskWorker;
}): {
  /** Ready for `buildWorkerStep` — bare values untouched. */
  workers: TaskWorker | TaskWorkerRegistry;
  defaultWorker?: TaskWorker;
  dispatchers: DispatchingAssignee[];
  /** The named assignees that run in the drain: named, and not a dispatcher. */
  inline: string[];
} {
  const dispatchers: DispatchingAssignee[] = [];
  const inline: string[] = [];
  const take = (
    name: string,
    kind: DispatchingAssignee["kind"],
    label: string,
    resolved: { block: TaskWorker; dispatch?: TaskAssigneeAddress }
  ) => {
    if (resolved.dispatch === undefined) {
      if (kind === "named") inline.push(name);
      return;
    }
    dispatchers.push({ name, kind, label, dispatch: resolved.dispatch });
  };

  let workers: TaskWorker | TaskWorkerRegistry;
  if (typeof (config.workers as { run?: unknown }).run === "function") {
    const resolved = resolveWorkerSlot(config.workers, `"${config.name}" workers`);
    workers = resolved.block;
    take("", "uniform", "uniform", resolved);
  } else {
    const registry: TaskWorkerRegistry = {};
    for (const [assignee, slot] of Object.entries(config.workers as Record<string, unknown>)) {
      const resolved = resolveWorkerSlot(slot, `"${config.name}" assignee "${assignee}"`);
      registry[assignee] = resolved.block;
      take(assignee, "named", `assignee:${assignee}`, resolved);
    }
    workers = registry;
  }

  let defaultWorker: TaskWorker | undefined;
  if (config.defaultWorker !== undefined) {
    const resolved = resolveWorkerSlot(config.defaultWorker, `"${config.name}" defaultWorker`);
    defaultWorker = resolved.block;
    take("", "floor", "floor", resolved);
  }

  return {
    workers,
    ...(defaultWorker !== undefined ? { defaultWorker } : {}),
    dispatchers,
    inline,
  };
}

/**
 * Read a block's authored `sessionStateSchema`: the builders spread the whole config onto
 * `BlockDefinition.config`, though its type omits it.
 */
function authoredSessionStateSchema(
  block: TaskWorker
): { schema: unknown; capability?: string } | undefined {
  const config = block.config as
    | { sessionStateSchema?: unknown; __resolvedCapabilities?: unknown[] }
    | undefined;
  if (config?.sessionStateSchema !== undefined) return { schema: config.sessionStateSchema };
  // A capability's top-level schema applies whenever it is used (a preset's is conditional, so not
  // walked).
  for (const ref of config?.__resolvedCapabilities ?? []) {
    const base = getBaseCapability(ref as Parameters<typeof getBaseCapability>[0]);
    if (base.sessionStateSchema !== undefined) {
      return { schema: base.sessionStateSchema, capability: base.name };
    }
  }
  return undefined;
}

/**
 * The first block at or under `root` that authors a session-state schema. A dispatched block is
 * often a sequencer or router whose step declares it, running in the child's session like the root.
 */
function nestedSessionStateSchema(
  root: TaskWorker
): { block: { name: string }; schema: unknown; capability?: string } | undefined {
  const seen = new Set<unknown>();
  const queue: unknown[] = [root];
  while (queue.length > 0) {
    const block = queue.pop();
    if (block == null || seen.has(block)) continue;
    seen.add(block);
    const authored = authoredSessionStateSchema(block as TaskWorker);
    if (authored !== undefined) {
      return { block: block as { name: string }, ...authored };
    }
    for (const child of (block as { childBlocks?: unknown[] }).childBlocks ?? []) {
      queue.push(child);
    }
  }
  return undefined;
}

/**
 * Construction-time refusals for a board with at least one dispatcher assignee, all by name and
 * loud: a board that quietly runs dispatched work on a backing that cannot settle it fails only
 * after the first restart.
 *
 * @throws {Error} naming the board, the offending declaration, and the fix.
 */
export function assertDispatchBoardSupported(options: {
  name: string;
  boardId: string | undefined;
  backing: TaskBoardBacking;
  dispatchers: readonly DispatchingAssignee[];
}): void {
  const { name, boardId, backing, dispatchers } = options;
  if (dispatchers.length === 0) return;

  const declared = dispatchers.map((assignee) => assignee.label).join(", ");

  // A dispatch is addressed by the row's assignee; a uniform worker stands in for every row, so it
  // has none.
  const unnamed = dispatchers.filter((assignee) => assignee.kind === "uniform");
  if (unnamed.length > 0) {
    throw new Error(
      `[task-board] "${name}" holds a task dispatcher at ${unnamed.map((s) => s.label).join(", ")}, ` +
        `but a uniform worker cannot dispatch — a dispatch is addressed by the task's assignee. ` +
        `Declare it under \`workers: { <name>: dispatcher({ action, session }) }\`, or as the ` +
        `\`defaultWorker\`, which hands each task over under the assignee it names.`
    );
  }

  // The child session id and the gate are derived from `boardId`, so it lands in persisted keys;
  // `name` and a factory board's `collectionId` are not unique enough to stand in.
  if (boardId === undefined || boardId.length === 0) {
    throw new Error(
      `[task-board] "${name}" dispatches assignees (${declared}) but has no boardId — a board ` +
        `that dispatches needs an explicit, stable boardId because it is hashed into the ` +
        `child session id and scopes the claim gate its entries run behind. Renaming it ` +
        `re-keys live child sessions.`
    );
  }

  // Only `backing: "resource"` is durable; on any other, nothing could settle or observe the
  // dispatched row.
  if (backing !== "resource") {
    throw new Error(
      `[task-board] "${name}" dispatches assignees (${declared}) on a ${backing}-backed ` +
        `collection — dispatched work outlives the request that claimed it, so the board ` +
        `must be durable. Pass a defineTaskCollection() to \`collection\`.`
    );
  }

}

/**
 * The refusal the claim gate applies to its entry block at `defineFlow`. A dispatched block may
 * share its session with other rows, and two blocks declaring one session-state key with
 * different shapes would corrupt each other silently, so keep the block's state on the task.
 *
 * @throws {Error} naming the board, the entry, the block, and the fix.
 */
export function assertDispatchEntrySupported(options: {
  name: string;
  /** The entry's name on the flow. */
  target: string;
  block: TaskWorker;
}): void {
  const { name, target, block } = options;
  const authored = nestedSessionStateSchema(block);
  if (authored === undefined) return;
  const via =
    authored.capability !== undefined
      ? `, via capability "${authored.capability}"`
      : "";
  const where =
    authored.block.name === block.name
      ? `("${block.name}"${via})`
      : `("${block.name}", via composed block "${authored.block.name}"${via})`;
  throw new Error(
    `[task-board] "${name}" dispatches to task entry "${target}" ${where}, which declares ` +
      `sessionStateSchema — a dispatched block runs in a child session it may share with ` +
      `other tasks, where two blocks choosing the same key with different shapes corrupt ` +
      `each other with no error. Keep the block's state on the task instead.`
  );
}
