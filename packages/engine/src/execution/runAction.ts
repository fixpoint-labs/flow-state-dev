/**
 * Action-level orchestration runtime for request lifecycle, observers, persistence, and terminal errors.
 */
import type { ErrorItem, ItemProvenance, MessageItem, StatusItem } from "@flow-state-dev/core/items";
import { checkSessionCreate } from "../context/session-birth";
import { isEphemeralContent } from "@flow-state-dev/core/items";
import { REQUEST_STOPPED_CODE } from "@flow-state-dev/contracts/items/request-stopped";
import type {
  ActionCore,
  BlockDefinition,
  FlowInstance,
  SuspensionRecord
} from "@flow-state-dev/core/types";
import { isValidOrgId } from "@flow-state-dev/core";
import { OrgRequiredError, SessionRequiredError } from "../transports/errors";
import { resolveActionCore } from "./resolve-action-core";
import { readDispatchStamp } from "./dispatch-metadata";
import { isTerminalStartRefusal } from "./terminal-refusal";
import { deliveryOriginMetadata, readDeliveryOrigin, withoutDeliveryOrigin } from "./delivery-origin";
import { isFrameworkStampedSource } from "./transport-sources";
import { hasResumeMetadata, stripResumeMetadata } from "./resume-metadata";
import { RESUME_ACTION_STATUS, addressEntries } from "@flow-state-dev/core/types";
import { SuspensionError, resolveEntry as resolveTypedEntry, taskBindingOf } from "@flow-state-dev/core";
import {
  buildReplayLog,
  REQUEST_SPEND_SEAM,
  SESSION_REQUEST_END_HOOK,
  onRequestEnded,
  type BackgroundFailure,
  type RequestEnding,
  type RequestSpendSeam,
  getRequestSideChainPool,
  WAIT_DEADLINE_ENTRY,
  isWaitGate,
  continuesAtExpiry,
  waitGateDataOf,
  errorDetailsWithCause,
  buildBlockInstanceId,
  blockPathObserver,
  parseBlockInstanceId,
  ROOT_BLOCK_PATH
} from "@flow-state-dev/core/internal";
import {
  type TaskEntry
} from "@flow-state-dev/core/types";
import type { HarnessRunSpend } from "@flow-state-dev/core/harness";
import type { ReplayLog, RuntimeItem } from "@flow-state-dev/core/internal";
import type { BlockTraceItem, ContinuationItem, SuspensionItem, SuspensionResumeItem } from "@flow-state-dev/core/items";
import type { ResumeContext } from "@flow-state-dev/core/types";
import { createExecutionContext } from "../context/createExecutionContext";
import {
  isSameSession,
  resolveLineageId,
  resolveRequestIncarnation,
  resolveSessionStorageKey,
  tenantMatches
} from "../stores/scope-keys";
import { canSpeak, canSpeakStream } from "@flow-state-dev/core";
import {
  createExecutionLogContext,
  DEFAULT_RUNTIME_LOGGER,
  logRuntimeEvent,
  summarizeForLog,
  type RuntimeLogger
} from "./logging";
import type { ExecutionContext } from "../context/types";
import type { FlowError } from "../errors/flow-error";
import { ValidationError } from "../errors/flow-error";
import { normalizeError, displayCause } from "../errors/normalize-error";
import { safeCaptureError, toFinalErrorCaptureEvent } from "../errors/error-capture";
import type { RequestRecord, StoreRegistry, WakeKey } from "../stores/types";
import { mergeItemsById } from "../stores/shared";
import { createInternalResponseEmitter } from "../streaming/response-emitter";
import { executeBlock } from "./executeBlock";
import { recordOutput, settledRecordFields, type RecordedOutput, type RequestSettlement } from "./request-action-result";
import { getResponseItems, getResponseItemCount } from "./internal/response";
import {
  applyNormalizedErrorSeam,
  emitActionLifecycleSeam,
  NOOP_INTERNAL_EXECUTION_SEAMS,
  type InternalExecutionSeams
} from "./internal/seams";
import { applyRetentionPolicy, resolveRetentionPolicy } from "./retention";
import type {
  ExecutionResult,
  RunActionOptions
} from "./types";
import { createExecutionMetadata } from "./types";
import { createTTSEmitterHook, type TTSEmitterHook } from "../voice/tts-emitter-hook";
import { generateId } from "../utils/generate-id";
import {
  abortRequest,
  registerAbortController,
  deregisterAbortController,
  replaceAbortController,
  tagAbortController,
  wasFiredOnlyFenced
} from "./abort-registry";
import { beginRequestAttempt, hasLiveRequestAttempt, type RequestAttempt } from "./request-attempts";
import {
  assertSessionAdmitted,
  FlowInstanceBindingMismatchError
} from "../context/binding-errors";
import { assertRequestOwner, claimRequestRecord } from "../context/request-principal";
import { principalOwns } from "../context/principal";
import { createInitialRequestRecord } from "../context/initial-request-record";
import { foreignRecordRefusal, ownsRecord } from "../context/record-owner";
import { isTerminalRequestStatus } from "../stores/subscribe-helpers";
import { ownTaskOf, resumeIfChildEnded, resumeRequestWaiters } from "../durability/wait-chain";
import { stopSuspendedRequest } from "../durability/stop-suspended";
import { noteSuspensionDeadline } from "../durability/suspension-deadlines";
import { requestEndRegistryOf } from "./request-end-hooks";
import { holdInterruptedEnding } from "./request-spend-ledger";
import { isUserSuspension } from "@flow-state-dev/core/types";
import { clearParkOwed, parkOwedKey } from "../durability/park-owed";
import { withChangeBus } from "../bus/publish-writes";

type RunActionInternalOptions<
  TFlow extends FlowInstance = FlowInstance,
  TActionName extends keyof TFlow["actions"] & string = keyof TFlow["actions"] & string
> = RunActionOptions<TFlow, TActionName> & {
  internalSeams?: InternalExecutionSeams;
};

const RUNTIME_PROVENANCE: ItemProvenance = {
  blockName: "runtime",
  blockInstanceId: "runtime",
  phase: "main"
};

/** The highest item index in `items`, or -1 when there are none. */
function lastItemIndexOf(items: readonly RuntimeItem[]): number {
  return items.reduce((last, item) => Math.max(last, item.itemIndex), -1);
}

// FIX-663.
/**
 * Renders an `AbortSignal.reason` into a log-safe string. Reasons are
 * usually a `DOMException`/`Error`, but may be any thrown value, so this
 * never throws. Used by the abort diagnostics.
 */
function serializeAbortReason(reason: unknown): string {
  if (reason === undefined) {
    return "undefined";
  }
  if (reason instanceof Error) {
    return `${reason.name}: ${reason.message}`;
  }
  try {
    return String(reason);
  } catch {
    return "<unserializable reason>";
  }
}

/**
 * Drains the request-scoped side-chain pool to quiescence. Emits
 * `sideChainTasks: N` status updates as tasks settle (parity with the legacy
 * per-sequencer auto-await), logs failures via console.error, and emits a
 * final `sideChainTasks: 0` status before the caller proceeds to terminal
 * status.
 *
 * Best-effort: emit failures must never throw out of this helper, since the
 * response emitter may have torn down on abort. Called on every terminal path
 * — success and the abort/disconnect/error paths alike — see callers in
 * runActionInternal.
 */
export async function drainRequestSideChainPool(ctx: ExecutionContext): Promise<void> {
  const pool = getRequestSideChainPool(ctx);
  if (pool === undefined) {
    return;
  }

  const safeEmit = (count: number): void => {
    try {
      ctx.emit.status(undefined, { blocked: false, sideChainTasks: count });
    } catch {
      // Emitter teardown race; non-fatal.
    }
  };

  // Quiescence — repeating until a pass consumes nothing, and the
  // unconditional first pass that catches already-settled entries — is the
  // pool's own contract, since the need to repeat comes from `drainAll`
  // awaiting a single spliced snapshot. This helper is only the
  // request-level decoration around it: failure logging and the
  // `sideChainTasks` status.
  //
  // Takes no signal, deliberately (FIX-663 / Decision 3): side-chain work is
  // decoupled from the request signal and this wait is not cancellable, so a
  // parameter offering to short-circuit it would advertise a capability the
  // design rejects.
  const result = await pool.drainToQuiescence({ onPendingChange: safeEmit });
  for (const f of result.failed) {
    // eslint-disable-next-line no-console
    console.error(
      `[runAction] Background work "${f.meta.name}" failed:`,
      (f.reason as { message?: string } | undefined)?.message ?? f.reason
    );
  }

  // Emit terminal `sideChainTasks: 0` only when we actually drained
  // something, so requests that never queued work don't emit a spurious
  // status item.
  if (result.completed.length + result.failed.length > 0) {
    safeEmit(0);
  }
}

/**
 * The pool's kept failures, shaped for `RequestEnding.backgroundFailures`.
 * Nothing when none failed, or when `cancelled` says the request's cancel
 * fired. `cancelled` is asked only when there is something to withhold, so a
 * request with no failure never pays for its store read.
 */
async function backgroundFailuresOf(
  ctx: ExecutionContext,
  cancelled: () => Promise<boolean>
): Promise<{ backgroundFailures?: BackgroundFailure[] }> {
  const failed = getRequestSideChainPool(ctx)?.failures() ?? [];
  if (failed.length === 0 || (await cancelled())) return {};
  return {
    backgroundFailures: failed.map((f) => ({
      step: f.meta.name,
      message: f.reason instanceof Error ? f.reason.message : String(f.reason)
    }))
  };
}

/**
 * Refuse a dispatch-time core whose dispatchers this flow cannot route.
 *
 * A carried core is produced after `defineFlow` ran — today by a dynamic
 * schedule's `resolve` — so its blocks were never walked and the
 * definition-time address check never saw them. A dispatcher admitted here
 * whose address the flow does not declare would otherwise reach the seam's
 * `no-entry` refusal only after a board had claimed a row — a row that then
 * waits out its lease. Work that stalls without erroring, which is the failure
 * class this check exists to remove.
 *
 * Checked HERE because this is the one seam every carried core passes through,
 * whatever transport produced it, and because it is upstream of everything: the
 * request is not yet registered and the board has not yet claimed anything, so a
 * refusal costs a failed dispatch rather than a stranded task.
 *
 * **Why this is a refusal and not a build-time one.** A resolver's return value
 * does not exist at definition time, and the only predicate available there —
 * "this flow has a `schedules.resolve`" — would refuse flows whose resolvers
 * never touch a board. This predicate is exact: it fires when a core actually
 * carries a dispatcher this flow cannot route, and never otherwise.
 *
 * This walk takes the tool edge, on the same terms as `defineFlow`'s:
 * composition through `childBlocks`, plus a generator's static `tools`.
 */
function assertCarriedCoreRoutable(flow: FlowInstance, core: ActionCore): void {
  // Every block an `ActionCore` can execute, which is the root plus the two
  // lifecycle observers — the same three `defineFlow`'s `actionCoreBlocks`
  // collects, and for the same reason: `runAction` runs the observers as real
  // blocks, so a board under one claims work exactly as a board under the root
  // does. The core's other fields declare no block (`inputSchema` and
  // `userMessage` are a schema and a pure function; `tokenBudget` and `durable`
  // are settings), so this list is the whole executable surface.
  const carriers = [core.block, core.onCompleted, core.onErrored];
  assertDispatchersRoutable(flow, carriers);
}

/**
 * Undo the acceptance-time writes of a delivery that must not run.
 *
 * The request record and the `activeRequests` entry are written when the host
 * *accepts* a delivery, while the original recipient session is still alive
 * and valid — so a mismatch check placed before them would pass and prove
 * nothing. They are therefore reconciled here rather than prevented, and the
 * writes that have not happened yet are simply not made.
 *
 * **Deleted, not marked terminal.** A failed row is a row: session deletion
 * removes no request records, so listing the replacement session's requests
 * would return the dropped delivery and its input would appear in that
 * session's reconstructed history. The promise is that the replacement sees
 * nothing of it, and a tombstoned row does not deliver that.
 *
 * Best-effort: this runs while a delivery is already being abandoned, and a
 * store failure here must not replace the drop with a different error.
 */
async function reconcileDroppedDelivery(
  stores: Pick<StoreRegistry, "request" | "activeRequests">,
  requestId: string
): Promise<void> {
  try {
    await stores.request.delete(requestId);
  } catch {
    // Best-effort; the drop is what propagates.
  }
  try {
    await stores.activeRequests.deregister(requestId);
  } catch {
    // Best-effort; the sweeper reaps anything left behind.
  }
}

/**
 * Refuse any dispatcher reachable from `roots` whose address the flow does not
 * declare — and, for a task dispatcher, one the entry's own board does not
 * hold. Target existence is not routability for a dispatch: the entry runs
 * behind ONE board's gate, so a dispatcher another board holds would claim a row on
 * its ledger and have the child refuse it at the gate, after the dispatch was
 * accepted, leaving the row `in_progress` until lease recovery. `defineFlow`
 * refuses that statically; this is the same rule for a core it never walked.
 *
 * A `flowKind` that names **another** flow instance is skipped the same way
 * `defineFlow` defers that lookup: this walk holds one flow's maps, and the
 * seam resolves the destination at dispatch time. Requiring the sender to
 * declare the entry would force a dummy that is never the one that runs.
 * Same-instance addresses (no `flowKind`, or `flowKind` equal to this
 * instance's id — the address is an instance id, so a collection member's
 * bare kind is another address, not this one) still get the entry and
 * task-binding checks.
 */
function assertDispatchersRoutable(
  flow: FlowInstance,
  roots: readonly (BlockDefinition | undefined)[]
): void {
  const seen = new Set<BlockDefinition>();
  const queue: BlockDefinition[] = roots.filter(
    (block): block is BlockDefinition => block !== undefined
  );

  while (queue.length > 0) {
    const block = queue.pop()!;
    if (seen.has(block)) continue;
    seen.add(block);

    const address = block.dispatch;
    if (address !== undefined) {
      const crossFlow = address.flowKind !== undefined && address.flowKind !== flow.id;
      if (!crossFlow) {
        // A task address that chooses its entry per row reaches every name it
        // lists, so each one must resolve and be gated for this board.
        for (const action of addressEntries(address)) {
          const entry = resolveTypedEntry(flow, address.type, action);
          if (entry === undefined) {
            throw new ValidationError(
              `Flow "${flow.kind}" cannot run this dispatch's action core: block "${block.name}" ` +
                `dispatches to ${address.type}:"${action}", which the flow does not declare. ` +
                `The core was produced at dispatch time — a dynamic schedule's resolver — so its ` +
                `dispatcher never reached the flow definition. Declare the entry on the flow, or ` +
                `drop the dispatch from the resolver's block.`,
              { scope: "request" }
            );
          }
          if (address.type === "task") {
            const binding = taskBindingOf(block);
            const gatedBy = (entry as TaskEntry).gatedBy;
            if (binding === undefined || gatedBy === undefined || gatedBy.gate !== binding.gate) {
              throw new ValidationError(
                `Flow "${flow.kind}" cannot run this dispatch's action core: block "${block.name}" ` +
                  `dispatches to task:"${action}", which is gated for board ` +
                  `"${gatedBy?.boardId ?? "<none>"}", but the dispatcher is held by ` +
                  (binding === undefined ? "no board" : `board "${binding.boardId}"`) +
                  `. One entry settles against one ledger; a task claimed on another board's ledger ` +
                  `would be refused at this gate after the dispatch was accepted. Dispatch from the ` +
                  `board that declares this entry, or declare an entry for the other board.`,
                { scope: "request" }
              );
            }
          }
        }
      }
    }

    for (const child of block.childBlocks ?? []) queue.push(child);
    // A generator keeps its authored tools on `staticTools`: a capability that
    // contributes tools turns `config.tools` into a resolver.
    for (const tool of block.staticTools ?? []) queue.push(tool);
  }
}

/**
 * Resolves the action core to run from a flow and validates that it exists.
 *
 * Resolution is form-aware. A pre-resolved core (`carriedCore`) wins outright:
 * it is set only by an adapter for an event dispatch with no static coordinate
 * — today the dynamic schedule, whose handler block is produced at dispatch
 * time and cannot be reached from the live flow definition. Otherwise the core
 * is resolved from the flow: a genuine event dispatch (`source === "webhook" |
 * "scheduled"`) carries its coordinate in `metadata.<transport>`, so
 * the handler is found on the matching transport map rather than `flow.actions`.
 * See `resolveActionCore` — the source gate is what stops a caller-addressed
 * request from pivoting into an event handler via injected metadata.
 */
function resolveAction(
  flow: FlowInstance,
  actionName: string,
  source: string | undefined,
  metadata: Record<string, unknown> | undefined,
  carriedCore: ActionCore | undefined
): ActionCore {
  if (carriedCore !== undefined) {
    assertCarriedCoreRoutable(flow, carriedCore);
    return carriedCore;
  }

  const action = resolveActionCore(flow, actionName, source, metadata);
  if (action === undefined) {
    throw new ValidationError(
      `Flow "${flow.kind}" does not define action "${actionName}"`
    );
  }

  return action;
}

/**
 * Validates and parses action input using the action's schema. Async, so a
 * schema that checks asynchronously (an async refinement) refuses the input
 * here, before the user's line is stored.
 */
async function parseActionInput(action: ActionCore, input: unknown): Promise<unknown> {
  const schema = action.inputSchema ?? action.block.inputSchema;
  const parsed = await schema.safeParseAsync(input);
  if (parsed.success) {
    return parsed.data;
  }

  const firstIssue = parsed.error.issues[0];
  const path = firstIssue?.path?.join(".") ?? "";
  const suffix = path.length > 0 ? ` at "${path}"` : "";
  const message = firstIssue?.message ?? "schema validation failed";
  throw new ValidationError(
    `Action input validation failed${suffix}: ${message}`,
    {
      scope: "request"
    }
  );
}

// FIX-1735.
/**
 * The items a request record holds: no transient item, and no ephemeral
 * content. The one rule for every write of a record's items, so a read while
 * a request runs shows what its settled record will. Hands the list
 * over as it is when nothing in it is left out, since a running request calls
 * this per streamed delta.
 */
function itemsForPersistedRecord(items: RuntimeItem[]): RuntimeItem[] {
  const clean = !items.some(
    (item) =>
      item.transient === true ||
      (item.type === "message" && (item as MessageItem).content?.some(isEphemeralContent) === true)
  );
  return clean ? items : stripEphemeralContent(items.filter((item) => item.transient !== true));
}

/**
 * Strips ephemeral content parts (e.g. output_audio) from items before
 * persistence. Ephemeral content is streamed to the client in real time
 * but should not be stored, since it may contain large binary payloads.
 */
function stripEphemeralContent(items: RuntimeItem[]): RuntimeItem[] {
  return items.map((item) => {
    if (item.type !== "message") {
      return item;
    }

    const message = item as MessageItem;
    if (message.content === undefined) {
      return item;
    }

    const filtered = message.content.filter((c) => !isEphemeralContent(c));
    if (filtered.length === message.content.length) {
      return item;
    }

    return { ...message, content: filtered };
  });
}

/**
 * Settle a FRESH request whose setup died after acceptance.
 *
 * `onRegistered` (and often `emitRequestStatus("in_progress")`) has already
 * run, and the HTTP 202 path awaits that — not `finished`. Replay
 * continuations stay where they were (`suspended` / `interrupted`); a new
 * request that never started must not linger `in_progress` or 404 after a
 * 202. Writes a failed record when createExecutionContext threw before its
 * own write (user/org/tenant binding), or patches the one it did write
 * (model-resolver construction).
 *
 * Does not touch a row this run does not own — a create-race loser must
 * not overwrite the winner with its own `failed` record. The record write
 * (and item snapshot) lands before `request.failed` so a client that
 * closes the stream on the terminal event cannot re-read `in_progress`.
 */
async function settleFreshRequestSetupFailure(options: {
  stores: StoreRegistry;
  requestId: string;
  flow: FlowInstance;
  actionName: string;
  userId: string;
  sessionId?: string;
  orgId?: string;
  tenantId?: string;
  source: string;
  metadata?: Record<string, unknown>;
  input: unknown;
  emittedItems: readonly RuntimeItem[];
  response: {
    emitItemAdded: (item: ErrorItem) => Promise<unknown>;
    emitItemDone: (item: ErrorItem) => Promise<unknown>;
    emitRequestStatus: (status: "failed") => Promise<unknown>;
  };
  error: unknown;
  logger: RuntimeLogger;
}): Promise<string | undefined> {
  const now = Date.now();
  const normalized = normalizeError(options.error, { scope: "request" });
  let writtenIncarnation: string | undefined;
  const item: ErrorItem = {
    id: `item_error_${now}_${Math.random().toString(16).slice(2)}`,
    type: "error",
    status: "failed",
    requestId: options.requestId,
    itemIndex: getResponseItemCount(options.response),
    provenance: RUNTIME_PROVENANCE,
    ts: now,
    message: normalized.message,
    code: normalized.code
  };

  let settled = false;
  try {
    const current = await options.stores.request.get(options.requestId);
    // Foreign on either owner axis: another flow instance's record, or another
    // principal's under the same id. Neither is ever marked failed or merged.
    const foreignOrTerminal =
      current !== undefined &&
      (isTerminalRequestStatus(current.status) ||
        !ownsRecord(options.flow, current) ||
        !principalOwns(current, {
          userId: options.userId,
          orgId: options.orgId,
          tenantId: options.tenantId
        }));

    if (!foreignOrTerminal) {
      const base =
        current ??
        createInitialRequestRecord(
          {
            requestId: options.requestId,
            flowKind: options.flow.kind,
            flowId: options.flow.id,
            actionName: options.actionName,
            userId: options.userId,
            sessionId: options.sessionId,
            tenantId: options.tenantId,
            orgId: options.orgId,
            source: options.source,
            metadata: options.metadata,
            input: options.input
          },
          now
        );
      const items = itemsForPersistedRecord(mergeItemsById(base.items ?? [], [...options.emittedItems, item]));
      const failed: RequestRecord = {
        ...base,
        ...settledRecordFields({ status: "failed", error: normalized }),
        failedAtMs: now,
        updatedAt: now,
        items
      };
      // Items before the status, as every terminal write does: on a store
      // whose `set` drops `items`, a `failed` read must not come without its
      // error item. Only onto a record this run already holds, though; one
      // this write creates may be lost to another request taking the id
      // ("absent"), so its items follow the write that wins it.
      if (current !== undefined) {
        options.stores.request.persistItems(options.requestId, items);
        await options.stores.request.flushItems(options.requestId);
      }
      const written = await options.stores.request.set(
        options.requestId,
        failed,
        current === undefined ? "absent" : "any"
      );
      if (written.ok) {
        writtenIncarnation = resolveRequestIncarnation(failed);
        if (current === undefined) {
          options.stores.request.persistItems(options.requestId, items);
          await options.stores.request.flushItems(options.requestId);
        }
        settled = true;
      }
    }
  } catch (err) {
    logRuntimeEvent(options.logger, "warn", "[flow-state] failed to settle a setup failure", {
      requestId: options.requestId,
      error: String(err)
    });
  }

  if (settled) {
    try {
      await options.response.emitItemAdded(item);
      await options.response.emitItemDone(item);
      await options.response.emitRequestStatus("failed");
    } catch {
      // The record write is what a polling client sees; stream emit is extra.
    }
  }

  logRuntimeEvent(options.logger, "error", "[flow-state] action setup failed", {
    requestId: options.requestId,
    error: summarizeForLog(normalized)
  });
  return writtenIncarnation;
}

/** Record fields a patch may carry beside the status and the result. */
type RequestRecordFields = Omit<Partial<RequestRecord>, "status" | "result">;

/** Every harness run the request has spent so far, as its ledger holds them, for its record. */
function spentHarnessRunsOf(ctx: object): HarnessRunSpend[] | undefined {
  const runs = (ctx as { readonly [REQUEST_SPEND_SEAM]?: RequestSpendSeam })[REQUEST_SPEND_SEAM]?.total?.().harnessRuns;
  return runs === undefined || runs.length === 0 ? undefined : runs.map((run) => ({ ...run }));
}

// FIX-2145.
/**
 * Writes an interrupted request's settled spend once its ending has handed it
 * on, only while the record is still `interrupted` under this
 * request and no later settlement recorded a further cursor.
 */
async function recordSettledSpend(
  stores: StoreRegistry,
  requestId: string,
  incarnation: string,
  spend: { spentByModel: RequestRecord["spentByModel"]; spentHarnessRuns: RequestRecord["spentHarnessRuns"]; spentThroughItemIndex: number }
): Promise<void> {
  const current = await stores.request.get(requestId);
  if (current?.status !== "interrupted" || (current.spentThroughItemIndex ?? -1) > spend.spentThroughItemIndex) return;
  await stores.request.setFieldsIfStatus(requestId, spend, ["interrupted"], Date.now(), incarnation);
}

// FIX-1661.
/**
 * Ends a request's record: its status and the action result built from
 * `settlement` land in one write, so a poller never sees a final status
 * without its result. A suspension goes through here too, and
 * clears any result a prior write left.
 */
async function settleRequestRecord(
  stores: StoreRegistry,
  requestId: string,
  settlement: RequestSettlement,
  fields: RequestRecordFields
): Promise<string | undefined> {
  return writeRequestRecordPatch(stores, requestId, {
    ...fields,
    ...settledRecordFields(settlement)
  });
}

/**
 * Applies a partial request-record update when a record exists.
 * Strips ephemeral content from items before writing to the store.
 *
 * Internal: call {@link settleRequestRecord},
 * whose types keep a final status from landing without its result.
 *
 * @returns The incarnation of the record written, or `undefined` when there
 *   was none to patch.
 */
async function writeRequestRecordPatch(
  stores: StoreRegistry,
  requestId: string,
  patch: Partial<RequestRecord>
): Promise<string | undefined> {
  const current = await stores.request.get(requestId);
  if (current === undefined) {
    return undefined;
  }

  const sanitized = patch.items !== undefined
    ? { ...patch, items: itemsForPersistedRecord(patch.items) }
    : patch;

  // Request-record patches (items, status, timestamps) are written outside
  // the state CAS path — the state field is never patched here. Using "any"
  // preserves last-write-wins for these framework-internal updates.
  await stores.request.set(
    requestId,
    { ...current, ...sanitized, updatedAt: Date.now() },
    "any"
  );
  return resolveRequestIncarnation(current);
}

/**
 * Wait out item and event writes still queued under `requestId` before the
 * finalization stamp. Both queues are settled independently, so one failing
 * never skips the other. Past the terminal status, so a failure is logged
 * rather than thrown: it changes nothing about how the run ended.
 *
 * @returns `false` when either flush failed. The run then cannot vouch that
 *   nothing it wrote is still landing, so the caller does not stamp, exactly
 *   as when the stamp itself fails.
 */
async function settlePendingWrites(
  stores: StoreRegistry,
  requestId: string,
  logger: RuntimeLogger
): Promise<boolean> {
  const results = await Promise.allSettled([
    stores.request.flushItems(requestId),
    stores.request.flushEvents(requestId)
  ]);
  let settled = true;
  for (const result of results) {
    if (result.status === "rejected") {
      settled = false;
      logRuntimeEvent(logger, "warn", "[flow-state] late write failed before finalization", {
        requestId, error: String(result.reason)
      });
    }
  }
  return settled;
}

/**
 * Statuses a run leaves its record in when it has finished for good: every
 * terminal status except `suspended`, whose run resumes under the same id.
 */
const FINALIZABLE_STATUSES = ["completed", "failed", "incomplete", "aborted", "interrupted"] as const;

/** Attempts at the finalization stamp before leaving it to the stale sweep. */
const FINALIZE_ATTEMPTS = 3;

/**
 * Record that this run has finished writing under its request id, as its last
 * write before leaving the active registry. Session retention deletes a
 * request only once this is set.
 *
 * Conditional on this run's own record (`recordIncarnation`, the incarnation
 * of the record its terminal patch wrote) still existing in a terminal
 * status. So it never recreates a record a sibling has already deleted, never
 * stamps a new request that has since taken the id (even one created in the
 * same millisecond), and never stamps one a new run has taken back to
 * `in_progress`. With no terminal record to fence on there is nothing to
 * stamp.
 *
 * A store error is retried, then reported by returning `false`, never thrown:
 * the run has succeeded or failed already. The caller then leaves the run in
 * the active registry, where its heartbeat has stopped, so the stale-request
 * sweep finds it and stamps it. Until then the record is only kept longer.
 *
 * @returns `false` when every attempt threw; `true` otherwise.
 */
async function finalizeRequestRecord(
  stores: StoreRegistry,
  requestId: string,
  recordIncarnation: string | undefined,
  logger: RuntimeLogger
): Promise<boolean> {
  if (recordIncarnation === undefined) return true;
  for (let attempt = 1; attempt <= FINALIZE_ATTEMPTS; attempt++) {
    const now = Date.now();
    try {
      await stores.request.setFieldsIfStatus(
        requestId,
        { finalizedAtMs: now },
        FINALIZABLE_STATUSES,
        now,
        recordIncarnation
      );
      return true;
    } catch (err) {
      logRuntimeEvent(logger, "warn", "[flow-state] request finalization failed", {
        requestId, attempt, error: String(err)
      });
      if (attempt < FINALIZE_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
      }
    }
  }
  return false;
}

/**
 * Best-effort logical path of the block that was in flight when a crash
 * interrupted a request — the highest-`itemIndex` `block_trace` whose status
 * is still `in_progress` in the prior log. Returns `undefined` when none is
 * found (the field is optional on `ContinuationItem` precisely for this case).
 */
function findResumedAtPath(priorItems: readonly RuntimeItem[]): string | undefined {
  let best: { itemIndex: number; path: string } | undefined;
  for (const item of priorItems) {
    if (item.type !== "block_trace") continue;
    const trace = item as BlockTraceItem;
    if (trace.status !== "in_progress") continue;
    const parsed = parseBlockInstanceId(trace.blockInstanceId);
    if (parsed === undefined) continue;
    if (best === undefined || trace.itemIndex > best.itemIndex) {
      best = { itemIndex: trace.itemIndex, path: parsed.path };
    }
  }
  return best?.path;
}

/** The lifecycle hook an observer runs for: its own block path, `observer[<hook>]`. */
type ObserverHook =
  | "request.onStarted"
  | "request.onCompleted"
  | "request.onErrored"
  | "request.onFinished"
  | "action.onCompleted"
  | "action.onErrored";

/** How an observer runs: the hook it runs for, and the request's seams and logger. */
type ObserverRunOptions = {
  hook: ObserverHook;
  internalSeams: InternalExecutionSeams;
  logger?: RuntimeLogger;
};

/**
 * Executes observer blocks and propagates observer failures to the caller.
 */
async function runObserver(
  observer: BlockDefinition<any, any> | undefined,
  input: unknown,
  ctx: ExecutionContext,
  options: ObserverRunOptions
): Promise<void> {
  if (observer === undefined) {
    return;
  }

  const result = await executeBlock({
    block: observer,
    input,
    ctx,
    internalSeams: options.internalSeams,
    metadata: {
      scope: "request",
      // Beside the action block's `root`, never on it (see blockPathObserver).
      blockPath: blockPathObserver(options.hook)
    },
    // Without this, executeBlock falls back to DEFAULT_RUNTIME_LOGGER, whose
    // debug/info levels write via console.debug/console.info — straight to
    // stdout, corrupting NDJSON (fsdev run) and the chat transcript (fsdev
    // chat) for every request-lifecycle observer (onFinished/onCompleted/
    // onErrored), regardless of the caller's configured log level.
    logger: options.logger
  });

  if (result.error !== undefined) {
    throw result.error;
  }
}

/**
 * Executes observer blocks while swallowing observer failures.
 */
async function runObserverSafely(
  observer: BlockDefinition<any, any> | undefined,
  input: unknown,
  ctx: ExecutionContext,
  options: ObserverRunOptions
): Promise<void> {
  if (observer === undefined) {
    return;
  }

  try {
    await runObserver(observer, input, ctx, options);
  } catch {
    // Preserve primary request failure and avoid masking it with observer failures.
  }
}

/** The request's task stamp for an item the runtime builds itself, or nothing. */
function requestTaskStamp(taskId: string | undefined): { taskId?: string } {
  return taskId !== undefined ? { taskId } : {};
}

/**
 * Emits an internal terminal error item when the response emitter supports item events.
 * `taskId` is the request's task (the action's `taskOf`), stamped on the item.
 */
async function emitTerminalError(
  ctx: ExecutionContext,
  error: FlowError,
  taskId?: string
): Promise<void> {
  if (
    typeof ctx.response !== "object" ||
    ctx.response === null ||
    typeof (ctx.response as { emitItemAdded?: unknown }).emitItemAdded !== "function" ||
    typeof (ctx.response as { emitItemDone?: unknown }).emitItemDone !== "function"
  ) {
    return;
  }

  const response = ctx.response as unknown as {
    emitItemAdded: (item: ErrorItem) => Promise<unknown>;
    emitItemDone: (item: ErrorItem) => Promise<unknown>;
  };

  // Fold the error cause chain into details so intermediate failures aren't
  // swallowed on the terminal error item. `displayCause` unwraps the synthetic
  // layer normalizeError adds for plain throws, matching the tool-output seam.
  const details = errorDetailsWithCause({
    details: error.details,
    cause: displayCause(error),
  });
  const item: ErrorItem = {
    id: `item_error_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    type: "error",
    status: "failed",
    requestId: ctx.requestRuntime.requestId,
    itemIndex: getResponseItemCount(ctx.response),
    provenance: RUNTIME_PROVENANCE,
    ts: Date.now(),
    message: error.message,
    code: error.code,
    ...(details ? { details } : {}),
    ...requestTaskStamp(taskId)
  };

  await response.emitItemAdded(item);
  await response.emitItemDone(item);
}


function getActionTokenBudget(action: ActionCore): {
  maxTotalTokens: number;
  warnAt?: number;
  onExceeded: "error" | "stop" | "warn";
} | undefined {
  if (action.tokenBudget === undefined) {
    return undefined;
  }

  return {
    maxTotalTokens: action.tokenBudget.maxTotalTokens,
    warnAt: action.tokenBudget.warnAt,
    onExceeded: action.tokenBudget.onExceeded ?? "error"
  };
}

async function emitBudgetWarning(
  ctx: ExecutionContext,
  message: string,
  taskId?: string
): Promise<void> {
  if (
    typeof ctx.response !== "object" ||
    ctx.response === null ||
    typeof (ctx.response as { emitItemAdded?: unknown }).emitItemAdded !== "function" ||
    typeof (ctx.response as { emitItemDone?: unknown }).emitItemDone !== "function"
  ) {
    return;
  }

  const response = ctx.response as unknown as {
    emitItemAdded: (item: any) => Promise<unknown>;
    emitItemDone: (item: any) => Promise<unknown>;
  };

  const item = {
    id: `item_status_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    type: "status",
    status: "completed",
    transient: true,
    requestId: ctx.requestRuntime.requestId,
    itemIndex: getResponseItemCount(ctx.response),
    provenance: RUNTIME_PROVENANCE,
    ts: Date.now(),
    message,
    detail: { code: "system.token_budget_warning" },
    ...requestTaskStamp(taskId)
  };

  await response.emitItemAdded(item);
  await response.emitItemDone(item);
}

/**
 * Emits a persistent status item indicating the request was stopped by the user.
 * `taskId` is the request's task (the action's `taskOf`), stamped on the item.
 */
async function emitAbortedMessage(
  ctx: ExecutionContext,
  taskId?: string
): Promise<void> {
  if (
    typeof ctx.response !== "object" ||
    ctx.response === null ||
    typeof (ctx.response as { emitItemAdded?: unknown }).emitItemAdded !== "function" ||
    typeof (ctx.response as { emitItemDone?: unknown }).emitItemDone !== "function"
  ) {
    return;
  }

  const response = ctx.response as unknown as {
    emitItemAdded: (item: StatusItem) => Promise<unknown>;
    emitItemDone: (item: StatusItem) => Promise<unknown>;
  };

  const item: StatusItem = {
    id: `item_status_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    type: "status",
    status: "completed",
    requestId: ctx.requestRuntime.requestId,
    itemIndex: getResponseItemCount(ctx.response),
    provenance: RUNTIME_PROVENANCE,
    ts: Date.now(),
    message: "Request was stopped.",
    detail: { code: REQUEST_STOPPED_CODE },
    ...requestTaskStamp(taskId)
  };

  await response.emitItemAdded(item);
  await response.emitItemDone(item);
}

// BP-031.
/**
 * Public action execution API using default internal seams.
 *
 * A caller's `metadata` never carries a delivery origin: the key is dropped
 * here. The one origin this entry keeps is the one the host itself recorded
 * for `requestId` when it accepted the request and handed it to an external
 * runner ({@link callerRunMetadata}), which is how a queue worker or any other
 * runner's worker replays a webhook-fired run without the caller being able to
 * claim one (`delivery-origin.ts`).
 */
export async function runAction<
  TFlow extends FlowInstance = FlowInstance,
  TActionName extends keyof TFlow["actions"] & string = keyof TFlow["actions"] & string
>(
  options: RunActionOptions<TFlow, TActionName>
): Promise<ExecutionResult> {
  return runFrameworkAction({ ...options, metadata: await callerRunMetadata(options) });
}

/**
 * The metadata the public {@link runAction} runs a caller's options with: the
 * caller's own bag without a delivery origin, plus the origin the host
 * recorded for `requestId` when it accepted the request. That record is the
 * one the host wrote before handing the request to a runner, never anything in
 * the caller's options, and it counts only for a framework-stamped source and
 * only when it is for the same source and session the caller names. A direct
 * call, a job enqueued around the host, or one queued before the record carried
 * the mark has no such record and runs unmarked. Module-internal: exported for
 * its tests, not from the package.
 */
export async function callerRunMetadata(
  options: Pick<RunActionOptions, "requestId" | "source" | "sessionId" | "stores" | "metadata">
): Promise<Record<string, unknown> | undefined> {
  const metadata = withoutDeliveryOrigin(options.metadata);
  if (options.requestId === undefined || !isFrameworkStampedSource(options.source)) return metadata;
  const accepted = await options.stores.request.get(options.requestId);
  if (accepted == null || accepted.source !== options.source || accepted.sessionId !== options.sessionId) return metadata;
  const origin = readDeliveryOrigin(accepted.source, accepted.metadata);
  return origin === undefined ? metadata : { ...metadata, ...deliveryOriginMetadata(origin) };
}

/**
 * {@link runAction} for the engine's own in-process replays of a request the
 * host accepted (the in-process runner, recovery, continuation): the record's
 * metadata passes through whole, delivery origin included. Never for a
 * caller's options.
 */
export async function runFrameworkAction<
  TFlow extends FlowInstance = FlowInstance,
  TActionName extends keyof TFlow["actions"] & string = keyof TFlow["actions"] & string
>(
  options: RunActionOptions<TFlow, TActionName>
): Promise<ExecutionResult> {
  return runActionInternal({
    ...options,
    internalSeams: NOOP_INTERNAL_EXECUTION_SEAMS
  });
}

/**
 * Internal action execution entrypoint with injectable seams for instrumentation/testing.
 *
 * Counts the run as a live attempt of its request id for its whole duration
 * (see `request-attempts.ts`), so a run that overlaps another of the same
 * request leaves stamping and deregistering to whichever ends last.
 */
export async function runActionInternal<
  TFlow extends FlowInstance = FlowInstance,
  TActionName extends keyof TFlow["actions"] & string = keyof TFlow["actions"] & string
>(
  received: RunActionInternalOptions<TFlow, TActionName>
): Promise<ExecutionResult> {
  // A caller may hand a raw registry (FIX-2426): its request and session
  // writes publish on the bus all the same, so a view elsewhere hears them.
  const options = { ...received, stores: withChangeBus(received.stores) };
  const requestId = options.requestId ?? generateId("req");
  // Caller metadata never carries a resume instruction (BP-031, FIX-1707):
  // drop `resumeContext` / `resumeOf` before anything reads or persists it. A
  // resolution arrives only as the typed `options.resumeContext`.
  if (hasResumeMetadata(options.metadata)) {
    logRuntimeEvent(
      options.runtimeConfig.logger ?? DEFAULT_RUNTIME_LOGGER,
      "warn",
      "[flow-state] ignored resume keys in request metadata",
      { requestId, flowKind: options.flow.kind, actionName: options.actionName }
    );
  }
  const metadata = stripResumeMetadata(options.metadata);
  const attempt = beginRequestAttempt(options.stores.request, requestId);
  try {
    return await runActionAttempt({ ...options, requestId, metadata }, attempt);
  } finally {
    // Reached with the attempt still open only when the run ended by
    // throwing rather than through its own finalization (a setup failure, or
    // an error past its terminal write). If it was the last live attempt and
    // a terminal record is waiting for its stamp (its own, or one an earlier
    // attempt left it), stamp now: nothing else will, and an unstamped record
    // is never evicted.
    if (attempt.end() && attempt.leftToStamp() !== undefined) {
      await finalizeAfterLastAttempt(options, requestId, attempt.leftToStamp());
    }
    // However the run ended, once no attempt of the request is live here
    // nothing more is written under the id from this process: the store
    // drops what it kept to make the request's item writes incremental.
    if (!hasLiveRequestAttempt(options.stores.request, requestId)) {
      try {
        await options.stores.request.releaseItemTracking?.(requestId);
      } catch (err) {
        logRuntimeEvent(options.runtimeConfig.logger ?? DEFAULT_RUNTIME_LOGGER, "warn",
          "[flow-state] releasing the request's item tracking failed", { requestId, error: String(err) });
      }
    }
  }
}

// FIX-2082; FIX-2239.
/**
 * A request that ended may be one a `dispatcher({ wait: true })` waits on:
 * resume the request parked on it, in the session that dispatched
 * it. A run that resumed the request (a person answered or stopped it) also
 * resumes what its own session queued behind it. Best-effort, read
 * off the settled record: a resume this misses is caught by the deadline
 * sweep, which looks at what each waited-on request came to.
 */
async function resumeWaitingParent(
  options: Pick<RunActionInternalOptions, "stores" | "runtimeConfig" | "resumeContext">,
  requestId: string,
  logger: RuntimeLogger
): Promise<void> {
  const deps = options.runtimeConfig.requestHost?.parkedStop;
  if (deps === undefined) return;
  try {
    const record = await options.stores.request.get(requestId);
    if (record !== undefined) await resumeRequestWaiters(deps, record, { ownSession: options.resumeContext !== undefined });
  } catch (err) {
    logRuntimeEvent(logger, "warn", "[flow-state] the request waiting on this one was not resumed: the deadline sweep looks again", {
      requestId, error: String(err)
    });
  }
}

/**
 * Stamp and deregister for the last attempt of a request when it ended by
 * throwing. Best-effort: the run's own error is what propagates, and a
 * record left unstamped stays registered for the stale-request sweep.
 */
async function finalizeAfterLastAttempt(
  options: Pick<RunActionInternalOptions, "stores" | "runtimeConfig" | "resumeContext">,
  requestId: string,
  incarnation: string | undefined
): Promise<void> {
  const logger = options.runtimeConfig.logger ?? DEFAULT_RUNTIME_LOGGER;
  try {
    const writesSettled = await settlePendingWrites(options.stores, requestId, logger);
    await resumeWaitingParent(options, requestId, logger);
    const finalized =
      writesSettled &&
      (await finalizeRequestRecord(options.stores, requestId, incarnation, logger));
    if (finalized) await options.stores.activeRequests.deregister(requestId);
  } catch (err) {
    logRuntimeEvent(logger, "warn", "[flow-state] request finalization failed", {
      requestId, error: String(err)
    });
  }
}

async function runActionAttempt<
  TFlow extends FlowInstance = FlowInstance,
  TActionName extends keyof TFlow["actions"] & string = keyof TFlow["actions"] & string
>(
  options: RunActionInternalOptions<TFlow, TActionName>,
  attempt: RequestAttempt
): Promise<ExecutionResult> {
  const startedAt = Date.now();
  const action = resolveAction(
    options.flow,
    options.actionName,
    options.source,
    options.metadata,
    options.resolvedActionCore
  );
  // The trusted-input gate (BR-4, FIX-1442). `orgId` is required by the type,
  // but this seam is reachable from untyped JavaScript, from an adapter that
  // assembles the options bag dynamically, and from a durable job replayed out
  // of a queue written before the field existed — none of which the type
  // reaches. Checked here, before anything is written, so avoiding the resolver
  // cannot become a way to run without an organization.
  if (!isValidOrgId(options.orgId)) {
    throw new OrgRequiredError(options.flow.kind, "runAction");
  }
  // Every run names its session (the convergence point every writer passes
  // through): refused here, before anything is registered or written, for a
  // caller the required type does not reach. The engine never makes one up;
  // an entry point with no conversation makes a one-off id before it gets here.
  if (typeof options.sessionId !== "string" || options.sessionId.length === 0) {
    throw new SessionRequiredError(options.flow.kind, "runAction");
  }

  // Always set by `runActionInternal`.
  const requestId = options.requestId as string;
  const internalSeams = options.internalSeams ?? NOOP_INTERNAL_EXECUTION_SEAMS;
  const response = options.responseEmitter ?? createInternalResponseEmitter({
    requestId,
    internalSeams: undefined,
    startSequenceNumber: options.startSequenceNumber,
    startItemIndex: options.startItemIndex,
    maxRecordedValueBytes: options.runtimeConfig.maxRecordedValueBytes
  });

  // Same-request continuation (FIX-811): the re-entry emitter holds only
  // post-resume items, but every persist — incremental AND terminal — must
  // write the FULL pause→continue log so a replace-style store (e.g.
  // filesystem) never truncates the pre-suspension history mid-run, and a crash
  // between resume and completion keeps the whole log. Assigned once replay mode
  // is determined below; until then `itemsToPersist()` is the live items as-is.
  let isReplayMode = false;
  let priorItemsForMerge: readonly RuntimeItem[] = [];
  const itemsToPersist = (): RuntimeItem[] =>
    isReplayMode ? mergeItemsById(priorItemsForMerge, response.getItems()) : response.getItems();
  // What a running request's incremental persists write: the log its record
  // will hold when it settles (FIX-1735).
  const persistableItems = (): RuntimeItem[] => itemsForPersistedRecord(itemsToPersist());

  if (options.onItem !== undefined) {
    // Fan every item to the caller's listener, transient ones included (they
    // are live-only and absent from the persisted log). subscribeToItems
    // returns an unsubscribe fn; the emitter is scoped to this run and
    // discarded once it completes, so no manual teardown is needed.
    response.subscribeToItems(options.onItem);
  }

  const logger = options.runtimeConfig.logger ?? DEFAULT_RUNTIME_LOGGER;
  const resolvedRetention = resolveRetentionPolicy(options.flow.session?.retention, {
    staleThresholdMs: options.runtimeConfig.requestHost?.staleThresholdMs
  });

  response.setLogCallback((eventType, detail) => {
    // A value the record left out is a step breaking BP-042: warn, so its
    // owner sees which step and how big (FIX-1772).
    const level = eventType === "item.value_omitted" ? "warn" : "debug";
    logRuntimeEvent(logger, level, `[flow-state] ${eventType}`, {
      requestId,
      actionName: options.actionName,
      flowKind: options.flow.kind,
      ...detail
    });
  });

  // FSDEV_DEBUG_EVENTS_RATE_MS=<ms> turns on a periodic stderr log that
  // summarises events-per-second by (transient, type) bucket. Useful when
  // the on-disk events log grows fast and the operator wants to see how
  // much is real work vs. polling noise. Off when the env var is unset.
  let eventsRateInterval: ReturnType<typeof setInterval> | undefined;
  const eventsRateMsRaw = typeof process !== "undefined" ? process.env?.FSDEV_DEBUG_EVENTS_RATE_MS : undefined;
  const eventsRateMs = eventsRateMsRaw !== undefined ? Number(eventsRateMsRaw) : 0;
  if (Number.isFinite(eventsRateMs) && eventsRateMs > 0) {
    const counts = new Map<string, number>();
    response.addEventObserver((event) => {
      const itemType =
        event.type === "item.added" || event.type === "item.done"
          ? `(${(event.item as { type?: string }).type ?? "?"})`
          : "";
      const key = `${event.type}${itemType}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    let lastTick = Date.now();
    eventsRateInterval = setInterval(() => {
      const now = Date.now();
      const windowMs = now - lastTick;
      lastTick = now;
      if (counts.size === 0) return;
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      const summary = ranked
        .map(([key, n]) => `${key}=${n} (${Math.round((n / windowMs) * 1000)}/s)`)
        .join(" ");
      counts.clear();
      // eslint-disable-next-line no-console
      console.error(`[fsd-events] window=${windowMs}ms req=${requestId} ${summary}`);
    }, eventsRateMs);
    // Don't keep the event loop alive solely for this diagnostic.
    eventsRateInterval.unref?.();
  }

  // Set up TTS pipeline if the flow has voice.tts configured AND the client
  // explicitly opted in (ttsEnabled: true). TTS is off by default — we don't
  // want to synthesize audio unless the client specifically asks for it.
  // TTS hook is constructed later (after `composedSignal` exists) so the
  // request-level abort signal can be threaded into provider calls. The
  // observer must still be registered before action execution emits content
  // deltas; `composedSignal` is created well before that point.
  let ttsHook: TTSEmitterHook | undefined;
  const voiceConfig = options.flow.voice;
  const voiceMeta = options.metadata?.voice as
    | { ttsEnabled?: boolean; inputModality?: string }
    | undefined;
  const ttsEnabled = voiceMeta?.ttsEnabled === true;

  // --- Abort controller: register so the abort endpoint can signal cancellation ---
  // Register just before `createExecutionContext` to minimize the leak window
  // if setup (registry register, session update, initial emits) throws before
  // the main try/catch. Registration must happen before createExecutionContext
  // because composedSignal is consumed by it.
  const registry = options.stores.activeRequests;
  const source = options.source ?? "http";

  // --- Owner admission (before anything is registered or written) ---
  // The session this run addresses and the request record it may adopt must
  // belong to THIS flow instance. Checked here, ahead of the active-request
  // registration and the `latestRequestId` stamp below, so a request addressed
  // to the wrong copy of a flow has no effect on the right copy's records: no
  // heartbeat under its id, no auto-resume target moved, no adoption. The
  // create-race winner is re-checked in `createExecutionContext`, which is the
  // only place a record this run did not load can appear.
  const sessionKey = resolveSessionStorageKey(options.sessionId, options.tenantId);
  const [admittedSession, admittedRequest] = await Promise.all([
    options.stores.session.get(sessionKey),
    options.stores.request.get(requestId)
  ]);
  // Another user's session, then another flow instance's: a session id is an
  // address, and the caller learns nothing of a session that is not theirs.
  assertSessionAdmitted(options.flow, admittedSession, {
    sessionId: options.sessionId,
    userId: options.userId,
    tenantId: options.tenantId
  });
  // A session this run would bring into existence, on a flow that checks its
  // creates: refused here, at the door, with nothing registered or written.
  // Two layers on purpose, so neither can be optimized away: this refuses
  // before anything is registered; the birth in
  // `createExecutionContext` runs the same check again only if the session is
  // still absent when the context is built (deleted in between).
  if (admittedSession === undefined && options.flow.session?.createCheck !== undefined) {
    await checkSessionCreate(options.stores, {
      flow: options.flow,
      sessionId: options.sessionId,
      principal: {
        userId: options.userId,
        orgId: options.orgId,
        ...(options.tenantId !== undefined ? { tenantId: options.tenantId } : {})
      },
      fromCaller: true,
      via: "action"
    });
  }
  if (admittedRequest !== undefined && !ownsRecord(options.flow, admittedRequest)) {
    const refusal = foreignRecordRefusal(options.flow, admittedRequest);
    throw new FlowInstanceBindingMismatchError(
      "request",
      requestId,
      options.flow.id,
      refusal.detail,
      refusal.reason
    );
  }
  // And to THIS caller: a request id is an address, so another user's record
  // under it is never adopted, heartbeated or written by this run, and nor is
  // the caller's own from before organizations (BR-14).
  if (admittedRequest !== undefined) {
    assertRequestOwner(
      admittedRequest,
      { userId: options.userId, orgId: options.orgId, tenantId: options.tenantId },
      requestId
    );
  }
  // A fresh id is claimed here, before anything is registered or
  // acknowledged: two callers racing on one unused id both read nothing
  // above, and only one of them may be told its request was accepted. The
  // loser is refused now, having written nothing; the winner's
  // `createExecutionContext` adopts this stub, as it adopts the host's
  // enqueue-time one on the queued path.
  //
  // The incarnation this run answers to is the admitted record's, or the one
  // the claim wrote (a same-owner hand-off keeps the holder's). Its abort
  // controller carries it, so an abort fenced on another request under this
  // id cannot fire this run.
  const runIncarnation = resolveRequestIncarnation(
    admittedRequest ??
      (await claimRequestRecord(
        options.stores,
        options.flow,
        createInitialRequestRecord(
          {
            requestId,
            flowKind: options.flow.kind,
            flowId: options.flow.id,
            actionName: options.actionName as string,
            userId: options.userId,
            sessionId: options.sessionId,
            tenantId: options.tenantId,
            orgId: options.orgId,
            source,
            ...(options.resolvedBy !== undefined ? { resolvedBy: options.resolvedBy } : {}),
            metadata: options.metadata,
            input: options.input,
            attachments: options.attachments
          },
          Date.now()
        )
      ))
  );
  // The incarnation this run executes as: admission's, until the execution
  // context adopts the record and says otherwise (see the re-tag below).
  let currentIncarnation = runIncarnation;
  // Until the context has adopted the record, which request this run is is not
  // settled, so no stored cancel is delivered: one delivered for admission's
  // request would stay on this run's controller if another request took the id.
  let incarnationSettled = false;
  /**
   * Whether a cancel is recorded on the request this run executes as. The flag
   * is read first, as the O(1) `isAbortRequested`, and only when it is set is
   * the record read, to check it is still this run's request and not a later
   * one that took the id. The common path stays one narrow read.
   */
  const abortRecordedForThisRun = async (): Promise<boolean> => {
    if (!(await options.stores.request.isAbortRequested(requestId))) return false;
    const record = await options.stores.request.get(requestId);
    return (
      record !== undefined &&
      record.abortRequested === true &&
      resolveRequestIncarnation(record) === currentIncarnation
    );
  };

  await registry.register({
    requestId,
    flowKind: options.flow.kind,
    flowId: options.flow.id,
    actionName: options.actionName as string,
    sessionId: options.sessionId,
    userId: options.userId,
    orgId: options.orgId,
    // Carry the tenant so recovery re-dispatches the retry in-tenant (FIX-682).
    tenantId: options.tenantId,
    source,
    input: options.input,
    metadata: options.metadata,
    startedAt: Date.now(),
    lastHeartbeatAt: Date.now()
    // No `queuedAt`, and that omission is load-bearing (FIX-999). When an
    // external worker claims a job the host registered at enqueue time, this
    // re-register replaces that entry wholesale — dropping the queued marker
    // and handing the entry to the heartbeat timer below. That is the entire
    // claim transition: from here a dead worker is reaped on the ordinary
    // stale-heartbeat path, with no queued grace protecting it.
  });

  // The run is discoverable from here (FIX-982). Placed immediately after the
  // write it reports on, so it can never run ahead of it. Discoverable is NOT
  // yet safe to hand ownership to — see `onExecutionStarted`, fired at the main
  // try below, for the boundary that is.
  options.onRegistered?.();

  const heartbeatIntervalMs = options.flow.request?.heartbeatIntervalMs ?? 10_000;

  // --- Cross-process abort delivery (FIX-1026) ---
  // `/abort` records the intent durably wherever it is called; this is the
  // reader that makes it land on the process actually running the work. It
  // rides the heartbeat tick rather than adding a cadence of its own, so
  // worst-case cancellation latency is `heartbeatIntervalMs`.
  //
  // Latched on DELIVERY, not on detection. `runAction` installs this timer
  // well before `registerAbortController` below, so a tick can legitimately
  // read a pre-set flag and find no controller to fire; latching there would
  // suppress every later poll and silently defeat pre-start cancellation. A
  // tick that cannot deliver changes nothing and tries again next interval.
  let deliveredAbort = false;
  // Ticks can overlap: `setInterval` fires again while an earlier callback is
  // still awaiting, which is exactly what happens when the store is slow. Both
  // would read the flag and both would call `abortRequest` (which keeps
  // returning true while the controller is registered, aborted or not),
  // doubling store reads precisely when the store is already degrading.
  let abortPollInFlight = false;
  // Set once the run has reached its terminal status. The success path keeps
  // the timer running through `onFinished` so the heartbeat shows the run is
  // still alive, but there is nothing left to cancel.
  let abortPollClosed = false;
  // Incarnation of the record this run's terminal patch wrote, so the final
  // `finalizedAtMs` stamp lands on that record and no other.
  let terminalRecordIncarnation: string | undefined;
  // Set while an interrupted ending still owes its spend (FIX-2145).
  let releaseInterruptedEnding: (() => void) | undefined;
  attempt.trackTerminal(() => terminalRecordIncarnation);

  /**
   * One abort-intent poll. Reads the narrow projection rather than the record —
   * `get()` materializes the whole item history on the persistent adapters, and
   * this runs for the life of every request.
   *
   * Failures are swallowed with a warning: a transient store error must never
   * abort or fail a healthy run, which would be a worse outcome than the gap
   * this closes.
   */
  const pollAbortIntent = async (): Promise<void> => {
    if (deliveredAbort || abortPollInFlight || abortPollClosed || !incarnationSettled) return;
    abortPollInFlight = true;
    try {
      if (!(await abortRecordedForThisRun())) return;
      // Returns false when no controller is registered yet. Not a delivery, so
      // the latch stays unset and the next tick retries.
      if (!abortRequest(requestId, currentIncarnation)) return;
      deliveredAbort = true;
      logRuntimeEvent(logger, "info", "[flow-state] [abort] cross-process abort delivered", {
        requestId
      });
    } catch (err) {
      logRuntimeEvent(logger, "warn", "[flow-state] abort-intent poll failed", {
        requestId, error: String(err)
      });
    } finally {
      abortPollInFlight = false;
    }
  };

  const heartbeatTimer = heartbeatIntervalMs > 0
    ? setInterval(() => {
        // The two halves share a timer, not a fate. The heartbeat writes to the
        // active-request registry; the poll reads the request store. They are
        // different stores and fail independently, so the heartbeat keeps its
        // own `.catch()` and is deliberately not awaited here — a registry
        // outage must not silently disable cancellation on a deployment that
        // meets every documented requirement.
        registry.heartbeat(requestId).catch((err) => {
          logRuntimeEvent(logger, "warn", "[flow-state] heartbeat write failed", {
            requestId, error: String(err)
          });
        });
        void pollAbortIntent();
      }, heartbeatIntervalMs)
    : undefined;

  /**
   * Stop the shared heartbeat/abort-poll timer.
   *
   * Everything between the timer install above and `registerAbortController`
   * below runs with the timer live and no controller to fire, and it touches
   * the stores (the session update, the initial status emits). A rejection
   * there leaves through NEITHER cleanup path — the pre-transition catch and
   * the terminal paths all sit further down — so without this the timer
   * outlives the request that owns it and keeps polling the request store on
   * every interval for the life of the process. One orphaned reader per failed
   * request, and the outage that fails them is the moment the store can least
   * afford the extra load. Any await added in this window belongs inside one
   * of the guards below.
   */
  const stopHeartbeatTimer = (): void => {
    if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
  };

  // --- Update session's latestRequestId for auto-resume discovery ---
  try {
    // Tenant-namespaced key (FIX-682) so this lands on the same record the
    // execution context reads/writes; a bare key would miss a tenant session.
    // Re-read rather than reusing the admission load above: the incarnation
    // guard below compares against the record as it is NOW, after this run
    // has registered, which is the moment a replacement session becomes
    // visible.
    const session = await options.stores.session.get(sessionKey);

    // INCARNATION GUARD for a delivery into an existing session, and it sits
    // here for the reason the tenant guard below makes plain.
    //
    // The seam's checks — owner, tenant, org, flow boundary — all read the
    // recipient's record BEFORE this dispatch. Acceptance and execution are
    // not the same moment: a delivery can be accepted, sit behind a held
    // concurrency key, and run later, in a plain single-process deployment. A
    // recipient session deleted and recreated under the same id in that
    // window gets a NEW lineage, and nothing downstream re-checks —
    // `createExecutionContext` validates user, tenant and org bindings and
    // not parentage. The seam's approval would then execute against a
    // *replacement* session.
    //
    // Placed immediately after the load and before the write, beside the
    // tenant-binding guard, because the two are the same shape for the same
    // reason: both compare a property of the just-loaded session against the
    // request before letting that `latestRequestId` write land. It cannot be
    // moved earlier: the acceptance-time writes — the `activeRequests` entry
    // and the `in_progress` stub — happen while the original session is still
    // alive, so a check placed before them would pass and prove nothing.
    // Those two are therefore RECONCILED here rather than prevented.
    //
    // What this does and does not promise: a mismatch visible here drops the
    // delivery and reconciles the acceptance-time writes. A recreate landing
    // AFTER this check is narrower and is not promised against — closing that
    // needs a predicate CAS the scope store does not have.
    const stamp = readDispatchStamp(options.source, options.metadata);
    if (stamp?.recipientLineageId !== undefined) {
      const actualLineage = resolveLineageId({ id: sessionKey, lineageId: session?.lineageId });
      if (session === undefined || actualLineage !== stamp.recipientLineageId) {
        logRuntimeEvent(
          logger,
          "warn",
          "[flow-state] dropping a delivery: the recipient session was replaced between " +
            "the dispatch and this run",
          { requestId, sessionId: options.sessionId, flowKind: options.flow.kind }
        );
        stopHeartbeatTimer();
        await reconcileDroppedDelivery(options.stores, requestId);
        throw new Error(
          `Delivery "${requestId}" was dropped: session "${options.sessionId}" was deleted ` +
            "and recreated between the dispatch and this run"
        );
      }
    }

    // Tenant-, user- and organization-binding guards (FIX-682 / FIX-1511):
    // this write runs before createExecutionContext's binding checks, so
    // without them a no-tenant caller passing `sessionId = "${tenant}:${id}"`
    // — or a different user on the same session, or its owner acting for
    // another organization — would overwrite latestRequestId (an
    // auto-resume hijack) even though the run then fails.
    //
    // An entry declared `autoResume: false` never stamps it either: it is a
    // control sent beside a running request, which a reattaching client must
    // still find.
    //
    // A delivery into an EXISTING session does not stamp `latestRequestId` at
    // all. That field serves auto-resume discovery — a client attaching to a
    // session finds the newest request and attaches its stream — and a
    // delivery is not caller-addressed, so no client is waiting to resume it;
    // the recipient's own conversation should not have its auto-resume target
    // replaced by an inbound dispatch. A derived child is its own session and
    // keeps the write.
    //
    // And only to the session admission read and admitted, owned by this
    // flow instance: one deleted and created again under the id since, by
    // anyone and under any flow, is another session, and its pointer is not
    // this request's to move. A session that arrived after admission found
    // none is judged here as admission would have judged it.
    if (
      action.autoResume !== false &&
      stamp?.recipientLineageId === undefined &&
      session !== undefined &&
      (admittedSession === undefined || isSameSession(admittedSession, session)) &&
      ownsRecord(options.flow, session) &&
      tenantMatches(session.tenantId, options.tenantId) &&
      session.userId === options.userId &&
      isValidOrgId(session.orgId) &&
      session.orgId === options.orgId
    ) {
      await options.stores.session.set(
        sessionKey,
        { ...session, latestRequestId: requestId, updatedAt: Date.now() },
        "any"
      );
    }
  } catch (setupError) {
    // Pre-controller window — see `stopHeartbeatTimer`.
    stopHeartbeatTimer();
    throw setupError;
  }

  // --- Incremental item persistence + sequencer checkpoint durability ---
  // `state_snapshot` items are emitted by sequencers at every step boundary
  // with a `key` (the sequencer's blockInstanceId) and a `durable` flag.
  // Durable frames write a fresh checkpoint; terminal frames (final emission
  // for a sequencer's run — success/error/cancel) optionally trigger a
  // cleanup delete based on `flow.request.cleanupCheckpointsOnTerminal`
  // (default `false` — checkpoints are retained for post-mortem inspection).
  //
  // Operations are serialized per `(requestId, blockInstanceId)` so a slow
  // write can't lose its race with a faster terminal delete (when cleanup
  // is enabled) and leave an orphan checkpoint. A flush awaited at request
  // termination ensures the last write/delete completes before the action
  // returns. (FIX-401)
  const cleanupCheckpointsOnTerminal = options.flow.request?.cleanupCheckpointsOnTerminal === true;
  // Set whenever a durable state_snapshot frame is seen — the precise signal
  // that this request exercised durable execution (a `sequencer({ durable })`
  // step ran). Used by the terminal-completion cleanup wire (FIX-141) to
  // decide whether to clean up this request's own durability artifacts.
  let sawDurableFrame = false;
  const checkpointChains = new Map<string, Promise<void>>();
  const checkpointKey = (id: string) => `${requestId}:${id}`;
  function chainCheckpoint(blockInstanceId: string, op: () => Promise<void>): void {
    const k = checkpointKey(blockInstanceId);
    const prior = checkpointChains.get(k) ?? Promise.resolve();
    const next = prior.then(op, op);
    checkpointChains.set(k, next);
  }
  // Checkpoints taken at a suspension (`suspensionId`), held until the
  // suspension is in the log (FIX-2444). Saved before it, a crash in between
  // leaves a checkpoint holding the waiting step's writes with no logged gate
  // for the re-run to settle them at, so they would count twice. Dropped on
  // any other ending: only a logged suspension resumes from one.
  let heldSuspensionCheckpoints: Array<() => void> = [];
  function releaseSuspensionCheckpoints(): void {
    const held = heldSuspensionCheckpoints;
    heldSuspensionCheckpoints = [];
    for (const release of held) release();
  }
  async function flushCheckpoints(): Promise<void> {
    if (checkpointChains.size === 0) return;
    await Promise.allSettled(checkpointChains.values());
  }

  /**
   * Best-effort flush of the per-request TraceStore. Sits alongside the
   * checkpoint flush in every terminal path so adapters with batched I/O
   * (in-memory ring buffer; future SQLite WAL) reach durability before the
   * request completes. Failure here must not affect the action's outcome —
   * trace data is observability, not correctness.
   */
  async function flushTraces(): Promise<void> {
    try {
      await options.stores.traces.flush(requestId);
    } catch (err) {
      logRuntimeEvent(logger, "warn", "[flow-state] trace flush failed", {
        requestId,
        error: String(err)
      });
    }
  }

  response.setItemHooks({
    onItemDone: (item) => {
      if (item.type === "state_snapshot") {
        if (item.durable) {
          sawDurableFrame = true;
          const requestIdForCheckpoint = item.requestId;
          const blockInstanceId = item.provenance.blockInstanceId;
          const parentBlockInstanceId = item.provenance.parentBlockInstanceId ?? null;
          if (item.terminal === true) {
            // Default: retain the final checkpoint after terminal completion.
            // Operators that want eager GC opt in via
            // `flow.request.cleanupCheckpointsOnTerminal: true`.
            if (cleanupCheckpointsOnTerminal) {
              chainCheckpoint(blockInstanceId, () =>
                options.stores.checkpoints.delete(requestIdForCheckpoint, blockInstanceId).catch((err) => {
                  logRuntimeEvent(logger, "error", "[flow-state] checkpoint delete failed", {
                    requestId: requestIdForCheckpoint,
                    blockInstanceId,
                    error: String(err)
                  });
                })
              );
            }
          } else {
            const save = () => chainCheckpoint(blockInstanceId, () =>
              options.stores.checkpoints.write({
                requestId: requestIdForCheckpoint,
                blockInstanceId,
                parentBlockInstanceId,
                stepIndex: item.stepIndex,
                state: item.state,
                ...(item.suspensionId !== undefined ? { suspensionId: item.suspensionId } : {}),
                version: item.version,
                createdAt: item.ts
              }).catch((err) => {
                logRuntimeEvent(logger, "error", "[flow-state] checkpoint write failed", {
                  requestId: requestIdForCheckpoint,
                  blockInstanceId,
                  error: String(err)
                });
              })
            );
            if (item.suspensionId !== undefined) heldSuspensionCheckpoints.push(save);
            else save();
          }
        }
        // state_snapshot items are transient by design — no items-log persist.
        return;
      }
      if (item.transient === true || !incarnationSettled) return;
      options.stores.request.persistItems(requestId, persistableItems());
    },
    // FIX-479: incremental items-snapshot checkpoint while streaming text.
    // content.delta events no longer enter the persisted events log; the
    // running text is captured by mutating MessageItem.content / Reasoning-
    // Item.summary in-place inside the emitter, then flushed here at the
    // store's natural cadence. persistItems is already coalesced via the
    // FilesystemRequestStore's itemWriteQueued sentinel — high-frequency
    // delta callers do not amplify disk I/O.
    onItemUpdate: (item) => {
      if (item.type === "state_snapshot") return;
      if (item.transient === true || !incarnationSettled) return;
      options.stores.request.persistItems(requestId, persistableItems());
    }
  });

  // --- Incremental event persistence ---
  // The emitter awaits flushEvents before publishing each replayable event
  // to the wire (FIX-399), closing the durability gap where a process crash
  // between wire-send and persist-completion would leave the client with a
  // sequence number the persisted log can't reproduce. onPersistError lets
  // store failures surface instead of being swallowed.
  response.setEventHooks({
    onEvent: (events) => {
      options.stores.request.persistEvents(requestId, events);
    },
    flushEvents: () => options.stores.request.flushEvents(requestId),
    onPersistError: (err) => {
      logRuntimeEvent(logger, "error", "[flow-state] event persistence failed", {
        requestId,
        error: err.message
      });
    }
  });

  // Emit initial status events early — before the potentially expensive
  // createExecutionContext call. This ensures the SSE stream starts delivering
  // events as fast as possible.
  try {
    await response.emitRequestCreated();
    await response.emitRequestStatus("in_progress");
  } catch (setupError) {
    // Pre-controller window — see `stopHeartbeatTimer`.
    stopHeartbeatTimer();
    throw setupError;
  }

  // Same-request continuation detection (FIX-811), computed BEFORE the
  // request-start emits below so a continuation does not re-echo the initial
  // user message. `resumeContextRaw` / `priorRecord` are also consumed later by
  // the ReplayLog build and checkpoint restore. Replay covers suspension resume
  // (a `resumeContext` re-enters a `suspended` record) and crash recovery
  // (`continueRequest` re-enters an `interrupted` record with no resumeContext).
  // Only the typed option is read — never metadata, which callers control.
  const resumeContextRaw = options.resumeContext;
  let priorRecord: RequestRecord | undefined;
  if (resumeContextRaw !== undefined || options.replayMode === true) {
    priorRecord = await options.stores.request.get(requestId).catch(() => undefined);
  }
  isReplayMode =
    options.replayMode === true ||
    (resumeContextRaw !== undefined && priorRecord?.status === "suspended");

  // Parse input and emit user message early too. If parsing fails, we still
  // need the execution context for proper error handling, so we defer the
  // throw until after context creation.
  let parsedInput: unknown;
  let parseError: unknown;
  // The task this request is for, named by the action's `taskOf`. Stamped on
  // the echo below and handed to the context as the default task of every
  // scope, so a replayed request still stamps what it emits.
  let requestTaskId: string | undefined;
  try {
    parsedInput = await parseActionInput(action, options.input);
    const namedTask = action.taskOf?.(parsedInput);
    requestTaskId = typeof namedTask === "string" && namedTask.length > 0 ? namedTask : undefined;

    // Skip the user-message echo on a continuation (FIX-811): it represents the
    // INITIAL caller input and is already in the merged prior log, so emitting
    // it again on resume / crash recovery would double it. It carries runtime
    // provenance (no logical block owner), so the canonical-log collapse — which
    // dedups by block ownership — cannot remove the duplicate; the only correct
    // place to prevent it is here, at the source.
    if (action.userMessage !== undefined && !isReplayMode) {
      const echo = action.userMessage(parsedInput);
      const text = typeof echo === "string" ? echo : echo.text;
      const metadata = typeof echo === "string" ? undefined : echo.metadata;
      // Files the flow kept itself (a task's brief files, FIX-2522), after the person's own.
      const kept = typeof echo === "string" ? [] : (echo.attachments ?? []);
      const userItem: MessageItem = {
        id: `item_msg_${Date.now()}_${Math.random().toString(16).slice(2)}`,
        type: "message",
        role: "user",
        status: "completed",
        transient: false,
        requestId,
        itemIndex: getResponseItemCount(response),
        provenance: RUNTIME_PROVENANCE,
        ts: Date.now(),
        ...requestTaskStamp(requestTaskId),
        // The person's files after the text, in the order attached, as references.
        content: [{ type: "output_text", text }, ...(options.attachments ?? []), ...kept],
        ...(metadata !== undefined ? { metadata } : {})
      };
      await response.emitItemAdded(userItem);
      await response.emitItemDone(userItem);
    }
  } catch (error) {
    parseError = error;
  }

  // Register the abort controller just before we consume its signal.
  // If anything above threw, the controller would never be registered.
  // If anything between here and the main try block throws, the outer
  // try/catch below cleans it up.
  //
  // Two controllers. `registered` is the one in the registry, which the abort
  // endpoint and the poll fire. `abortController` is this run's own signal.
  // A fire reaches the run only once the context has settled which request the
  // run executes as: one that landed earlier, for a request that then lost the
  // id to the one the context adopted, belongs to that other request and is
  // dropped with its controller (see the settle step below).
  //
  // A controller handed over by the caller is kept, fires and all, unless its
  // only fires were fenced on another request than the one admission read:
  // those are not this run's, so it starts on a fresh one.
  const handoff = options.abortHandoff;
  const keepHandoff =
    handoff !== undefined &&
    !(handoff.incarnation !== runIncarnation && wasFiredOnlyFenced(handoff.controller));
  // A handed-over controller this run does not keep leaves the registry, so it
  // is not left beside the run's own as a second attempt's.
  if (handoff !== undefined && !keepHandoff) {
    deregisterAbortController(requestId, handoff.controller);
  }
  let registered = registerAbortController(
    requestId,
    runIncarnation,
    keepHandoff ? handoff.controller : undefined
  );
  const abortController = new AbortController();
  const forwardRegisteredAbort = (): void => {
    if (incarnationSettled) abortController.abort(registered.signal.reason);
  };
  registered.signal.addEventListener("abort", forwardRegisteredAbort, { once: true });
  const composedSignal = options.signal
    ? AbortSignal.any([options.signal, abortController.signal])
    : abortController.signal;

  // Construct the TTS pipeline now that the request-level signal exists.
  // Gated on a provider that actually advertises `speak`; if the flow asks
  // for TTS but the provider can't synthesize, log a warning and continue
  // text-only rather than constructing a pipeline that would always fail.
  if (voiceConfig?.tts !== undefined && ttsEnabled) {
    const provider = options.runtimeConfig.voiceProvider;
    if (provider !== undefined && (canSpeak(provider) || canSpeakStream(provider))) {
      // Either batch (`speak`) or streaming (`speakStream`) is enough — the
      // pipeline branches on `canSpeakStream` per sentence.
      ttsHook = createTTSEmitterHook({
        config: voiceConfig.tts,
        provider,
        emitter: response,
        signal: composedSignal
      });
      response.addEventObserver((event) => ttsHook!.onEvent(event));
    } else if (provider !== undefined) {
      logRuntimeEvent(
        logger,
        "warn",
        "[flow-state] flow requested TTS but the voice provider supports neither speak nor speakStream; continuing text-only",
        { requestId, provider: provider.providerName }
      );
    }
  }

  // FIX-663: a separate controller for fire-and-forget `.sideChain()` tasks. It
  // fires ONLY when the abort-registry controller fires (the explicit
  // `/abort` endpoint / `session.abortRequest()`). Transport-level signals
  // composed into `composedSignal` via `AbortSignal.any` do NOT propagate
  // here because we listen on `abortController.signal` directly — so a client
  // disconnect or SSE close leaves side-chain work to settle.
  const sideChainController = new AbortController();
  const fireSideChain = (): void => {
    // Guard against the TOCTOU window where both the abort listener and the
    // defensive already-aborted branch below call this: the abort is
    // idempotent, but skipping here avoids a duplicate diagnostic log.
    if (sideChainController.signal.aborted) return;
    sideChainController.abort(abortController.signal.reason);
    logRuntimeEvent(logger, "warn", "[flow-state] [abort] background signal fired", {
      requestId,
      reason: serializeAbortReason(abortController.signal.reason)
    });
  };
  // `{ once: true }` so the listener auto-removes after firing, avoiding
  // listener accumulation per nodejs/node#46525.
  abortController.signal.addEventListener("abort", () => {
    // Diagnostic: log every request-signal fire with a stack trace so the
    // next regression of this shape is debuggable from server logs alone.
    logRuntimeEvent(logger, "warn", "[flow-state] [abort] request signal fired", {
      requestId,
      reason: serializeAbortReason(abortController.signal.reason),
      stack: new Error("abort fire site").stack
    });
    fireSideChain();
  }, { once: true });
  // Defensive: addEventListener does NOT fire for an already-aborted signal.
  // Covers the (microsecond) TOCTOU window between registerAbortController
  // and this listener install. In practice abortController only fires from
  // the /abort endpoint (a network round-trip), so this branch is exercised
  // only if registration races abort — but the guard is free.
  if (abortController.signal.aborted) {
    fireSideChain();
  }

  // Same-request continuation (FIX-811): `isReplayMode` / `resumeContextRaw` /
  // `priorRecord` were determined above (before the request-start emits, so the
  // user-message echo can be skipped on a continuation). The ReplayLog build and
  // checkpoint restore below consume them; building the augmented `resumeContext`
  // BEFORE createExecutionContext is what lets the execution context's
  // `ctx.suspend()` close over `pendingBlockLogicalId`. A flow-resolve /
  // ReplayLog-build failure here is BEFORE the point-of-no-return: the record
  // stays `suspended` and the run never transitions it.

  // PRE-transition failure recovery (FIX-811). A same-request continuation
  // (resume OR crash-recovery `continue`) acquires a lease and returns 202/SSE
  // BEFORE this detached run reaches its point of no return
  // (`suspended/interrupted → in_progress`). If a pre-transition step here throws
  // (buildReplayLog, createExecutionContext, or the checkpoint restore), the
  // route's catch never runs — it already returned — so the lease and (for the
  // resume path) the resolved suspension would both linger. Two best-effort,
  // idempotent recoveries, leaving the record where it was (`suspended` /
  // `interrupted`, never `failed`, since we never crossed the point of no return):
  //
  //   1. Resume only: revert the suspension `approved`/`rejected` → `pending` so
  //      the resume stays re-attemptable (its guard requires `pending`). A
  //      `stopped` gate, or an answered (`submitted`) wait, is never reverted:
  //      the sweep's re-drive finishes it from the recorded resolution.
  //   2. Both paths: release the continuation lease keyed on this request id —
  //      otherwise it lingers until its 60s TTL and the next resume/continue
  //      attempt 409s even though the request is back to a retryable state.
  //
  // Crash recovery has no `resumeContext` / no suspension to revert, but it DOES
  // hold a lease (recovery-routes.ts `handleContinueRequest`), so the release
  // must run for it too — that gap is what this guards. Only call for
  // pre-transition failures.
  async function recoverFromPreTransitionFailure(): Promise<void> {
    if (!isReplayMode) return;
    const provider = options.runtimeConfig.durabilityProvider;

    // (1) Resume path: revert the resolved suspension back to pending.
    if (provider !== undefined && resumeContextRaw !== undefined) {
      try {
        const suspension = await provider.loadSuspension(
          requestId,
          resumeContextRaw.suspensionId
        );
        // Two resolutions stay resolved, and the sweep's re-drive finishes
        // them (FIX-1816, BR-11a). A stop is terminal (BR-16): whoever stopped
        // the turn was told it stopped, and reopening it would let a later
        // answer resume it. A wait's answer comes from its task settling, and
        // nobody sends it again: reopened, it would be lost and the wait would
        // time out. A person's approval is reopened, since they resubmit it.
        // An approval that expired stays expired too (FIX-1846): nobody
        // resubmits an expiry, and the sweep re-drives it. Only when this run
        // owns the expiry, though: an `expired` read back under an accepted
        // approve is a raced write, and keeping it would have the sweep
        // re-drive the person's approval as a rejection.
        const keepsResolution =
          suspension !== null &&
          (suspension.status === "stopped" ||
            // A cancel is terminal too (FIX-2129): nobody resends it, and the
            // sweep's re-drive finishes it.
            suspension.status === "cancelled" ||
            (continuesAtExpiry(suspension) && resumeContextRaw.resolution === "expired") ||
            (suspension.status === "submitted" && isWaitGate(suspension)));
        if (suspension !== null && !keepsResolution) {
          await provider.suspend({
            ...suspension,
            status: "pending",
            resolvedAt: undefined,
            resolvedBy: undefined,
            resumeData: undefined
          });
        }
      } catch {
        // Best-effort: a revert failure must not mask the original error.
      }
    }

    // (2) Both paths: release the continuation lease.
    try {
      const lease = await options.stores.leases.get(requestId);
      if (lease !== null) {
        await options.stores.leases.release(requestId, lease.leaseId);
      }
    } catch {
      // Best-effort: a release failure must not mask the original error.
    }
  }

  // Resume mode bookkeeping is declared before the pre-transition try so the
  // values survive into the post-transition body. `resumeContext` is set only
  // on a suspension resume in replay mode, with `pendingBlockLogicalId` taken
  // from the replay log — so it can only ever resolve the gate this request
  // actually suspended at.
  let resumeContext: ResumeContext | undefined;
  let replayLog: ReplayLog | undefined;
  let ctx: ExecutionContext;
  // FIX-1983; FIX-2849.
  /**
   * Settle this request `failed` for an error that ended it before its action
   * ran, and send its one final-failure event once that write lands. The
   * failed record is this run's terminal write; the run's exit stamps it (see
   * `runActionInternal`).
   */
  const settleFailedBeforeRun = async (error: unknown): Promise<void> => {
    terminalRecordIncarnation = await settleFreshRequestSetupFailure({
      stores: options.stores,
      requestId,
      flow: options.flow,
      actionName: options.actionName as string,
      userId: options.userId,
      sessionId: options.sessionId,
      orgId: options.orgId,
      tenantId: options.tenantId,
      source,
      metadata: options.metadata,
      input: options.input,
      emittedItems: itemsToPersist(),
      response,
      error,
      logger
    });
    const errorCapture = options.runtimeConfig.errorCapture;
    if (terminalRecordIncarnation !== undefined && errorCapture !== undefined) {
      void safeCaptureError(
        errorCapture,
        toFinalErrorCaptureEvent(normalizeError(error, { scope: "request" }), {
          requestId,
          flowKind: options.flow.kind,
          actionName: options.actionName as string,
          userId: options.userId,
          sessionId: options.sessionId,
          orgId: options.orgId
        }),
        logger
      );
    }
  };
  try {
    if (isReplayMode && priorRecord !== undefined) {
      const priorItems = priorRecord.items ?? [];
      // The full prior log (pre-suspension items + the `suspension` item) that
      // every persist must preserve under the merge — assigned before any item
      // is emitted so incremental persists never truncate it.
      priorItemsForMerge = priorItems;
      // Crash recovery with no durability provider restores no sequencer
      // checkpoint, so it keeps its behaviour from before lean records: it
      // skips a completed block only from a full trace, whatever the trace
      // setting is now.
      replayLog = buildReplayLog(priorItems, {
        skipLeanTraces:
          resumeContextRaw === undefined && options.runtimeConfig.durabilityProvider === undefined,
      });
      // Crash-recovery continuation (FIX-811) replays with NO resumeContext: it
      // re-enters an `interrupted` request, injects its completed blocks from
      // the log, and re-runs the in-flight one — there is no gate to resolve, so
      // leave `resumeContext` absent. Only a suspension resume threads the
      // resolving gate's logical id so `ctx.suspend()` returns the payload at
      // exactly that gate and re-suspends at any other.
      if (resumeContextRaw !== undefined) {
        const pendingBlockLogicalId = replayLog.pendingSuspension()?.blockLogicalId;
        // How this resume resolves the gate, the one source the audit item and
        // `ctx.suspend()` both read. An expiry is named only by the
        // continuation that owns it (the sweep's re-drive, or a stop of a turn
        // behind an expired approval), never read back from the gate, since an
        // expiry write that raced a person's approve can leave `expired` on an
        // approved gate (FIX-1846). Any other caller-supplied value is dropped;
        // the gate's recorded status fills it in at the checkpoint read below.
        const expiryOwned = resumeContextRaw.action === "reject" && resumeContextRaw.resolution === "expired";
        resumeContext = {
          ...resumeContextRaw,
          pendingBlockLogicalId,
          resolution: expiryOwned ? "expired" : undefined
        };
      }
    }

    ctx = await createExecutionContext({
      flow: options.flow,
      actionName: options.actionName,
      requestId,
      userId: options.userId,
      sessionId: options.sessionId,
      orgId: options.orgId,
      tenantId: options.tenantId,
      source,
      ...(options.resolvedBy !== undefined ? { resolvedBy: options.resolvedBy } : {}),
      metadata: options.metadata,
      resumeContext,
      input: options.input,
      requestTaskId,
      signal: composedSignal,
      sideChainSignal: sideChainController.signal,
      modelResolver: options.runtimeConfig.modelResolver,
      settings: options.runtimeConfig.settings,
      response,
      stores: options.stores,
      logger,
      tracingLevel: options.runtimeConfig.tracingLevel,
      durabilityEnabled: options.runtimeConfig.durabilityProvider !== undefined,
      runsCarriedCore: options.resolvedActionCore !== undefined,
      errorCapture: options.runtimeConfig.errorCapture,
      requestHost: options.runtimeConfig.requestHost,
      // What THIS request is running under, which is not always what the host
      // was built with — a caller may derive a config (`fsdev run` does, for
      // `--model`). A detached child inherits it. See `effectiveRuntimeConfig`.
      effectiveRuntimeConfig: options.runtimeConfig
    });

    // The controller was tagged from admission's read, but the context reads
    // the record again and runs as whatever request holds the id now. If
    // another request took the id in between, the registered controller must
    // answer to the one this run executes as. Re-tag it, or, if only fires
    // fenced on the earlier request landed on it, replace it: those were not
    // for this request. Any unfenced fire (shutdown, a CLI stopping its own
    // turn) was for whatever runs under the id, so it stays. From here on,
    // which request this run is is settled, and a fire that stays reaches the
    // run.
    if (ctx.request.incarnation !== currentIncarnation) {
      currentIncarnation = ctx.request.incarnation;
      if (wasFiredOnlyFenced(registered)) {
        registered = replaceAbortController(requestId, registered, currentIncarnation);
        registered.signal.addEventListener("abort", forwardRegisteredAbort, { once: true });
      } else {
        tagAbortController(requestId, registered, currentIncarnation);
      }
    }
    incarnationSettled = true;
    if (registered.signal.aborted) forwardRegisteredAbort();
    // Items persist only into the record this run now holds: one emitted
    // before (the caller's own line) could otherwise land in a record another
    // principal took the id with. Whatever was held back goes now.
    options.stores.request.persistItems(requestId, persistableItems());

    // First poll (FIX-1026), against the request this run executes as. It
    // closes the window where the cancel was recorded between admission and
    // the run starting, without waiting a full interval: nothing has executed
    // yet. Earlier than here, a cancel it read could belong to a request that
    // no longer holds the id.
    //
    // AWAITED, not fired and forgotten. Awaiting is what makes "a cancel
    // recorded before the run started stops the run" a guarantee instead of a
    // race the store's latency decides. Left unawaited, an action shorter than
    // one `isAbortRequested` round trip runs to completion — model calls
    // included — clears the post-drain abort check, and persists `completed`
    // before the read that would have stopped it returns. The cost is one
    // narrow read on the start path, and `pollAbortIntent` swallows its own
    // failures, so this can delay a request start but can never fail one.
    //
    // Every run makes it, heartbeats on or off: a cancel can be recorded on
    // this request before its controller carried the incarnation (a queued
    // stub, a record a replacement left, a record a claim took over), and with
    // heartbeats off this read is the only delivery there is. It is one O(1)
    // `isAbortRequested` read per run.
    await pollAbortIntent();

    // Resume mode: the suspension record + checkpoint restore the durable
    // sequencer's accumulator state. Same-request replay (FIX-811) reads from
    // this request's own id. Step skipping is no longer positional — completed
    // blocks are injected per-logical-path via `ctx._replayLog` (set below in
    // replay mode); this only restores sequencer state. `resumeContext` is only
    // ever set in replay mode (above).
    if (resumeContext !== undefined) {
      const provider = options.runtimeConfig.durabilityProvider;
      if (provider !== undefined) {
        const suspension = await provider.loadSuspension(requestId, resumeContext.suspensionId);
        // The gate's recorded status names the resolution when the action
        // can't (a stopped wait continues with a `submit`, FIX-1816). Never a
        // raced `expired`: an approve stays recorded `approved`.
        if (
          resumeContext.resolution === undefined &&
          suspension !== null &&
          suspension.status !== "pending" &&
          suspension.status !== "expired"
        ) {
          resumeContext.resolution = suspension.status;
        }
        // Whether the gate waits for a user (FIX-2129): a framework package
        // reads it, with the resolution, where it admits the resumed request.
        resumeContext.userSuspension = suspension !== null && isUserSuspension(suspension);
        if (suspension !== null && suspension.stepIndex >= 0) {
          // The suspension's `blockInstanceId` is the durable sequencer's
          // checkpoint key. In replay mode the request id is unchanged, so the
          // checkpoint lives under this same id.
          const checkpoint = await options.stores.checkpoints.latest(
            requestId,
            suspension.blockInstanceId
          );
          (ctx as any)._resumeState = {
            state: checkpoint?.state as Record<string, unknown> | undefined,
            suspensionId: checkpoint?.suspensionId,
            blockInstanceId: suspension.blockInstanceId
          };
        }
      }
    } else if (isReplayMode && resumeContext === undefined) {
      // Crash-recovery continuation (FIX-811): there is no suspension record to
      // name the durable sequencer's checkpoint key, so restore the ROOT
      // sequencer's accumulator state from its deterministic instance id
      // (`${requestId}:root:0`). The action block itself is the durable
      // sequencer in the common case, so this recovers its `stateSchema`
      // accumulator rather than restarting it empty while block outputs replay
      // from the log. A durable sequencer NESTED inside another is the
      // documented limitation (its non-root checkpoint is not restored here).
      const provider = options.runtimeConfig.durabilityProvider;
      if (provider !== undefined) {
        const rootInstanceId = buildBlockInstanceId(requestId, ROOT_BLOCK_PATH, 0);
        const checkpoint = await options.stores.checkpoints.latest(
          requestId,
          rootInstanceId
        );
        if (checkpoint !== null) {
          (ctx as any)._resumeState = {
            state: checkpoint.state as Record<string, unknown> | undefined,
            suspensionId: checkpoint.suspensionId
          };
        }
      }
    }
  } catch (setupError) {
    // This catch covers every PRE-transition step (buildReplayLog,
    // createExecutionContext, checkpoint restore). A replay continuation has
    // NOT crossed the point of no return, so leave it `suspended` /
    // `interrupted` (never `failed`) and revert the resolved suspension so
    // the resume stays re-attemptable (FIX-811). A FRESH request has already
    // been accepted (`onRegistered`) and often already has an `in_progress`
    // row — the HTTP 202 path will not see this throw — so settle it failed
    // rather than leave a client polling forever (FIX-1511). Then clean up
    // the abort controller / heartbeat and rethrow so `finished` rejects.
    await recoverFromPreTransitionFailure();
    deregisterAbortController(requestId, registered);
    if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
    if (!isReplayMode) await settleFailedBeforeRun(setupError);
    throw setupError;
  }

  // Replay mode: assign the ReplayLog so the core executor injects completed
  // blocks, and transition the record across the point-of-no-return. Everything
  // above this point (flow resolve, ReplayLog build, heartbeat re-register,
  // checkpoint restore) can fail while leaving the record `suspended` /
  // `interrupted`; once we emit `in_progress` below, any later failure is a
  // durable terminal `failed`. A suspension resume additionally emits the
  // `suspension_resume` audit item; crash recovery (no `resumeContext`) does
  // not — it just continues the interrupted run.
  // Set when a stop ended the request between admission and the point of no
  // return below: the run stops before its action block executes.
  let endedBeforeRun = false;
  if (isReplayMode && replayLog !== undefined) {
    (ctx as any)._replayLog = replayLog;

    // Point of no return: suspended / interrupted → in_progress.
    // A run is writing under this id again, so an earlier run's finalization
    // no longer holds. Fenced on the status and this run's incarnation: a stop
    // that ended the request after admission (an interrupted request no gate
    // holds is ended `aborted`, FIX-2377) leaves it ended, and this run is
    // stopped before any block executes instead of running the discarded turn.
    const took = await options.stores.request.setFieldsIfStatus(
      requestId,
      { status: "in_progress", result: undefined, finalizedAtMs: null, heartbeatsUntilFinalized: false },
      ["suspended", "interrupted"],
      Date.now(),
      currentIncarnation
    );
    if (took.applied) {
      ctx.requestRuntime.status = "in_progress";
      await response.emitRequestStatus("in_progress");
    } else {
      endedBeforeRun = true;
      if (abortRequest(requestId, currentIncarnation)) deliveredAbort = true;
    }
  }

  if (isReplayMode && replayLog !== undefined && resumeContext !== undefined && !endedBeforeRun) {
    // Audit item, positioned immediately after the `suspension` it resolves
    // (it is the first item appended to the re-entry emitter).
    const resumeItem: SuspensionResumeItem = {
      id: `item_suspension_resume_${Date.now()}_${Math.random().toString(16).slice(2)}`,
      type: "suspension_resume",
      status: "completed",
      suspensionId: resumeContext.suspensionId,
      resolution: resumeContext.resolution ?? RESUME_ACTION_STATUS[resumeContext.action],
      resolvedBy: resumeContext.resumedBy,
      resumeData: resumeContext.data,
      resolvedAt: Date.now(),
      requestId,
      // Reserve from the per-run synchronous counter (FIX-811) so this leading
      // runtime item and the block items that follow share one monotonic
      // sequence that continues the prior log — `getResponseItemCount` (emitter
      // size) would restart the runtime counter independently of the block
      // counter and collide with the first replayed block's index.
      itemIndex: ctx._reserveItemIndex?.() ?? getResponseItemCount(response),
      provenance: RUNTIME_PROVENANCE,
      ts: Date.now(),
      ...requestTaskStamp(requestTaskId)
    };
    await response.emitItemAdded(resumeItem);
    await response.emitItemDone(resumeItem);
  } else if (isReplayMode && replayLog !== undefined && resumeContext === undefined && !endedBeforeRun) {
    // Crash-recovery continuation (FIX-865): audit item marking a `/continue`
    // re-entry. Mirrors the `suspension_resume` boundary item's shape and
    // placement (immediately after the point-of-no-return transition, before
    // any block executes), but for the no-gate-to-resolve recovery path.
    const resumedAtPath = findResumedAtPath(priorItemsForMerge as unknown as RuntimeItem[]);
    const continuationItem: ContinuationItem = {
      id: `item_continuation_${Date.now()}_${Math.random().toString(16).slice(2)}`,
      type: "continuation",
      status: "completed",
      trigger: "recovery",
      priorItemCount: priorItemsForMerge.length,
      ...(resumedAtPath !== undefined ? { resumedAtPath } : {}),
      continuedAt: Date.now(),
      requestId,
      itemIndex: ctx._reserveItemIndex?.() ?? getResponseItemCount(response),
      provenance: RUNTIME_PROVENANCE,
      ts: Date.now(),
      ...requestTaskStamp(requestTaskId)
    };
    await response.emitItemAdded(continuationItem);
    await response.emitItemDone(continuationItem);
  }

  const metadata = createExecutionMetadata(ctx, {
    scope: "request"
  });

  logRuntimeEvent(logger, "info", "[flow-state] action execution started", {
    ...createExecutionLogContext(metadata),
    input: summarizeForLog(options.input)
  });

  // FIX-2849: the startup observers run inside the main try, so a failure
  // there ends through the one failure path every other ending takes: the
  // heartbeat through the drain, the abort classification and its re-read,
  // the end hooks after the final drain, `onErrored`, `onFinished`, the
  // flushes and the terminal record. `failedAtStart` tells that path the
  // action never ran (see its replay branch and its rethrow).
  let failedAtStart = false;

  // What the action block returned, once it has. Set before the completion
  // hooks run, so a hook that fails the request leaves it on the record.
  // `recorded` is the record's snapshot, taken then too, so a hook that
  // mutates the returned object cannot change the recorded answer.
  let actionAnswer: { output: unknown; recorded: RecordedOutput } | undefined;
  // A failure a request-end hook handed back, once the record was patched to it (FIX-2077).
  let endError: ReturnType<typeof applyNormalizedErrorSeam> | undefined;

  try {
    failedAtStart = true;
    // The session config's request-end hook (FIX-2145), added to this
    // request's registry as a block's `onRequestEnded` would add it. Before
    // the startup observers, so what they spend is handed on too, and a
    // failed startup ends through it below. Its writes record what the
    // request spent, so an explicit abort doesn't stop them
    // (`writesOutliveAbort`); a hook added without it still stops on one.
    const sessionEndHook = options.flow.session?.[SESSION_REQUEST_END_HOOK]?.(ctx);
    if (sessionEndHook !== undefined) onRequestEnded(ctx, sessionEndHook, { writesOutliveAbort: true });

    await emitActionLifecycleSeam(internalSeams, "started", metadata);

    await runObserver(options.flow.request?.onStarted, {
      requestId,
      actionName: options.actionName
    }, ctx, { hook: "request.onStarted", internalSeams, logger });
    failedAtStart = false;

    // Re-throw deferred parse error now that we have ctx for error handling.
    if (parseError !== undefined) {
      throw parseError;
    }
    // Ended by a stop before the point of no return: the abort path settles it.
    if (endedBeforeRun) {
      throw abortController.signal.reason ?? new DOMException("Request stopped", "AbortError");
    }

    let result;
    try {
      result = await executeBlock({
        block: action.block,
        input: parsedInput,
        ctx,
        retry: options.retry,
        internalSeams,
        metadata: {
          scope: "request"
        },
        logger
      });
    } catch (suspendError) {
      if (suspendError instanceof SuspensionError) {
        const provider = options.runtimeConfig.durabilityProvider;
        // The suspending block's identity is stamped on the error at the
        // innermost scope (FIX-811); the outer ctx usually has no
        // `_blockIdentity` for a nested suspension. Used for the resume audit
        // item only — NOT for the SuspensionRecord, whose `blockInstanceId` is
        // the durable sequencer's checkpoint key consumed by the positional
        // resume path below (`stores.checkpoints.latest`). Overloading that
        // field with the leaf id would break checkpoint restore.
        const suspendingBlockInstanceId =
          suspendError._blockInstanceId ?? ctx._blockIdentity?.blockInstanceId ?? "unknown";
        // The deadline of the wait this request parks on, if it parks on one.
        let parkedWaitDeadline: number | undefined;
        // The park a wait owed before it started its work (FIX-2269), paid once its gate is logged.
        let paidPark: WakeKey | undefined;
        // When the suspension stops waiting, if it has a deadline: written to
        // its record and its item alike, so a reader sees one clock.
        const expiresAt = suspendError.timeoutMs ? Date.now() + suspendError.timeoutMs : undefined;
        if (provider !== undefined) {
          const stepIndex = suspendError._stepIndex ?? -1;
          const record: SuspensionRecord = {
            suspensionId: suspendError.suspensionId,
            requestId,
            flowKind: options.flow.kind,
            // The exact copy that suspended. An operator resolving this from
            // outside the run has only the record to go on, and a kind names a
            // family — resuming through it would re-enter whichever instance the
            // registry holds under that name.
            flowId: options.flow.id,
            actionName: options.actionName,
            sessionId: options.sessionId,
            userId: options.userId,
            reason: suspendError.reason,
            ...(suspendError.kind === undefined ? {} : { kind: suspendError.kind }),
            ...(suspendError.title === undefined ? {} : { title: suspendError.title }),
            message: suspendError.message,
            data: suspendError.data,
            resumeSchema: suspendError.resumeSchema,
            render: suspendError.render,
            allow: suspendError.allow,
            status: "pending",
            // The durable sequencer's checkpoint key (FIX-811). Stamped on the
            // error by the suspending sequencer's catch, where its identity is
            // known — the outer ctx has no `_blockIdentity` for a nested
            // suspension, which is why the prior `"unknown"` fallback silently
            // broke checkpoint restore. Resume loads `checkpoints.latest(id,
            // this)`.
            blockInstanceId:
              suspendError._sequencerInstanceId ?? ctx._blockIdentity?.blockInstanceId ?? "unknown",
            stepIndex,
            stepInput: suspendError._currentValue,
            createdAt: Date.now(),
            expiresAt
          };
          // A wait's deadline is a wake on this session (FIX-2082 D1), owed
          // before the gate is written: a crash between the two leaves a wake
          // that resumes nothing, never a gate with no deadline.
          // A wait gate names the row its request works, so the depth count
          // finds what waits above it: a caller that can't name it (a
          // dispatcher's wait) gets the row the engine reads off this
          // request's own task dispatch (FIX-2082).
          if (isWaitGate(record) && record.data != null && record.data.own === undefined) {
            const own = ownTaskOf(options.source, options.metadata, options.input);
            if (own !== undefined) record.data = { ...record.data, own };
          }
          const waitDeadline = isWaitGate(record) ? waitGateDataOf(record)?.deadline : undefined;
          parkedWaitDeadline = waitDeadline;
          if (waitDeadline !== undefined) {
            const wakes = ctx.requestHost?.wakes;
            if (wakes === undefined) {
              logRuntimeEvent(logger, "warn", "[flow-state] a wait parked on a host that keeps no wakes: nothing resumes it at its deadline", {
                requestId,
                suspensionId: record.suspensionId
              });
            } else {
              await wakes.owe({ entry: WAIT_DEADLINE_ENTRY, dueAt: waitDeadline });
            }
          }
          await provider.suspend(record);
          if (isWaitGate(record)) paidPark = parkOwedKey({ id: requestId, sessionId: options.sessionId, tenantId: options.tenantId });
          // A sweeper on this provider brings its tick forward to the deadline.
          if (record.expiresAt !== undefined) noteSuspensionDeadline(provider, record.expiresAt);
        }

        const suspItem: SuspensionItem = {
          id: `item_suspension_${Date.now()}_${Math.random().toString(16).slice(2)}`,
          type: "suspension",
          status: "completed",
          suspensionId: suspendError.suspensionId,
          suspensionStatus: "pending",
          reason: suspendError.reason,
          ...(suspendError.kind === undefined ? {} : { kind: suspendError.kind }),
          ...(expiresAt === undefined ? {} : { expiresAt }),
          ...(suspendError.title === undefined ? {} : { title: suspendError.title }),
          message: suspendError.message,
          data: suspendError.data,
          resumeSchema: suspendError.resumeSchema,
          render: suspendError.render,
          allow: suspendError.allow,
          // Carry the suspending (leaf) block's identity into the log so the
          // resume runtime can recover its logical path (FIX-811). This is the
          // ReplayLog's source — distinct from the SuspensionRecord's
          // checkpoint key above.
          blockInstanceId: suspendingBlockInstanceId,
          requestId,
          // Reserve from the per-run synchronous counter (FIX-811) so a
          // re-suspension's index continues the shared sequence rather than
          // reading the (async-lagging) emitter size. Identical to the emitter
          // count on a normal run, where this is the terminal item.
          itemIndex: ctx._reserveItemIndex?.() ?? getResponseItemCount(response),
          provenance: RUNTIME_PROVENANCE,
          ts: Date.now(),
          ...requestTaskStamp(requestTaskId)
        };
        await response.emitItemAdded(suspItem);
        await response.emitItemDone(suspItem);

        await options.stores.request.flushItems(requestId);
        releaseSuspensionCheckpoints();
        // The logged gate is what continues the request now: the park its wait
        // owed is paid. Not before the log: a gate the log doesn't name yet
        // can't be resumed, and the owe is what continues it then (FIX-2269).
        if (paidPark !== undefined && options.stores.wakes !== undefined) await clearParkOwed(options.stores.wakes, paidPark);
        await options.stores.request.flushEvents(requestId);
        await flushCheckpoints();
        await flushTraces();

        // A suspended request's work is over for now; the hooks registered
        // for its end are told why it stopped (FIX-2077). Before the record
        // says `suspended`: until then no resume can start, so a hook's write
        // (what the task waits on) never lands on a resume already running.
        // The heartbeat runs on until they end: the record still reads
        // `in_progress`, and a request with no heartbeat reads as a crashed run.
        const endFailure = await requestEndRegistryOf(ctx)?.run(
          {
            status: "suspended",
            suspension: {
              reason: String(suspendError.reason),
              suspensionId: suspendError.suspensionId,
              ...(suspendError.kind === undefined ? {} : { kind: suspendError.kind }),
              ...(suspendError.title === undefined ? {} : { title: suspendError.title }),
              message: suspendError.message,
              ...(expiresAt === undefined ? {} : { expiresAt }),
              ...(suspendError.closedBy === undefined ? {} : { closedBy: suspendError.closedBy })
            }
          },
          { requestId, logger }
        );
        if (heartbeatTimer !== undefined) clearInterval(heartbeatTimer);
        if (endFailure !== undefined) {
          logRuntimeEvent(logger, "warn", "[flow-state] a request-end hook failed", {
            requestId,
            status: "suspended",
            error: endFailure.message
          });
        }

        // What it spent so far goes with it, so a resume's token budget
        // counts this run too (FIX-2145).
        const suspendedItems = itemsToPersist();
        await settleRequestRecord(options.stores, requestId, { status: "suspended" }, {
          items: suspendedItems,
          spentByModel: ctx.request.tokenUsage.byModel,
          spentHarnessRuns: spentHarnessRunsOf(ctx),
          spentThroughItemIndex: lastItemIndexOf(suspendedItems)
        });
        ctx.requestRuntime.status = "suspended";
        await response.emitRequestStatus("suspended");
        await options.stores.request.flushEvents(requestId);

        logRuntimeEvent(logger, "info", "[flow-state] action execution suspended", {
          ...createExecutionLogContext(metadata),
          suspensionId: suspendError.suspensionId,
          reason: suspendError.reason,
          durationMs: Date.now() - startedAt
        });

        deregisterAbortController(requestId, registered);
        // Another run of this request still live in this process keeps the
        // shared registry entry; it deregisters when it ends.
        if (attempt.end()) await registry.deregister(requestId).catch(() => {});
        if (eventsRateInterval !== undefined) clearInterval(eventsRateInterval);

        // Release the resume lease so the request can be resumed again at the
        // NEXT gate. Same-request continuation (FIX-811) keys it on this request
        // id itself (the resume route acquires it on `requestId`). Without this,
        // a re-suspension strands the lease until its 60s TTL and the next
        // approval 409s. Awaited before `finished` resolves so the next resume
        // POST sees a released lease (the terminal path releases via
        // `durabilityProvider.cleanup`).
        const reSuspendLeaseKey = isReplayMode ? requestId : undefined;
        if (reSuspendLeaseKey !== undefined) {
          try {
            const lease = await options.stores.leases.get(reSuspendLeaseKey);
            if (lease !== null) {
              await options.stores.leases.release(reSuspendLeaseKey, lease.leaseId);
            }
          } catch (err) {
            logRuntimeEvent(logger, "warn", "[flow-state] lease release failed on re-suspend", {
              requestId, leaseKey: reSuspendLeaseKey, error: String(err)
            });
          }
        }

        // A wait's deadline that passed while the request parked found it
        // still `in_progress`, and the sweep put it off as busy for a retry
        // interval (FIX-2150). Owed again now that it is parked and its resume
        // lease is released (a re-park holds it until just above), so the
        // sweep delivers it at its next tick. A failure leaves it to that retry.
        if (parkedWaitDeadline !== undefined && parkedWaitDeadline <= Date.now()) {
          try {
            await ctx.requestHost?.wakes?.owe({ entry: WAIT_DEADLINE_ENTRY, dueAt: Date.now() });
          } catch (err) {
            logRuntimeEvent(logger, "warn", "[flow-state] a wait's deadline that passed during its park wasn't owed again: the sweep retries it later", {
              requestId,
              error: err instanceof Error ? err.message : String(err)
            });
          }
        }

        const parkedStop = options.runtimeConfig.requestHost?.parkedStop;
        // A request this turn waits on that ended while the turn was being
        // written parked found no gate to resume (FIX-2082): resume it now.
        if (parkedStop !== undefined && provider !== undefined && isWaitGate({ reason: suspendError.reason })) {
          try {
            const gate = await provider.loadSuspension(requestId, suspendError.suspensionId);
            if (gate !== null) await resumeIfChildEnded(parkedStop, gate);
          } catch (err) {
            logRuntimeEvent(logger, "warn", "[flow-state] a wait on a request that already ended was not resumed as it parked", {
              requestId, error: String(err)
            });
          }
        }

        // A stop accepted while this turn was being written parked found it
        // still running, so it only recorded its intent, and nothing runs now
        // to read it (FIX-1816). Carry it onto the gate, as a stop of a parked
        // turn does. After the lease release, which the stop takes.
        if (parkedStop !== undefined) {
          try {
            const parked = await options.stores.request.get(requestId);
            if (
              parked?.status === "suspended" &&
              parked.abortRequested === true &&
              resolveRequestIncarnation(parked) === currentIncarnation
            ) {
              await stopSuspendedRequest(parkedStop, parked);
            }
          } catch (err) {
            logRuntimeEvent(logger, "warn", "[flow-state] a stop recorded while parking was not carried onto the gate", {
              requestId, error: String(err)
            });
          }
        }

        return {
          output: undefined,
          // Return the same merged list we persist (FIX-811): in replay mode
          // `response` holds only post-resume items, so a programmatic caller
          // awaiting `finished` must see prior ∪ re-entry, not just the tail.
          items: itemsToPersist(),
          durationMs: Date.now() - startedAt,
          requestId
        };
      }
      throw suspendError;
    }

    if (result.error !== undefined) {
      throw result.error;
    }
    // The action has answered. Anything that fails the request from here on
    // (a completion hook, the token budget) keeps this answer on the failed
    // record beside its own error (FIX-1661).
    actionAnswer = { output: result.output, recorded: recordOutput(result.output) };

    const tokenBudget = getActionTokenBudget(action);
    let terminalStatus: "completed" | "incomplete" = "completed";
    if (tokenBudget !== undefined) {
      const consumed = ctx.request.tokenUsage.totalConsumed;
      const warningThreshold = tokenBudget.warnAt === undefined
        ? undefined
        : tokenBudget.maxTotalTokens * tokenBudget.warnAt;

      if (consumed > tokenBudget.maxTotalTokens) {
        if (tokenBudget.onExceeded === "error") {
          throw new ValidationError(
            `Token budget exceeded: consumed ${consumed} > ${tokenBudget.maxTotalTokens}`,
            { scope: "request" }
          );
        }

        await emitBudgetWarning(
          ctx,
          `Token budget exceeded: consumed ${consumed} of ${tokenBudget.maxTotalTokens}`,
          requestTaskId
        );

        if (tokenBudget.onExceeded === "stop") {
          terminalStatus = "incomplete";
        }
      } else if (warningThreshold !== undefined && consumed >= warningThreshold) {
        await emitBudgetWarning(
          ctx,
          `Token budget warning: consumed ${consumed} of ${tokenBudget.maxTotalTokens}`,
          requestTaskId
        );
      }
    }

    // Drain the request-scoped side-chain pool before terminal status.
    // Inner sequencers no longer auto-await their `.sideChain()` tasks (FIX-554) —
    // the pool consolidates them and we wait here. The catch paths below run
    // the same drain before their own terminal write, so a request never
    // reports itself finished while its side-chain work is still writing.
    // FIX-663: drain unconditionally on the success path. Background work is
    // decoupled from the request signal now, so the drain must not early-abort
    // on a transport-level `composedSignal` fire. If an explicit `/abort`
    // arrives mid-drain, in-flight tasks self-cancel via their own
    // `ctx.signal` (the background signal) and settle as rejections — drain
    // still resolves.
    await drainRequestSideChainPool(ctx);

    // A cancel accepted during that drain is a cancellation, not a completion.
    // The drain resolves normally on an abort BY DESIGN — in-flight `.sideChain()`
    // tasks self-cancel and `drainAll` collects their rejections into
    // `failed[]` rather than rethrowing — so nothing below would otherwise
    // learn that the wait it just finished was work being stopped. The success
    // path would then persist `completed` for a request whose `/abort` was
    // accepted and demonstrably honoured.
    //
    // Keyed on the request controller, which is exactly what fires the
    // background signal that cancelled those tasks. Both delivery paths
    // converge on it (the local endpoint and the heartbeat poll's
    // `abortRequest`), while a transport-level disconnect never reaches it —
    // FIX-663 deliberately lets side-chain work settle through one, and that
    // stays true. Throwing hands the run to the single classification in the
    // catch below, which already distinguishes abort from disconnect, rather
    // than growing a second copy of it here.
    if (abortController.signal.aborted) {
      throw abortController.signal.reason;
    }

    // Terminal success is only known here — after the drain, and after the
    // abort check above. `onCompleted` "fires only on terminal success"
    // (docs/architecture/execution-and-errors.md, "Request Lifecycle"), so it
    // cannot run any earlier: a cancel accepted during the drain ends this
    // request as `aborted`, and firing a success hook for it would commit
    // business side effects or send a success notification for a request whose
    // own `onFinished` reports `aborted`.
    //
    // The TTS finalize moves with them for the same reason. It runs the
    // pipeline to completion against the client's connection, which is
    // precisely what the abort path then undoes with `ttsHook.cancel()` — so
    // leaving it above meant an aborted request finalized AND cancelled,
    // paying for synthesis nobody would hear.
    //
    // `terminalStatus === "incomplete"` (a token budget with `onExceeded:
    // "stop"`) skips the hooks by the same rule and is covered by
    // run-action-edge.test.ts.
    if (terminalStatus === "completed") {
      await runObserver(action.onCompleted, {
        requestId,
        actionName: options.actionName,
        output: result.output
      }, ctx, { hook: "action.onCompleted", internalSeams, logger });

      await runObserver(options.flow.request?.onCompleted, {
        requestId,
        actionName: options.actionName,
        output: result.output
      }, ctx, { hook: "request.onCompleted", internalSeams, logger });

      if (ttsHook !== undefined) {
        await ttsHook.finalize();
      }
    }

    // Second barrier, for work the completion hooks themselves queued. Moving
    // the hooks below the drain above took them out from under it: an
    // `onCompleted` that is a sequencer dispatching `.sideChain()` now enqueues into
    // a pool nothing is waiting on, so the request would emit `completed` and
    // return while a notification or state write was still running — and the
    // flushes below could miss its items. Cheap when the hooks queued nothing:
    // `drainAll` is a no-op on an empty pool and the helper only emits a
    // `sideChainTasks` status when it actually drained something.
    //
    // Deliberately NOT paired with a second abort check. The first one guards a
    // wait that precedes every success hook; by here `onCompleted` has run and
    // may have committed side effects, so flipping the request to `aborted`
    // would report a cancellation for work that demonstrably succeeded. A
    // cancel arriving this late is the teardown window, which §9 covers.
    await drainRequestSideChainPool(ctx);

    // Stop polling for cancellation: the run is past the point where one could
    // take effect. The heartbeat itself keeps going until the record is
    // finalized below, so the stale-request sweep does not take a slow
    // `onFinished` for a dead run.
    abortPollClosed = true;

    // Flush pending item, event, and checkpoint writes before terminal status.
    // Checkpoints are fire-and-forget at emit time but must complete before
    // the action returns so terminal deletes win their race against any
    // straggling step writes (FIX-401).
    await options.stores.request.flushItems(requestId);
    await options.stores.request.flushEvents(requestId);
    await flushCheckpoints();
    await flushTraces();

    // The items the record settles with go in the same write as its status,
    // so no reader sees the status without them (FIX-1750).
    const completedAt = Date.now();
    const items = itemsToPersist();
    terminalRecordIncarnation = await settleRequestRecord(
      options.stores,
      requestId,
      { status: terminalStatus, recorded: actionAnswer.recorded },
      {
        completedAtMs: completedAt,
        items,
        // The timer runs on through `onFinished` until the stamp, so a stale
        // entry from here means the run died in its tail. Not with heartbeats off.
        heartbeatsUntilFinalized: heartbeatIntervalMs > 0
      }
    );

    ctx.requestRuntime.status = terminalStatus;
    ctx.requestRuntime.completedAtMs = completedAt;

    // A request that owes request-end hooks (FIX-2077: a dispatched task's
    // run) holds back its terminal status until they have run, and then emits
    // the status they leave it with: a stream ends once, matching the record.
    // Every other request emits it here, as before.
    const holdsTerminalStatus = requestEndRegistryOf(ctx)?.owes() === true;
    if (!holdsTerminalStatus) {
      await response.emitRequestStatus(terminalStatus);
      // Persist the final event list (includes terminal status event)
      await options.stores.request.flushEvents(requestId);
    }

    // Durable completion: clean up THIS request's own durability artifacts
    // (suspension records + lease) when it completes.
    //
    // "Durable" here means the request actually exercised durability:
    // `action.durable` is the documented action-level flag, a reliable signal
    // even for this in-process path (suspending and crash recovery need only
    // the host's durability provider). `sawDurableFrame` additionally covers the
    // route/streaming path where a `sequencer({ durable: true })` emits durable
    // state_snapshot frames through the checkpoint hook. Gating on real durable
    // activity avoids touching the stores for purely transient requests, where
    // `cleanup` would be a no-op anyway.
    //
    // Checkpoints are removed only when the flow opts into
    // `cleanupCheckpointsOnTerminal` (per-instance terminal deletes during the
    // run already handle the common case; this is the catch-up for any survivors).
    //
    // `isReplayMode` (FIX-811): a same-request continuation does NOT re-emit
    // durable frames (completed steps are injected from the log), so
    // `sawDurableFrame` stays false on resume. A replay is durable by
    // definition — the request was suspended — so force cleanup here to
    // release the resume lease and delete the resolved suspension records on
    // terminal completion. Without it both linger until
    // their TTL, and the resume route's lease (keyed on this request id) would
    // strand a spurious 409 against an already-completed request.
    const usedDurability = action.durable === true || sawDurableFrame || isReplayMode;
    if (
      usedDurability &&
      terminalStatus === "completed" &&
      options.runtimeConfig.durabilityProvider !== undefined
    ) {
      try {
        await options.runtimeConfig.durabilityProvider.cleanup(requestId);
        if (cleanupCheckpointsOnTerminal) {
          await options.runtimeConfig.durabilityProvider.cleanupCheckpoints(requestId);
        }
      } catch (err) {
        logRuntimeEvent(logger, "warn", "[flow-state] durability cleanup failed", {
          requestId, error: String(err)
        });
      }
    }

    if (terminalStatus === "completed") {
      await emitActionLifecycleSeam(internalSeams, "completed", metadata);

      // Retention eviction: remove old request records if session exceeds limits
      if (resolvedRetention !== undefined) {
        try {
          await applyRetentionPolicy(
            options.stores,
            options.sessionId,
            requestId,
            resolvedRetention,
            completedAt,
            options.tenantId,
            options.runtimeConfig.durabilityProvider
          );
        } catch (err) {
          logRuntimeEvent(logger, "warn", "[flow-state] retention eviction failed", {
            requestId, sessionId: options.sessionId, error: String(err)
          });
        }
      }
    }

    logRuntimeEvent(logger, "info", "[flow-state] action execution completed", {
      ...createExecutionLogContext(metadata),
      durationMs: Date.now() - startedAt,
      output: summarizeForLog(result.output)
    });

    await runObserver(options.flow.request?.onFinished, {
      requestId,
      actionName: options.actionName,
      status: terminalStatus,
      output: result.output
    }, ctx, { hook: "request.onFinished", internalSeams, logger });
    await emitActionLifecycleSeam(internalSeams, "finished", metadata);

    // `.sideChain()` work queued by `onFinished` is still this run writing
    // under the id; wait for it, as for `onCompleted`'s above, and for any
    // item or event writes it and `onFinished` left pending.
    await drainRequestSideChainPool(ctx);
    // The request's work is over: the hooks framework packages registered for
    // its end run now, before the pending writes settle, so what they write
    // is flushed with the rest (FIX-2077). A failure a hook hands back is the
    // request's own: the record already reads `completed`, so it is patched to
    // `failed` with that error, and the run returns it (FIX-963's guarantee
    // that a run whose result the board could not record never reads as
    // success).
    // Held, the request stays owed until its terminal status is flushed below:
    // a shutdown that closed the stores first would leave its log without one.
    // A cancel accepted after the abort check above changes nothing else
    // here, but it still keeps what its steps did after it from failing a task.
    const endFailure = await requestEndRegistryOf(ctx)?.run(
      {
        status: terminalStatus,
        // The error path's predicate. The abort poll is closed by now, so a
        // cancel another instance recorded since is read from the record.
        ...(await backgroundFailuresOf(
          ctx,
          async () =>
            abortController.signal.aborted || deliveredAbort || (await abortRecordedForThisRun().catch(() => false))
        ))
      },
      { requestId, logger, keepOwed: holdsTerminalStatus }
    );
    if (endFailure !== undefined) {
      const normalized = applyNormalizedErrorSeam(
        internalSeams,
        normalizeError(endFailure, { scope: "request", blockName: action.block.name }),
        metadata
      );
      terminalRecordIncarnation = await settleRequestRecord(
        options.stores,
        requestId,
        { status: "failed", error: normalized, answered: actionAnswer.recorded },
        { failedAtMs: Date.now(), items: itemsToPersist(), heartbeatsUntilFinalized: heartbeatIntervalMs > 0 }
      );
      ctx.requestRuntime.status = "failed";
      endError = normalized;
    }
    if (holdsTerminalStatus) {
      try {
        await response.emitRequestStatus(endError !== undefined ? "failed" : terminalStatus);
        await options.stores.request.flushEvents(requestId);
      } finally {
        requestEndRegistryOf(ctx)?.release();
      }
    }
    const writesSettled = await settlePendingWrites(options.stores, requestId, logger);
    await resumeWaitingParent(options, requestId, logger);

    // The run has nothing left to write under this id.
    stopHeartbeatTimer();
    // Another run of this request still live in this process (a continuation
    // overlapping a run the sweep took for dead) is still writing under the
    // id: leave the stamp and the shared registry entry to whichever ends last.
    const lastAttempt = attempt.end();
    if (!lastAttempt) attempt.leaveStamp(terminalRecordIncarnation);
    const finalized =
      lastAttempt &&
      writesSettled &&
      (await finalizeRequestRecord(options.stores, requestId, terminalRecordIncarnation, logger));

    // Deregister abort controller and active registry. An unstamped run stays
    // registered, heartbeat stopped, for the stale-request sweep to stamp.
    deregisterAbortController(requestId, registered);
    if (finalized) {
      await registry.deregister(requestId).catch((err) => {
        logRuntimeEvent(logger, "warn", "[flow-state] registry deregister failed", {
          requestId, error: String(err)
        });
      });
    }
    if (eventsRateInterval !== undefined) clearInterval(eventsRateInterval);

    return {
      output: result.output,
      // Merged prior ∪ re-entry items in replay mode (FIX-811); identical to
      // `response.getItems()` on a normal run.
      items: itemsToPersist(),
      durationMs: Date.now() - startedAt,
      requestId,
      ...(endError !== undefined ? { error: endError } : {})
    };
  } catch (error) {
    // A replay continuation whose start failed in a way that may pass is left
    // for the stale sweep to re-drive, as before: nothing is recorded. One its
    // session refuses for good, or one stopped meanwhile, ends below, as a
    // fresh request does: re-driven, a refused one would be refused forever.
    if (failedAtStart && isReplayMode && !isTerminalStartRefusal(error) && !composedSignal.aborted) {
      stopHeartbeatTimer();
      deregisterAbortController(requestId, registered);
      // Hand on what the startup observers spent, once their `.sideChain()`
      // work has settled. A hook's failure is logged, never in place of the error.
      await drainRequestSideChainPool(ctx);
      const endFailure = await requestEndRegistryOf(ctx)?.run(
        { status: "failed", error: { message: error instanceof Error ? error.message : String(error) } },
        { requestId, logger }
      );
      if (endFailure !== undefined) {
        logRuntimeEvent(logger, "warn", "[flow-state] a request-end hook failed", { requestId, status: "failed", error: endFailure.message });
      }
      throw error;
    }
    // The heartbeat is deliberately NOT cleared here. It has to outlive the
    // drain below: while the pool settles, this request is still alive, and a
    // request with no heartbeat goes stale. `detectInterruptedRequests` sweeps
    // `activeRequests.listStale()` and writes `interrupted` over any record
    // still `in_progress`, with no version guard — so clearing the heartbeat
    // first would hand a live request to another process's recovery sweep and
    // recreate the exact false terminal this path is being fixed to avoid,
    // just written by someone else. It is cleared after the drain, which is
    // where the success path already clears it.

    // The composed signal fires when the abort endpoint calls
    // abortController.abort() or when the client disconnects (browser
    // reload, network drop, tab close). Check the persistent
    // abortRequested flag to distinguish intentional abort from
    // accidental disconnect.
    const signalAborted = composedSignal.aborted;

    // `deliveredAbort` is first-hand proof: this process read the durable
    // intent and fired the controller itself (FIX-1026). Falling back to it
    // matters because the read is allowed to fail — without it, a transient
    // store error at exactly this moment would file a request we demonstrably
    // cancelled as an accidental disconnect (`interrupted`), which is a
    // resumable state.
    //
    // The read is issued unconditionally rather than short-circuited behind
    // `deliveredAbort`: it is the call that absorbs a transient store failure
    // at this moment, and skipping it merely moves that failure onto the next
    // reader — `patchRequestRecord`, which does not catch.
    const classificationRecord = signalAborted
      ? await options.stores.request.get(requestId).catch(() => undefined)
      : undefined;
    let wasIntentionalAbort =
      signalAborted &&
      (deliveredAbort ||
        (classificationRecord?.abortRequested === true &&
          resolveRequestIncarnation(classificationRecord) === currentIncarnation));

    // The failure path's normalized error is needed for the client-visible
    // error item, which is emitted before the drain so a caller hears the
    // failure immediately rather than after the side-chain work settles.
    const normalizedError = signalAborted
      ? undefined
      : applyNormalizedErrorSeam(
          internalSeams,
          normalizeError(error, {
            scope: "request",
            blockName: action.block.name
          }),
          metadata
        );

    // Everything from here to the heartbeat clear runs with the heartbeat
    // still live. The `finally` is what makes that safe: before this change
    // the timer was cleared on the first line of the catch, so a throwing
    // emit or TTS cancel could not leak it. Now that it has to outlive the
    // drain, an unguarded throw in this section would leave a timer polling
    // the request store for the life of the process.
    try {
      // --- Client-visible outcome item, before the drain ---
      // The item, not the status event: the status event ends the stream for
      // every subscriber, so it has to wait until the record is written.
      if (wasIntentionalAbort) {
        await emitAbortedMessage(ctx, requestTaskId);
      } else if (!signalAborted) {
        await emitTerminalError(ctx, normalizedError!, requestTaskId);
      }

      // Stop synthesis before the drain, not after the record write. The drain
      // is unbounded, and a failing request that keeps its TTS hook live
      // through it starts provider `speak()` calls for audio nobody will ever
      // receive. Today's catch paths abandon synthesis promptly; adding the
      // drain without this would turn that into a cost regression.
      //
      // Best-effort, and that is load-bearing rather than defensive. Moving
      // this above the drain also moved it above the terminal write, so a
      // rejection here — a custom streaming provider whose iterator `return()`
      // throws synchronously, escaping the pipeline's `.catch()` — would skip
      // the drain AND the record patch and leave the request `in_progress`
      // with its side-chain work still running: this issue's own defect,
      // re-entering through the teardown path. Tearing down synthesis nobody
      // will receive must never decide whether the request terminalizes.
      if (ttsHook !== undefined) {
        await ttsHook.cancel().catch((err: unknown) => {
          logRuntimeEvent(logger, "warn", "[flow-state] TTS cancel failed during teardown", {
            requestId,
            error: String(err)
          });
        });
      }

      // --- The fix: wait for this request's own side-chain work ---
      // Deliberately passed no signal (FIX-663). Background work is decoupled
      // from the request signal: tasks that opted into cancellation self-cancel
      // via their own `ctx.signal` and settle as rejections, and tasks that did
      // not are precisely the fire-and-forget writes this drain exists to wait
      // for. Handing `drainAll` a signal would abandon them again.
      await drainRequestSideChainPool(ctx);

      // --- An abort accepted during the drain wins over the branch already
      //     chosen. The branch was selected before a wait that can now last as
      //     long as the side-chain work does, and `/abort` keeps being accepted
      //     for the whole of it: the record is still `in_progress`, so the
      //     endpoint's status-checked write applies and the user is told 204.
      //     Reporting `failed`/`interrupted` for a stop we accepted and acted
      //     on would be the same lie this issue exists to remove.
      //
      //     Re-read, rather than trusting `signalAborted`, because the abort
      //     may have arrived on either channel: the local endpoint fires the
      //     controller, while a stop accepted on another instance only sets the
      //     durable flag and reaches us through the heartbeat's abort poll —
      //     which is running precisely because the heartbeat outlives the drain.
      //     `isAbortRequested` first, not `get()`: this asks one boolean, and
      //     the interface requires it be O(1) in item count, where `get()`
      //     materializes the whole item history to answer it on the persistent
      //     adapters. Only a set flag pays for the `get()` that checks it is
      //     this run's request. A store failure resolves to `false`, which keeps the
      //     branch already chosen — the same direction the classification read
      //     above fails in. (That read stays on `get()` deliberately: it is the
      //     call that absorbs a transient failure before `patchRequestRecord`,
      //     which does not catch.)
      if (!wasIntentionalAbort) {
        wasIntentionalAbort =
          deliveredAbort ||
          (await abortRecordedForThisRun().catch(() => false));
      }
    } finally {
      // Clear the heartbeat — the drain is done and the terminal write is
      // next. The success path stops polling for cancellation at the same
      // point but heartbeats on through `onFinished`. Here the heartbeat
      // stops now, so the terminal write records `heartbeatsUntilFinalized:
      // false` and the stale-request sweep never stamps this record: a slow
      // `onFinished` here looks stale while it is still running.
      stopHeartbeatTimer();
    }

    if (signalAborted || wasIntentionalAbort) {
      if (wasIntentionalAbort) {
        // --- Abort path: user explicitly stopped the request ---
        await options.stores.request.flushItems(requestId);
        await options.stores.request.flushEvents(requestId);
        await flushCheckpoints();
        await flushTraces();

        const abortedAt = Date.now();
        terminalRecordIncarnation = await settleRequestRecord(options.stores, requestId, { status: "aborted" }, {
          abortedAt,
          items: itemsToPersist(),
          // The heartbeat stopped before this write (see the `finally` above).
          heartbeatsUntilFinalized: false
        });

        ctx.requestRuntime.status = "aborted";

        // The record is terminal before any subscriber is told it is. A client
        // closes its stream on this event and immediately re-reads the record;
        // publishing first would let it cache `in_progress` off a stream that
        // is already gone, with nothing left to re-fetch.
        await response.emitRequestStatus("aborted");

        await runObserverSafely(options.flow.request?.onFinished, {
          requestId,
          actionName: options.actionName,
          status: "aborted"
        }, ctx, { hook: "request.onFinished", internalSeams, logger });
        await emitActionLifecycleSeam(internalSeams, "finished", metadata);

        logRuntimeEvent(logger, "info", "[flow-state] action execution aborted", {
          ...createExecutionLogContext(metadata),
          durationMs: Date.now() - startedAt
        });
      } else {
        // --- Disconnect path: client went away without explicit abort ---
        await options.stores.request.flushItems(requestId);
        await options.stores.request.flushEvents(requestId);
        await flushCheckpoints();
        await flushTraces();

        // What this run spent is recorded only once its ending has handed it
        // on, below, so a continuation after this process died recovers it
        // from the log. Until then a continuation in this process carries it
        // instead, since this run still hands it on (FIX-2145).
        releaseInterruptedEnding = holdInterruptedEnding(options.stores.request, requestId);
        try {
          terminalRecordIncarnation = await settleRequestRecord(options.stores, requestId, { status: "interrupted" }, {
            interruptedAt: Date.now(),
            items: itemsToPersist(),
            heartbeatsUntilFinalized: false
          });
        } catch (settleError) {
          releaseInterruptedEnding();
          throw settleError;
        }

        ctx.requestRuntime.status = "interrupted" as typeof ctx.requestRuntime.status;

        await response.emitRequestStatus("interrupted");

        await runObserverSafely(options.flow.request?.onFinished, {
          requestId,
          actionName: options.actionName,
          status: "interrupted"
        }, ctx, { hook: "request.onFinished", internalSeams, logger });
        await emitActionLifecycleSeam(internalSeams, "finished", metadata);

        logRuntimeEvent(logger, "info", "[flow-state] action execution interrupted (client disconnect)", {
          ...createExecutionLogContext(metadata),
          durationMs: Date.now() - startedAt
        });
      }
    } else {
      // --- Failure path: execution error ---
      // `normalizedError` was computed above so the error item could be
      // emitted before the drain; it is non-undefined on exactly this branch.
      const normalized = normalizedError!;

      await options.stores.request.flushItems(requestId);
      await options.stores.request.flushEvents(requestId);
      await flushCheckpoints();
      await flushTraces();

      const failedAt = Date.now();
      terminalRecordIncarnation = await settleRequestRecord(
        options.stores,
        requestId,
        { status: "failed", error: normalized, answered: actionAnswer?.recorded },
        { failedAtMs: failedAt, items: itemsToPersist(), heartbeatsUntilFinalized: false }
      );

      ctx.requestRuntime.status = "failed";
      ctx.requestRuntime.failedAtMs = failedAt;

      // FIX-1983: the request's one final-failure event, as soon as the failed
      // record is written, so a status event that throws can't lose it. Only a
      // request this run settled sends it.
      if (terminalRecordIncarnation !== undefined) ctx._captureFinalError?.(error);

      await response.emitRequestStatus("failed");

      await runObserverSafely(action.onErrored, {
        requestId,
        actionName: options.actionName,
        error: normalized
      }, ctx, { hook: "action.onErrored", internalSeams, logger });

      await runObserverSafely(options.flow.request?.onErrored, {
        requestId,
        actionName: options.actionName,
        error: normalized
      }, ctx, { hook: "request.onErrored", internalSeams, logger });
      await emitActionLifecycleSeam(internalSeams, "errored", metadata);

      await runObserverSafely(options.flow.request?.onFinished, {
        requestId,
        actionName: options.actionName,
        status: "failed",
        error: normalized
      }, ctx, { hook: "request.onFinished", internalSeams, logger });
      await emitActionLifecycleSeam(internalSeams, "finished", metadata);

      logRuntimeEvent(logger, "error", "[flow-state] action execution failed", {
        ...createExecutionLogContext(metadata),
        durationMs: Date.now() - startedAt,
        error: summarizeForLog(normalized)
      });
    }

    // `.sideChain()` work queued by `onErrored`/`onFinished` is still this
    // run writing under the id, as are the item and event writes they left
    // pending.
    await drainRequestSideChainPool(ctx);
    // As on the success path (FIX-2077). The request has already ended, so a
    // failure a hook hands back changes nothing; it is logged, as a hook's throw is.
    // The cancel is this flag, not the error's name. A disconnect is `interrupted` and still hands its failures on.
    const handedOn = await backgroundFailuresOf(ctx, async () => wasIntentionalAbort || abortController.signal.aborted);
    const ending: Omit<RequestEnding, "spend"> = wasIntentionalAbort
      ? { status: "aborted" }
      : signalAborted
        ? { status: "interrupted", ...handedOn }
        : { status: "failed", error: { message: normalizedError?.message ?? String(error) }, ...handedOn };
    const endFailure = await requestEndRegistryOf(ctx)?.run(ending, { requestId, logger });
    if (endFailure !== undefined) {
      logRuntimeEvent(logger, "warn", "[flow-state] a request-end hook failed", {
        requestId,
        status: ending.status,
        error: endFailure.message
      });
    }
    // The ending just handed on what the observers and side-chains after the
    // settlement spent too: record it as settled, so a continuation never
    // counts it again from the log (FIX-2145). Only while the record is still
    // this settlement's: a continuation that already took it, or settled past
    // this cursor, holds newer accounting.
    try {
      if (ending.status === "interrupted" && terminalRecordIncarnation !== undefined) {
        await recordSettledSpend(options.stores, requestId, terminalRecordIncarnation, {
          spentByModel: ctx.request.tokenUsage.byModel,
          spentHarnessRuns: spentHarnessRunsOf(ctx),
          spentThroughItemIndex: lastItemIndexOf(itemsToPersist())
        });
      }
    } finally {
      releaseInterruptedEnding?.();
    }
    const writesSettled = await settlePendingWrites(options.stores, requestId, logger);
    await resumeWaitingParent(options, requestId, logger);

    // As on the success path: only the last live attempt stamps.
    const lastAttempt = attempt.end();
    if (!lastAttempt) attempt.leaveStamp(terminalRecordIncarnation);
    const finalized =
      lastAttempt &&
      writesSettled &&
      (await finalizeRequestRecord(options.stores, requestId, terminalRecordIncarnation, logger));

    // Deregister abort controller and active registry. An unstamped run stays
    // registered, heartbeat stopped, for the stale-request sweep to stamp.
    deregisterAbortController(requestId, registered);
    if (finalized) {
      await registry.deregister(requestId).catch((err) => {
        logRuntimeEvent(logger, "warn", "[flow-state] registry deregister failed", {
          requestId, error: String(err)
        });
      });
    }
    if (eventsRateInterval !== undefined) clearInterval(eventsRateInterval);

    // A failed start rejects the run, as it always has: its callers (a wake's
    // fire among them) read the failure off the rejection.
    if (failedAtStart) throw error;

    return {
      // The action's answer when it gave one before the request failed, as the
      // record stores it (FIX-1661); none for an abort or a disconnect.
      output: signalAborted || wasIntentionalAbort ? undefined : actionAnswer?.output,
      // Merged prior ∪ re-entry items in replay mode (FIX-811); identical to
      // `response.getItems()` on a normal run.
      items: itemsToPersist(),
      durationMs: Date.now() - startedAt,
      requestId,
      // Keyed on the SAME condition as the terminal-branch dispatch above, so
      // the returned result and the durable record cannot disagree about the
      // outcome. Reading the pre-drain `signalAborted` alone would report a
      // request as failed whose record says `aborted`, because the post-drain
      // re-read can reclassify a `failed`/`interrupted` branch after that
      // snapshot was taken — and callers key straight off this field
      // (`packages/fsdev/src/commands/run.ts` prints a failure when it is set).
      //
      // The client-visible error *item* is deliberately not suppressed to
      // match: it was already delivered before the drain, the failure really
      // happened, and withdrawing information a caller has already seen is
      // worse than reporting both. What has to agree is the classification.
      error: signalAborted || wasIntentionalAbort ? undefined : applyNormalizedErrorSeam(
        internalSeams,
        normalizeError(error, {
          scope: "request",
          blockName: action.block.name
        }),
        metadata
      )
    };
  }
}
