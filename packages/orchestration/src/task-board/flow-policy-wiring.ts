/**
 * Task Board wiring for the tool-result cache and the flow policy. The board's outer sequencer
 * runs `installBoardCacheAndLedger` before `seedCollection`, binding a fresh per-run cache store
 * and observation ledger onto the request so every worker sub-tree sees them, and
 * `teardownBoardCacheAndLedger` clears both on completion and, via `.rescue()`, on error.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { handler } from "@flow-state-dev/core";
import { createInMemoryToolCacheStore } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { generateId } from "../tasks/generate-id";
import {
  flowPolicy as builtinFlowPolicy,
  type ObservationLedgerView,
  type TaskClaimTicket,
  type TaskCollectionRef,
  type TaskFlowPolicy,
} from "../tasks";
import { createObservationLedger, type ObservationLedger } from "../tasks/flow-policy/index";

/**
 * Slot names on the hidden `ctx.request` resolver bag. Must match the constants in core's
 * cache-tool-call module; duplicated rather than reaching into package internals.
 */
const SLOT_TOOL_CACHE_STORE_RESOLVER = "resolveToolCacheStore";
const SLOT_CACHE_SOURCE_TASK_RESOLVER = "resolveCacheSourceTask";
const SLOT_OBSERVATION_WRITER = "writeToolObservation";

/**
 * Slot prefix for a board's run state on the same bag, keyed by board name so a nested board
 * keeps its own. Local to this module.
 */
const SLOT_BOARD_RUN_STATE = "boardRunState";

function boardRunStateSlot(name: string): string {
  return `${SLOT_BOARD_RUN_STATE}:${name}`;
}

/**
 * The per-request resolver bag. The request handle is shared by reference across every nested
 * context, so the bag reaches workers and tool wraps without going through the cloned `.state`;
 * stored non-enumerable so it never shows up in snapshots or serialization.
 */
const RESOLVER_BAG_KEY = "__fsd_fix610_resolverBag";

function getRequestResolverBag(ctx: BlockContext): Record<string, unknown> {
  const req = ctx.request as unknown as Record<string, unknown>;
  let bag = req[RESOLVER_BAG_KEY] as Record<string, unknown> | undefined;
  if (bag === undefined) {
    bag = {};
    Object.defineProperty(req, RESOLVER_BAG_KEY, {
      value: bag,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  return bag;
}

/**
 * One drain's flow state (cache store, ledger, policy), on the request's resolver bag under the
 * board's slot for exactly as long as the drain runs. Not a closure on the board definition: two
 * drains of one board can overlap in one process, and a shared bag would let one clear the
 * other's ledger. Per-worker state (the claim) is in `workerClaimStore`, since a shared field
 * would race under `concurrency > 1`.
 */
interface BoardRunFlowState {
  ledger?: ObservationLedger;
  policy?: TaskFlowPolicy;
  collectionId: string;
  /**
   * Identifies this drain, minted on every install. Reports land on the per-request item buffer,
   * which outlives a drain, so the tail filters on this. Two overlapping batches of one board in a
   * request still share the slot (a known interference); sequential re-entry is correct.
   */
  runId: string;
}

/**
 * Per-worker **claim ticket**, scoped via `AsyncLocalStorage`: each forEach iteration has its own
 * async context tree, so every step in a worker (including a cacheable tool call) reads its own
 * claim, never a sibling's. The worker body's leading tap opens the slot before its first
 * `await`.
 */
const workerClaimStore = new AsyncLocalStorage<ClaimSlot>();

/** Opened before the ticket exists, same as the lease-renewal slot. */
type ClaimSlot = { ticket?: TaskClaimTicket; task?: WorkerTask; request?: string };

/**
 * Which task the running worker's request works: its filing identity, apart from the claim that
 * authorizes writing the result. A run admitted holding no claim (a cancelled task's run resumed
 * to its end) still has one, so what it files names it as filer.
 */
export type WorkerTask = { readonly collectionId: string; readonly session?: string; readonly taskId: string };

/**
 * The part of a block context a claim is bound to: the request it runs in.
 * `BlockContext` satisfies it; so does a bare object in a unit harness.
 */
export interface WorkerClaimReader {
  readonly request?: {
    readonly identity?: { readonly id?: string };
    readonly incarnation?: string;
  };
}

/** Id plus incarnation, so a reused request id is still a different request. */
function claimRequestKey(ctx: WorkerClaimReader): string | undefined {
  const request = ctx.request;
  if (request?.identity?.id === undefined) return undefined;
  return `${request.identity.id}\u0000${request.incarnation ?? ""}`;
}

/** This async chain's claim slot, if a ticket was stamped in it in `requestKey`'s request. */
function slotInRequest(requestKey: string | undefined): ClaimSlot | undefined {
  const slot = workerClaimStore.getStore();
  return slot?.ticket !== undefined && slot.request === requestKey ? slot : undefined;
}

/** Resolve a user-supplied `flowPolicy` value to a concrete `TaskFlowPolicy`. */
function resolveFlowPolicyValue(
  value: unknown,
  fallback: TaskFlowPolicy,
): TaskFlowPolicy {
  if (value === undefined) return fallback;
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as TaskFlowPolicy).select === "function"
  ) {
    return value as TaskFlowPolicy;
  }
  // Unknown shape: fall back rather than kill the board run.
  return fallback;
}

function defaultBoardFlowPolicy(): TaskFlowPolicy {
  return builtinFlowPolicy.declaredDepsOnly();
}

export interface InstallBoardFlowStateOptions {
  name: string;
  collectionId: string;
  flowPolicy?: unknown;
  toolCache?: boolean;
  /** Resolves the active collection — same factory the worker step uses. */
  collection: (ctx: BlockContext) => Promise<TaskCollectionRef>;
}

/**
 * Build the setup handler that runs at the top of the board's outer sequencer (before seed) and
 * binds the cache and ledger for the run.
 */
export function createInstallBoardFlowState(
  options: InstallBoardFlowStateOptions,
) {
  const { name, collectionId } = options;
  // Use is still gated on each tool's `cacheable`; `toolCache: false` always wins.
  const cacheEnabled = options.toolCache !== false;
  const policy = resolveFlowPolicyValue(options.flowPolicy, defaultBoardFlowPolicy());

  return handler({
    name: `${name}-install-flow-state`,
    transient: true,
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      // On a hidden bag on `ctx.request` (shared by reference across nested contexts), not on
      // `ctx.request.state`, which is structured-cloned and can't hold functions.
      const state = getRequestResolverBag(ctx);
      // Worker claims are read against this drain's request; a request a worker starts in-process
      // inherits the async chain but not the claim.
      const drainRequest = claimRequestKey(ctx);
      const runState: BoardRunFlowState = {
        collectionId,
        runId: generateId("boardrun"),
      };
      state[boardRunStateSlot(name)] = runState;

      if (cacheEnabled) {
        const store = createInMemoryToolCacheStore();
        state[SLOT_TOOL_CACHE_STORE_RESOLVER] = () => store;
      } else {
        // Clear a stale resolver from an earlier board run in this request.
        state[SLOT_TOOL_CACHE_STORE_RESOLVER] = undefined;
      }

      const ledger = createObservationLedger();
      runState.ledger = ledger;
      runState.policy = policy;

      state[SLOT_OBSERVATION_WRITER] = (e: {
        toolName: string;
        args: unknown;
        result?: unknown;
        error?: string;
        cached: boolean;
      }) => {
        // From the calling worker's ALS scope, never a shared field (races under concurrency > 1).
        const taskId = slotInRequest(drainRequest)?.ticket?.taskId;
        ledger.append({
          collectionId,
          ...(taskId !== undefined ? { taskId } : {}),
          toolName: e.toolName,
          args: e.args,
          ...(e.result !== undefined ? { result: e.result } : {}),
          ...(e.error !== undefined ? { error: e.error } : {}),
          cached: e.cached,
          ts: Date.now(),
        });
      };

      // Cache writes during a worker turn carry its task id, for `sourceTask` attribution.
      state[SLOT_CACHE_SOURCE_TASK_RESOLVER] = () => {
        const taskId = slotInRequest(drainRequest)?.ticket?.taskId;
        return taskId !== undefined ? { collectionId, taskId } : undefined;
      };
    },
  });
}

/**
 * Build the teardown handler, run on completion and under the outer sequencer's `.rescue`. Drops
 * this drain's run state so a board that loops within one request starts fresh.
 */
export function createTeardownBoardFlowState(options: { name: string }) {
  const { name } = options;
  return handler({
    name: `${name}-teardown-flow-state`,
    transient: true,
    inputSchema: z.unknown(),
    execute: async (input, ctx) => {
      const state = getRequestResolverBag(ctx);
      const runState = state[boardRunStateSlot(name)] as BoardRunFlowState | undefined;
      runState?.ledger?.clear();
      // Drop the whole run state so the LRU is collectible at once.
      delete state[boardRunStateSlot(name)];
      // On the rescue path the input is the caught error: rethrow so the board failure surfaces.
      if (input instanceof Error) {
        throw input;
      }
    },
  });
}

/**
 * Build the resolver passed to `buildWorkerStep`: the ledger view and policy this drain installed,
 * or `undefined` (so `packWorkerInput` omits `priorWork`) when none is bound.
 */
export function createFlowPolicyResolver(name: string) {
  return (
    ctx: BlockContext,
  ): {
    flowPolicy: TaskFlowPolicy;
    ledger: ObservationLedgerView;
  } | undefined => {
    const runState = getRequestResolverBag(ctx)[boardRunStateSlot(name)] as
      | BoardRunFlowState
      | undefined;
    const policy = runState?.policy;
    const ledger = runState?.ledger;
    if (policy === undefined || ledger === undefined) return undefined;
    return { flowPolicy: policy, ledger: ledger.view() };
  };
}

/**
 * Open this worker iteration's claim slot before the first `await` in the
 * claiming block. After an await the call publishes to nobody.
 * `openLeaseRenewalScope` has the rule.
 */
export function openWorkerClaimScope(): void {
  workerClaimStore.enterWith({});
}

/**
 * Publish `ticket` into the slot {@link openWorkerClaimScope} opened. Throws when no slot is open:
 * an unreadable ticket would silently turn the worker's task-tool writes into unguarded
 * coordinator writes.
 *
 * The one stamp site, so "no ticket presented" and "not a claimed worker" are the same condition.
 * Readable only in `ctx`'s request; a dispatch or resumed wait keeps the async chain but not the
 * claim.
 */
export function stampCurrentClaim(
  ticket: TaskClaimTicket,
  ctx: WorkerClaimReader
): void {
  const slot = workerClaimStore.getStore();
  if (slot === undefined) {
    throw new Error(
      `[task-board] stampCurrentClaim() was called with no claim scope open. ` +
        `Call openWorkerClaimScope() before the first await in the block that ` +
        `claims the task — after an await the scope is published to nobody.`
    );
  }
  slot.ticket = ticket;
  slot.task = { collectionId: ticket.collectionId, ...(ticket.session !== undefined ? { session: ticket.session } : {}), taskId: ticket.taskId };
  slot.request = claimRequestKey(ctx);
}

/**
 * Publish the task a request works without a claim (see {@link WorkerTask}),
 * into the slot {@link openWorkerClaimScope} opened. Only the claim gate
 * calls it, for a task's own run it admits holding no claim.
 *
 * @throws When no slot is open, as {@link stampCurrentClaim} does.
 */
export function stampCurrentTask(task: WorkerTask, ctx: WorkerClaimReader): void {
  const slot = workerClaimStore.getStore();
  if (slot === undefined) {
    throw new Error("[task-board] stampCurrentTask() was called with no claim scope open. Call openWorkerClaimScope() first.");
  }
  slot.task = task;
  slot.request = claimRequestKey(ctx);
}

/**
 * The task the worker whose async chain this call runs in works, claimed or
 * not, or `undefined` outside one. What a task it files names as its filer
 * (`filedByTask`); never an authority to write the task (that is
 * {@link currentWorkerClaim}'s). Bound to `ctx`'s request, as the claim is.
 */
export function currentWorkerTask(ctx: WorkerClaimReader): WorkerTask | undefined {
  const slot = workerClaimStore.getStore();
  return slot?.task !== undefined && slot.request === claimRequestKey(ctx) ? slot.task : undefined;
}

/** A claim stamped in this request: every claimed turn is a task turn. */
export function claimServesTaskTurn(ctx: WorkerClaimReader): boolean {
  return slotInRequest(claimRequestKey(ctx)) !== undefined;
}

/**
 * The claim ticket of the worker whose async chain this call runs in, or `undefined` outside a
 * claimed-worker scope (a coordinator, a directly-wired consumer). A ticket stamped in another
 * request reads as `undefined`. `taskTools` presents it so a model-facing write carries ownership
 * without the model seeing a token.
 */
export function currentWorkerClaim(ctx: WorkerClaimReader): TaskClaimTicket | undefined {
  return slotInRequest(claimRequestKey(ctx))?.ticket;
}

/**
 * The stamp identifying the drain currently installed for `name`, or `undefined`. Recorders stamp
 * failure reports with it and the drain's tail keeps only those; a settlement outside any drain
 * needs none.
 */
export function currentBoardRunId(
  name: string,
  ctx: BlockContext
): string | undefined {
  const runState = getRequestResolverBag(ctx)[boardRunStateSlot(name)] as
    | BoardRunFlowState
    | undefined;
  return runState?.runId;
}

