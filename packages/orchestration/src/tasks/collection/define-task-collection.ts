/**
 * `defineTaskCollection` — declare a durable, resource-backed task collection
 * in one line, symmetric with `defineSkillsCollection` /
 * `defineScheduleCollection`.
 *
 * A durable board's tasks survive across turns because they live as instances
 * of a parameterized resource collection (`<id>/**`) at `session` / `user` /
 * `org` scope, rather than on request or sequencer state. Pass the result to
 * `taskBoard({ collection })` and the board registers + resolves it for you —
 * consumers never touch the resource wiring.
 *
 * The returned value is a real `defineResourceCollection` (it keeps the
 * `__brand: "ResourceCollection"`) plus an additive `__taskCollection` marker
 * carrying the id, so `taskBoard()` can tell a durable collection apart from a
 * request/sequencer spec.
 *
 * @example
 *   const todos = defineTaskCollection({
 *     id: "todos",
 *     scope: "user",
 *     stateSchema: z.object({ topic: z.string() }),
 *   });
 *   const board = taskBoard({ name: "todos", collection: todos, workers });
 */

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

/**
 * Build the resource-instance schema for a durable task: the whole `Task`
 * validated permissively, with `Task.input` narrowed to the caller's payload
 * schema. `input` stays `.optional()` (not `.nullable().default(null)`) so an
 * omitted payload round-trips as omitted rather than a synthesized `null`.
 */
export function taskEnvelopeSchema(inputSchema: ZodTypeAny): ZodTypeAny {
  return taskSchema.extend({ input: inputSchema.optional() });
}

/**
 * A durable task collection: a `DefinedResourceCollection` (brand preserved)
 * plus an additive marker identifying it as a task collection and carrying its
 * literal id.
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
    // FIX-2078.
    /**
     * Present when a board hands the ledger's rows out: each ending
     * owes its filer a notice. Declared, or set by a board with a task
     * dispatcher (`markDelegating`).
     */
    delivery?: DeclaredDelivery;
  };
};

// FIX-2080 D2.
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
   * Literal collection id. Forms the resource pattern (`<id>/**`), the
   * `ctx.resources` lookup key, and the board's `collectionId`. Must be a
   * single plain segment — no `*`/`[param]` pattern tokens, no `/`, no
   * prototype-poisoning names.
   */
  id: string;
  /** Intrinsic scope the collection lives in — `"session"`, `"user"`, or `"org"`. */
  scope: TScope;
  // FIX-1068.
  /**
   * Give a `session`-scoped board ONE ledger across the session lineage,
   * so the child session a dispatched row runs in settles against the
   * same rows the dispatching session holds. Without it a session-scoped board
   * hydrates empty inside a child session and the task cannot be settled.
   *
   * Session-scope only — `defineResourceCollection` rejects it at user/org
   * scope, where the ledger already spans every session the principal touches.
   */
  sharedToLineage?: TShared;
  /**
   * Hand every write that records how a task ended to this function, inside
   * that same atomic write, and keep the `metadata` it returns on the row: a
   * completion, a failure (for good, or with attempts left), a park, a cancel,
   * and the claim path settling a row whose worker died too often. Whatever it
   * adds lands with the ending or not at all, so a debt the ending creates
   * (someone to tell) can't be lost between the two. See `TaskEnding` for
   * what each ending carries.
   *
   * It must be a pure function of the row and the ending: a write that loses a
   * version race runs it again against the fresher row. Only `metadata` is
   * taken from what it returns; the transition decides every other field.
   */
  recordEnding?: TaskEndingRecorder;
  // FIX-2080.
  /**
   * The filing settings this ledger honours beyond the defaults:
   * `session: ["new", "ongoing"]` when its hand-over can run a task in the
   * delegate's ongoing session, `resultTo: ["filer", "conversation"]` when it
   * can send a result to the conversation. A filing with a value it doesn't
   * list is refused, naming the setting.
   */
  settings?: TaskSettingsSupport;
  // FIX-2080 D2.
  /**
   * The ledger's payer for the tasks a task on it filed elsewhere. A task that fails, retries or is cancelled owes a cascade, recorded
   * in its ending's write when `owes` says so, and paid by `pay`: at once by
   * the ending's own pass, and by a touch of the ledger once past due.
   */
  cascadeFiled?: DeclaredFiledCascade;
  // FIX-2078.
  /**
   * How the ledger's endings reach the sessions that filed them:
   * the pass a wake runs, the entry a notice arrives on, how a filer is
   * reached, and what a notice nobody can take does. A board with a task
   * dispatcher gives its ledger the defaults when it declares none.
   */
  delivery?: DeclaredDelivery;
  /**
   * Schema for each task's `input` payload. Optional; defaults to
   * `z.unknown()`. This is the typed payload a worker receives, not the whole
   * task — the rest of the `Task` envelope is validated automatically.
   */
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
  // BP-034: a ledger kept per partition is now a session-scoped ledger, a board per session.
  if ((options as { partitionBy?: unknown }).partitionBy !== undefined) {
    throw new Error(
      `[tasks] defineTaskCollection "${options.id}": partitionBy is gone. A board kept per conversation ` +
        `is a session-scoped ledger (scope: "session"); another session's board is reached with ` +
        `ctx.cap.<name>.at({ session }).`
    );
  }
  if (options.recordEnding !== undefined && typeof options.recordEnding !== "function") {
    throw new Error(
      `[tasks] defineTaskCollection "${options.id}": recordEnding must be a function of the task and its ending`
    );
  }

  // Type the envelope as a bare `ZodTypeAny` before handing it to
  // `defineResourceCollection` so the extended `taskSchema` doesn't inflate the
  // const-generic inference (the `DefinedTaskCollection` return type is
  // hand-declared, so nothing downstream needs the precise inferred shape).
  const envelope: ZodTypeAny = taskEnvelopeSchema(
    (options.stateSchema ?? z.unknown()) as ZodTypeAny
  );

  const collection = defineResourceCollection({
    // `<id>/**` (deep), not `<id>/*`: task ids may contain slashes (a caller can
    // seed `{ id: "parent/child" }`, which the state backing stores
    // fine). A single-level `/*` would reject those keys on a durable board, so
    // the same tasks must round-trip through the resource pattern too.
    pattern: `${options.id}/**`,
    scope: options.scope,
    stateSchema: envelope,
    ...(options.sharedToLineage !== undefined
      ? { sharedToLineage: options.sharedToLineage }
      : {}),
    ...(options.maxInstances !== undefined
      ? { maxInstances: options.maxInstances }
      : {}),
    // A board kept per session is loaded on its first read, not when a request
    // starts: a run reads the board when it first uses it, so a write that
    // lands between the request's start and that read is in what it reads. A
    // board that skips a trigger while the run it sent has not yet started
    // relies on that: the run it is skipped behind reads the write.
    ...(options.scope === "session" ? { prefetchMode: "lazy" as const } : {}),
  });

  return Object.assign(collection, {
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
 * to a lineage. The boards `ctx.cap.<name>.at({ session })` names and
 * `ctx.cap.<name>.acrossSessions()` reads, and the only ledgers a claim names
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

// FIX-982; narrowed by FIX-1780.
/**
 * Ledgers whose assignee is frozen while an attempt holds a task, keyed by the
 * declaration itself (frozen while `in_progress`).
 *
 * The policy belongs to the **ledger**, not to a ref. `getOrCreateTaskCollection`
 * builds a fresh wrapper per resolution, so an `immutableAssignee` passed as one
 * wrapper's option guards only the caller that passed it — a second board, or any
 * other resolution of the same collection, gets an unguarded wrapper over the
 * same rows and can reassign a task the dispatched board routes by. Marking the
 * declaration instead means every resolution reads one answer.
 *
 * Keyed by object identity rather than collection id: ids are per-flow strings,
 * and two unrelated flows in one process may both call their collection `tasks`.
 * Within a flow the identity is not a choice — two boards sharing a ledger must
 * pass the same `defineTaskCollection` value, because the resource merge refuses
 * two different references under one accessor key.
 *
 * ## Known limits — declaration identity is not storage identity
 *
 * Both are real and neither is fixable here; see the note below on where the
 * policy would have to live instead.
 *
 * - **Over-reach.** One declaration reused across two flows whose storage does
 *   NOT overlap — a session-scoped collection, or a flow-isolated user/org one —
 *   freezes both, even though their rows are disjoint. A board in the second
 *   flow then declines a `setAssignee` that would have been perfectly safe.
 * - **Under-reach.** Two *separate* declarations of the same id at a
 *   non-isolated user/org scope address the same rows while counting as
 *   different ledgers here, so a freeze on one does not reach the other.
 *
 * Both need the **effective storage binding** — `(scope, ref, flowIsolation,
 * flowKind)` — which is a per-flow fact. Nothing on this path can see it:
 * `taskBoard()` runs before, and independently of, the `defineFlow` that will
 * contain it, and `BlockContext` carries no flow identity at resolution time
 * either. Fixing it properly means the policy riding the flow's resource
 * installation rather than a side table, which is a change to the resource
 * contract and not this module's to make.
 *
 * The behaviour chosen in the meantime fails **closed**: an unnecessary decline
 * is visible immediately and recoverable by giving the second flow its own
 * declaration, where a missed freeze silently strands dispatched work.
 *
 * A `WeakSet`, so a declaration that falls out of scope is collectable and tests
 * that build collections per-case do not accumulate policy.
 *
 * **Not a security boundary.** The ledger is a resource collection underneath;
 * anything holding `ctx.resources[id]` can patch a task's state without passing
 * through a `TaskCollectionRef` at all. What this makes true is that every
 * *board-mediated* path to the ledger agrees on the policy instead of disagreeing
 * by construction order.
 */
const immutableAssigneeLedgers = new WeakSet<DefinedTaskCollection>();

/**
 * Freeze the assignee on every task an attempt holds (`in_progress`) in this ledger, for every ref that resolves it. Called by `taskBoard` when a board binding this collection declares
 * dispatcher assignees, whose child's routing key is derived from the assignee.
 *
 * Idempotent, and deliberately one-way: two boards on one ledger, one dispatching
 * and one not, must not disagree about whether reassignment is allowed, and
 * the dispatched board's invariant is the one that breaks silently.
 */
export function freezeLedgerAssignee(collection: DefinedTaskCollection): void {
  immutableAssigneeLedgers.add(collection);
}

/**
 * Is this ledger's assignee frozen? Read at resolution time, never captured at
 * construction time — boards are constructed in an arbitrary order and a board
 * built before the dispatched one would otherwise close over a stale `false`.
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
