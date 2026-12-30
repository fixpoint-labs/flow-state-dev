/**
 * `defineTaskCollection`: declare a durable, resource-backed task collection in one line, like
 * `defineSkillsCollection` / `defineScheduleCollection`. Tasks live as instances of a
 * parameterized resource collection (`<id>/**`) at `session` / `user` / `org` scope, so they
 * survive across turns; pass the result to `taskBoard({ collection })` and the board registers
 * and resolves it. The value is a real resource collection plus a `__taskCollection` marker.
 *
 * @example
 *   const todos = defineTaskCollection({
 *     id: "todos",
 *     scope: "user",
 *     stateSchema: z.object({ topic: z.string() }),
 *   });
 *   const board = taskBoard({ name: "todos", collection: todos, workers });
 */

import type { HookDefinition } from "@flow-state-dev/core";
import {
  defineResourceCollection,
  type BlockContext,
  type DefinedResourceCollection,
  type ResourceScope,
} from "@flow-state-dev/core/types";
import { z, type ZodTypeAny } from "zod";
import { taskSchema, type Task } from "../schema/task";
import type { TaskEnding, TaskEndingRecorder } from "./ending";
import type { TaskSettingsSupport } from "./filing";
import { assertSafeCollectionId } from "./safe-key";
import type { DeclaredDelivery } from "../notice/delivery";
import { taskPhases } from "./phase";

/** The declared index every task ledger keeps on `Task.parent`: a task's children in one read. */
export const TASK_PARENT_INDEX = "parent";

/**
 * The declared index every task ledger keeps on a task's phase (`./phase`): a request reads a
 * board's `open` and `owed` rows through it, and history pages its `finished` ones.
 */
export const TASK_PHASE_INDEX = "phase";

/**
 * The declared index every task ledger keeps on `Task.causedBy`: the tasks an ending cancelled,
 * read by id when its notice names them, never by reading the board.
 */
export const TASK_CAUSE_INDEX = "causedBy";

/**
 * The declared index every task ledger keeps on the session a task ran in (`Task.run.sessionId`):
 * the rows of one session, finished ones included, read without reading the board.
 */
export const TASK_RUN_SESSION_INDEX = "runSession";

/**
 * The declared index every task ledger keeps on `Task.followUpOf`: a task's follow-ups, finished
 * ones included, read without reading the board, so a task's read shows its latest result.
 */
export const TASK_FOLLOW_UP_INDEX = "followUpOf";

/** A string field of a row, as an index value: absent when the row has none. */
const stringField = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * The indexes every task ledger declares, and the resource backing refuses a collection without:
 * a task's children by `parent` (`listTasks({ under })`, on this board or, for a board kept per
 * session, across the owner's sessions); its phase, so a request reads the tasks in play and
 * never the whole board; and the task that cancelled it, so an ending's notice names what it
 * cancelled.
 */
export const TASK_LEDGER_INDEXES = {
  [TASK_PARENT_INDEX]: (_key: string, state: { parent?: unknown }) => stringField(state.parent),
  [TASK_PHASE_INDEX]: (_key: string, state: Task) => taskPhases(state),
  [TASK_CAUSE_INDEX]: (_key: string, state: { causedBy?: unknown }) => stringField(state.causedBy),
  [TASK_RUN_SESSION_INDEX]: (_key: string, state: { run?: { sessionId?: unknown } | null }) => stringField(state.run?.sessionId),
  [TASK_FOLLOW_UP_INDEX]: (_key: string, state: { followUpOf?: unknown }) => stringField(state.followUpOf),
};

/**
 * Refuse a collection that isn't a task ledger: one without the indexes a board reads it by.
 *
 * @throws naming the collection and the index it lacks.
 */
export function assertTaskLedgerIndexes(collectionId: string, config: { readonly indexes?: Readonly<Record<string, unknown>> }): void {
  for (const name of Object.keys(TASK_LEDGER_INDEXES)) {
    if (config.indexes?.[name] === undefined) {
      throw new Error(
        `[tasks] collection "${collectionId}" declares no "${name}" index, so a board can't read it without reading every task. ` +
          `Declare a task ledger with defineTaskCollection, which keeps the indexes a board reads it by.`
      );
    }
  }
}

/**
 * The resource-instance schema for a durable task: the whole `Task`, with `input` narrowed to the
 * caller's schema. `input` stays `.optional()` so an omitted payload round-trips as omitted.
 */
export function taskEnvelopeSchema(inputSchema: ZodTypeAny): ZodTypeAny {
  return taskSchema.extend({ input: inputSchema.optional() });
}

/**
 * A durable task collection: a `DefinedResourceCollection` (brand preserved) plus a marker
 * carrying its literal id.
 */
export type DefinedTaskCollection<
  TScope extends ResourceScope = ResourceScope,
  TShared extends boolean = boolean,
> = DefinedResourceCollection & {
  /** The scope the ledger lives in, as declared: a board kept per session (`"session"`) can be reached in another session. */
  readonly scope: TScope;
  /** Whether a session-scoped ledger keeps one board for its whole lineage, as declared. */
  readonly sharedToLineage?: TShared;
  readonly __taskCollection: {
    readonly id: string;
    /** Present when every ending written to the ledger goes through a recorder. */
    readonly recordEnding?: TaskEndingRecorder;
    /** Present when the ledger honours filing settings beyond the defaults. */
    readonly settings?: TaskSettingsSupport;
    /** Present when the ledger's tasks file work elsewhere that a cascade cancels. */
    readonly cascadeFiled?: DeclaredFiledCascade;
    /**
     * Present when a board hands the ledger's rows out: each ending
     * owes its filer a notice. Declared, or set by a board with a task
     * dispatcher (`markDelegating`).
     */
    delivery?: DeclaredDelivery;
  };
};

/**
 * A ledger's payer for the tasks its tasks filed, as declared:
 * `pay` takes the running context, bound when the ledger is resolved.
 */
export interface DeclaredFiledCascade {
  /**
   * Whether this ending owes the filed half: a pure function of the row as
   * the ending writes it, run inside that write and possibly more than once.
   */
  readonly owes: (row: Task, ending: TaskEnding) => boolean;
  /**
   * Cancel the open tasks `row` filed, in the running context. `true` once
   * paid; `false` leaves the cascade owed, for the next touch past its due
   * time.
   */
  readonly pay: (ctx: BlockContext, row: Task) => Promise<boolean>;
}

export interface DefineTaskCollectionOptions<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TScope extends ResourceScope = ResourceScope,
  TShared extends boolean = boolean,
> {
  /**
   * Literal collection id: the resource pattern (`<id>/**`), the `ctx.resources` key and the
   * board's `collectionId`. A single plain segment (no pattern tokens, `/` or prototype names).
   */
  id: string;
  /** Intrinsic scope the collection lives in — `"session"`, `"user"`, or `"org"`. */
  scope: TScope;
  /**
   * Give a `session`-scoped board one ledger across the session lineage, so a dispatched row's child
   * session settles against the dispatching session's rows. Session scope only.
   */
  sharedToLineage?: TShared;
  /**
   * Called inside every write that records how a task ended (completion, failure, park, cancel, and
   * the claim path settling a row whose worker died too often); the `metadata` it returns lands
   * with the ending, so a debt the ending creates can't be lost. Must be pure: a write that loses a
   * version race runs it again. See `TaskEnding`.
   */
  recordEnding?: TaskEndingRecorder;
  /**
   * The filing settings this ledger honours beyond the defaults, e.g. `session: ["new", "ongoing"]`
   * or `resultTo: ["filer", "conversation"]`. A filing with an unlisted value is refused.
   */
  settings?: TaskSettingsSupport;
  /**
   * The ledger's payer for tasks a task on it filed elsewhere: an ending that fails, retries or
   * cancels owes a cascade when `owes` says so, paid by `pay` at once and again once past due.
   */
  cascadeFiled?: DeclaredFiledCascade;
  /**
   * How the ledger's endings reach the sessions that filed them. A board with a task dispatcher
   * supplies the defaults when none is declared.
   */
  delivery?: DeclaredDelivery;
  /**
   * The delivery points this ledger carries, of the two orchestration raises
   * (`../notice/points`): `taskUndeliverableHook` and
   * `midwayQuestionAskedHook`, from `@flow-state-dev/orchestration/internal`.
   * Every flow that declares the ledger places them, and every block that
   * writes it raises them, so a kit's fill reaches each moment from any
   * writer. None carried: none raised.
   */
  carries?: readonly HookDefinition<any, any>[];
  /** Schema for each task's `input` payload (the worker's typed payload). Defaults to `z.unknown()`. */
  stateSchema?: TInputSchema;
  /** Maximum number of tasks retained in the collection. Optional. */
  maxInstances?: number;
}

/**
 * Define a durable, resource-backed task collection. See module doc.
 */
export function defineTaskCollection<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  const TScope extends ResourceScope = ResourceScope,
  const TShared extends boolean = false,
>(
  options: DefineTaskCollectionOptions<TInputSchema, TScope, TShared>
): DefinedTaskCollection<TScope, TShared> {
  assertSafeCollectionId(options.id);
  // A ledger kept per partition is now a session-scoped ledger, a board per session.
  if ((options as { partitionBy?: unknown }).partitionBy !== undefined) {
    throw new Error(
      `[tasks] defineTaskCollection "${options.id}": partitionBy is gone. A board kept per conversation ` +
        `is a session-scoped ledger (scope: "session"); another session's board is reached with ` +
        `ctx.fns.<name>.at({ session }).`
    );
  }
  // A midway question is a point the ledger carries now (FIX-3143), not a delivery callback.
  if ((options.delivery as { onMidwayQuestion?: unknown } | undefined)?.onMidwayQuestion !== undefined) {
    throw new Error(
      `[tasks] defineTaskCollection "${options.id}": delivery.onMidwayQuestion is gone. Carry the point instead, ` +
        `carries: [midwayQuestionAskedHook] (from @flow-state-dev/orchestration/internal), and fill it from a kit.`
    );
  }
  if (options.recordEnding !== undefined && typeof options.recordEnding !== "function") {
    throw new Error(
      `[tasks] defineTaskCollection "${options.id}": recordEnding must be a function of the task and its ending`
    );
  }

  // Typed as a bare `ZodTypeAny` so the extended schema doesn't inflate the const-generic inference.
  const envelope: ZodTypeAny = taskEnvelopeSchema(
    (options.stateSchema ?? z.unknown()) as ZodTypeAny
  );

  const collection = defineResourceCollection({
    // `<id>/**`, not `<id>/*`: task ids may contain slashes, and must round-trip here as on the state
    // backing.
    pattern: `${options.id}/**`,
    scope: options.scope,
    stateSchema: envelope,
    indexes: TASK_LEDGER_INDEXES,
    ...(options.sharedToLineage !== undefined
      ? { sharedToLineage: options.sharedToLineage }
      : {}),
    ...(options.maxInstances !== undefined
      ? { maxInstances: options.maxInstances }
      : {}),
    // A ledger loads on first read, not at request start: a request reads the rows it asks for (the
    // tasks in play, a row by id, a page of history), never the whole board. A write landing between
    // request start and that read is in what the run reads; a board that skips a trigger behind a
    // not-yet-started run relies on that.
    prefetchMode: "lazy" as const,
  });

  return Object.assign(collection, {
    // One placement per point, read once here: core's walk finds them on the declaration.
    ...(options.carries !== undefined ? { __hookBlocks: options.carries.map((hook) => hook.block) } : {}),
    __taskCollection: {
      id: options.id,
      ...(options.recordEnding !== undefined ? { recordEnding: options.recordEnding } : {}),
      ...(options.settings !== undefined ? { settings: options.settings } : {}),
      ...(options.cascadeFiled !== undefined ? { cascadeFiled: options.cascadeFiled } : {}),
      ...(options.delivery !== undefined ? { delivery: options.delivery } : {}),
    },
  }) as unknown as DefinedTaskCollection<TScope, TShared>;
}

/** The flow resources that install `ledger`: the ledger alone, under its id. */
export function taskLedgerResources(ledger: DefinedTaskCollection): Record<string, DefinedResourceCollection> {
  return { [ledger.__taskCollection.id]: ledger };
}

/**
 * A ledger that keeps one board per session: session-scoped, and not shared
 * to a lineage. The boards `ctx.fns.<name>.at({ session })` names and
 * `ctx.fns.<name>.acrossSessions()` reads, and the only ledgers a claim names
 * a session on.
 */
export type PerSessionLedger = DefinedTaskCollection<"session", false>;

/**
 * Whether `ledger` keeps one board per session ({@link PerSessionLedger}). The
 * one guard the board's reach, a ref's `session` and a claim's session are
 * decided by; `TaskBoardReach` is its type.
 */
export function keepsBoardPerSession(ledger: DefinedTaskCollection): ledger is PerSessionLedger {
  return ledger.scope === "session" && ledger.sharedToLineage !== true;
}

/**
 * Ledgers whose assignee is frozen while an attempt holds a task. The policy belongs to the
 * ledger declaration, not a ref: `getOrCreateTaskCollection` builds a fresh wrapper per
 * resolution, so a per-ref option would leave other resolutions unguarded. Keyed by object
 * identity, since ids are per-flow strings.
 *
 * Declaration identity is not storage identity: one declaration reused across flows with
 * disjoint storage freezes both (over-reach), and two declarations of one id at a non-isolated
 * scope don't share a freeze (under-reach). Fixing that needs the effective storage binding,
 * which only the flow's resource installation knows. Meanwhile it fails closed: an unnecessary
 * decline is visible and recoverable; a missed freeze strands dispatched work.
 *
 * A `WeakSet`, so dropped declarations are collectable. Not a security boundary: anything holding
 * `ctx.resources[id]` bypasses it; it makes every board-mediated path agree.
 */
const immutableAssigneeLedgers = new WeakSet<DefinedTaskCollection>();

/**
 * Freeze the assignee on every task an attempt holds in this ledger, for every ref that resolves
 * it. Called by `taskBoard` for a board with dispatcher assignees. Idempotent and one-way, so two
 * boards on one ledger cannot disagree.
 */
export function freezeLedgerAssignee(collection: DefinedTaskCollection): void {
  immutableAssigneeLedgers.add(collection);
}

/**
 * Is this ledger's assignee frozen? Read at resolution time, never captured at construction,
 * since boards are built in arbitrary order.
 */
export function hasFrozenLedgerAssignee(collection: DefinedTaskCollection): boolean {
  return immutableAssigneeLedgers.has(collection);
}

/** Runtime narrowing: is `value` a `DefinedTaskCollection`? */
export function isDefinedTaskCollection(
  value: unknown
): value is DefinedTaskCollection {
  if (typeof value !== "object" || value === null) return false;
  const v = value as {
    __brand?: unknown;
    __taskCollection?: { id?: unknown };
  };
  return (
    v.__brand === "ResourceCollection" &&
    typeof v.__taskCollection === "object" &&
    v.__taskCollection !== null &&
    typeof v.__taskCollection.id === "string"
  );
}
