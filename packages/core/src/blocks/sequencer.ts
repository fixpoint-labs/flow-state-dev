import { z, type ZodTypeAny } from "zod";
import type { BlockContext, BlockDefinition, BlockOutputHint, ConnectorFn, GeneratorModelResultPayload, InternalBlockContext, RescueHandlerSpec } from "../types/block";
import { asRuntime } from "../types/block";
import type { ModelIdentity } from "../types/model";
import type { BlockTraceItem, BlockValue, BlockValueInternal, OutputItem, StructureShape } from "../items/types";
import type { RuntimeItem } from "../items/internal";
import { SuspensionError } from "../errors/suspension-error";
import { RecordedValueOmittedError } from "../errors/recorded-value-omitted-error";
import type {
  BranchStepOutput,
  InlineBlockFactory,
  IterationOptions,
  ParallelStep,
  ParallelStepOutput,
  SequencerConfig,
  SequencerDefinition,
  SequencerRuntimeState,
  SideChainIterationOptions,
  SideChainResult
} from "./sequencer-methods";
import { buildBlock, mergeDeclaredResources, stampInformationalOutputSchema } from "./internal/build-block";
import { SequencerOutputSchemaError, SequencerSchemaMismatchError } from "../errors/sequencer-output-schema-error";
import { resolveCapabilities } from "./internal/resolve-capabilities";
import { absorbSequencerStateRequirement, foldSequencerStateRequirements } from "./internal/sequencer-state";
import { resolveActiveStatusMessage } from "./internal/resolve-active-status-message";
import { findBlockTraceIdByInstance } from "./internal/find-block-trace";
import { stashEvaluatorModelResult } from "./internal/evaluator-model-result";
import { cacheTokensOf } from "../helpers/cache-tokens";
import { isInlineConfig, resolveCallShape } from "./internal/arg-shapes";
import type { StepOutcome } from "./internal/arg-shapes";
import { runSideChain, runChild } from "./internal/sequencer-kernel";
import { toHookDeclaration, type HookDeclaration, type HookDeclarationOptions, type HookDefinition } from "../hooks/define-hook";
import { raiseHook } from "../hooks/raise";
import { refuseRetiredBlockFields } from "../hooks/lifecycle";
import type { DeclaredResources } from "../types/block";
import { getEmitterItemCount, isBlockDefinition, matchesRescueHandler, toError } from "./internal/utils";
import { withTimeout } from "../helpers/with-timeout";
import {
  blockPathBranch,
  blockPathIteration,
  blockPathLoop,
  blockPathRescue,
  blockPathSegment,
  buildBlockInstanceId,
  extendBlockPath,
  ROOT_BLOCK_PATH
} from "./internal/block-instance-id";
import { resolveTracingLevel } from "../helpers/tracing-level";
import { getTransientKeys, stripTransientKeys } from "../helpers/transient-slot";
import { compareZodSchemasStructurally } from "../helpers/zod-introspect";
import { mapLimit } from "@flow-state-dev/contracts/helpers/concurrency";

const DEFAULT_MAX_LOOP_GUARD = 250;

/** Output schema for `.waitForCondition` — a single boolean `timedOut` flag. */
const waitForConditionOutputSchema = z.object({ timedOut: z.boolean() });

let inlineBlockCounter = 0;
let sequencerScopeCounter = 0;

function autoInlineName(): string {
  inlineBlockCounter += 1;
  return `inline-${inlineBlockCounter}`;
}

/**
 * Builds a BlockDefinition from a factory function and inline config,
 * injecting inputSchema from the previous step's output schema.
 */
function buildInlineBlock(
  factory: InlineBlockFactory,
  inlineConfig: Record<string, unknown>,
  lastOutputSchema: ZodTypeAny | undefined
): BlockDefinition<any, any> {
  const name = (inlineConfig.name as string | undefined) ?? autoInlineName();
  return factory({
    ...inlineConfig,
    name,
    inputSchema: lastOutputSchema ?? z.any()
  });
}

type SequencerOpResult = {
  value: unknown;
  jumpTo?: string;
  exit?: boolean;
  // FIX-413.
  /**
   * BlockValue hint for the sequencer's output after this op runs.
   * - Unset: op did not change the sequencer's output kind. The running
   *   descriptor from prior ops carries over (e.g., `.tap`, `.sideChain`, no-op
   *   `.stepIf`).
   * - Set: replaces the running descriptor. `.step` produces a ref to the
   *   child item, `.map` produces inline, `.stepAll` produces structure.
   */
  descriptor?: BlockOutputHint;
};

type SequencerOperation = {
  name: string;
  /**
   * The operation's name, derived from the running sequencer's name. Set by
   * operations that carry the sequencer's own name (`/connect-input`), so a
   * `.as()` copy's step is named for the copy, not the original.
   */
  nameFor?: (sequencerName: string) => string;
  /**
   * The point a `.hook()` step declares. Carried on the operation so every
   * rebuild, which hands over the operations, keeps the declaration.
   */
  declaration?: HookDeclaration;
  run: (
    value: unknown,
    ctx: BlockContext,
    runtime: SequencerRuntimeState,
    stepIndex: number
  ) => Promise<SequencerOpResult>;
};

/**
 * Build a `ref` descriptor pointing at the child invoked at a given path. Falls
 * back to `{ kind: "inline" }` if the child did not emit a trace (e.g., when a
 * sequencer runs without a response emitter in a unit test).
 */
export function refDescriptorForPath(ctx: BlockContext, path: string): BlockOutputHint {
  const instanceId = buildBlockInstanceId(ctx.request.identity.id, path, 0);
  const itemId = findBlockTraceIdByInstance(ctx, instanceId);
  if (itemId === undefined) return { kind: "inline" };
  return { kind: "ref", sourceItemId: itemId };
}

/**
 * Compute the `input.source` descriptor for a child block invocation by
 * looking up the previous step's emitted block_trace item. Returns an
 * inline-undefined when no prior step exists (sequencer head) so the
 * server-side handler stamps `{ kind: "inline", value: rawInput }` from the
 * raw input itself.
 */
function inputDescriptorFromPrevPath(
  ctx: BlockContext,
  prevPath: string | undefined
): BlockValueInternal<unknown> {
  if (prevPath === undefined) return { kind: "inline", value: undefined };
  const ref = refDescriptorForPath(ctx, prevPath);
  return ref.kind === "ref"
    ? { kind: "ref", sourceItemId: ref.sourceItemId }
    : { kind: "inline", value: undefined };
}

/**
 * Compute the `input.source` descriptor for an aggregator step (`.stepAll`,
 * `.parallel`, `.forEach`) whose input is structurally composed from a set of
 * branch paths. Each entry is a ref to the matching branch trace when present,
 * falling back to inline-undefined otherwise.
 */
function inputDescriptorFromBranches(
  ctx: BlockContext,
  branches: Array<{ key?: string; path: string }>,
  container: "array" | "object"
): BlockValueInternal<unknown> {
  if (container === "array") {
    const entries: BlockValueInternal<unknown>[] = branches.map((b) => {
      const ref = refDescriptorForPath(ctx, b.path);
      return ref.kind === "ref"
        ? { kind: "ref", sourceItemId: ref.sourceItemId }
        : { kind: "inline", value: undefined };
    });
    return { kind: "structure", shape: { container: "array", entries } };
  }
  const entries: Record<string, BlockValueInternal<unknown>> = {};
  for (const b of branches) {
    if (b.key === undefined) continue;
    const ref = refDescriptorForPath(ctx, b.path);
    entries[b.key] =
      ref.kind === "ref"
        ? { kind: "ref", sourceItemId: ref.sourceItemId }
        : { kind: "inline", value: undefined };
  }
  return { kind: "structure", shape: { container: "object", entries } };
}

/**
 * Stash an input descriptor on a temporary scope key so the next invocation of
 * `executeBlock` propagates it onto the scoped child ctx via the
 * `_blockInputHint` field. Cleared by `executeBlock`'s scope wrapper after
 * forwarding to the child run.
 */
export function stashInputHint(ctx: BlockContext, hint: BlockValueInternal<unknown>): void {
  (ctx as InternalBlockContext)._pendingChildInputHint = hint;
}

/**
 * Compute the sequential input hint for a child block invoked by an op that
 * receives the upstream sequencer value. Prefers an explicit
 * `runtime.lastChildInputHint` (set by aggregator ops to carry a structure)
 * and falls back to `runtime.lastChildPath` for single-child predecessors.
 * Returns `inline` for the sequencer head so the server-side handler stamps
 * the raw input value.
 */
export function sequentialInputHint(
  ctx: BlockContext,
  runtime: SequencerRuntimeState
): BlockValueInternal<unknown> {
  if (runtime.lastChildInputHint !== undefined) return runtime.lastChildInputHint;
  return inputDescriptorFromPrevPath(ctx, runtime.lastChildPath);
}

/**
 * Record a single child's path as the chain's running producer so the next op
 * can chain its input source from it. Clears any aggregator-set
 * `lastChildInputHint` (a single child supersedes a prior fan-out structure).
 *
 * The input-hint stash is handled by `runChild` at dispatch time; this is the
 * post-dispatch bookkeeping for the sequential single-child ops (`.step`,
 * `.stepIf`, `.branch`).
 */
function recordSequentialChild(
  runtime: SequencerRuntimeState,
  childPath: string
): void {
  runtime.lastChildPath = childPath;
  runtime.lastChildInputHint = undefined;
}

type SideChainOptions = {
  name?: string;
};

type WaitForSideChainOptions = {
  failOnError?: boolean;
  timeoutMs?: number;
};

type GeneratorModelUsageMeta = NonNullable<BlockTraceItem["modelUsage"]>;

// FIX-401; FIX-406 6H; FIX-2444.
/**
 * Emits a state_snapshot item at sequencer step boundaries.
 *
 * One logical snapshot per sequencer instance, keyed by `blockInstanceId`.
 * Each emission overwrites the prior frame on the wire (clients dedupe on
 * `key`) and — when `durable` is true — overwrites the prior record in
 * `stores.checkpoints` via the server-side durability hook.
 *
 * Skips emission when state hasn't changed since the last snapshot to keep
 * idle steps from cutting needless events. The first call (`lastStateJson`
 * undefined) always emits so the durability writer sees a baseline frame.
 *
 * Non-durable sequencers gate on the effective `tracingLevel` —
 * there's no consumer for the snapshot in production unless the operator opted
 * in. Durable sequencers always emit because the snapshot drives the
 * persistence write; gating it would silently break checkpointing.
 *
 * `terminal: true` signals the final emission for this sequencer's run
 * (success / error / cancellation). The durability hook treats terminal
 * frames as a delete signal.
 *
 * `suspensionId` names the wait a snapshot taken at a suspension holds the
 * state of; such a snapshot is never skipped as unchanged.
 */
async function emitStateSnapshot(
  ctx: BlockContext,
  stepName: string,
  stepIndex: number,
  lastStateJson: string | undefined,
  durable: boolean,
  version: number,
  stateSchema: ZodTypeAny | undefined,
  terminal: boolean = false,
  suspensionId?: string
): Promise<string | undefined> {
  // Non-durable snapshots are observability-only and gated by tracingLevel
  // (FIX-406 6H). Durable snapshots must always emit — they're the crash-resume
  // checkpoint path, independent of tracing verbosity.
  //   - minimal: suppress all observability snapshots
  //   - normal:  block boundaries only (initial + terminal), skip per-step
  //   - verbose: emit everything
  if (!durable) {
    const level = resolveTracingLevel(
      ctx._tracingLevel
    );
    if (level === "minimal") return lastStateJson;
    const isPerStep = !terminal && stepIndex >= 0;
    if (level === "normal" && isPerStep) return lastStateJson;
  }

  const seqRef = ctx.sequencer;
  if (seqRef === undefined) return lastStateJson;

  // Strip transient slots before serialization. Transient values stay on
  // `seqRef.state` for in-memory reads but never enter the snapshot payload,
  // so durable checkpoints are clean and on-resume the slot resets to its
  // schema default. Both sides of the dedup compare run on the stripped form
  // so the saved `lastStateJson` is comparable across calls.
  const transientKeys = getTransientKeys(stateSchema);
  const visibleState = stripTransientKeys(
    seqRef.state as Record<string, unknown>,
    transientKeys
  );

  const currentStateJson = JSON.stringify(visibleState);

  // Skip step-boundary emissions when state hasn't changed. Terminal frames
  // always emit so the durability hook sees the delete signal even when the
  // last step left state untouched.
  if (!terminal && suspensionId === undefined && lastStateJson !== undefined && currentStateJson === lastStateJson) {
    return lastStateJson;
  }

  // Schema validation at the durability boundary (FIX-401 acceptance #1).
  // A handler that mutated state into a shape the schema rejects would
  // otherwise persist garbage that the future resume runtime (FIX-141)
  // can't restore. Downgrade to a non-durable emission so the devtool still
  // sees the bad state for debugging, but the checkpoint store stays clean.
  // Terminal frames always stay durable when configured so the delete
  // signal still fires.
  let effectiveDurable = durable;
  if (durable && !terminal && stateSchema !== undefined) {
    const parsed = stateSchema.safeParse(seqRef.state);
    if (!parsed.success) {
      effectiveDurable = false;
      // eslint-disable-next-line no-console
      console.warn(
        `[flow-state] sequencer "${seqRef.name}" state failed stateSchema validation; ` +
        `checkpoint write skipped for blockInstanceId=${seqRef.instanceId}. ` +
        `Issues: ${parsed.error.issues.map((i) => i.path.join(".") + ": " + i.message).join("; ")}`
      );
    }
  }

  const item = {
    id: `item_state_snap_${Date.now()}_${Math.random().toString(16).slice(2)}`,
    type: "state_snapshot" as const,
    status: "completed" as const,
    transient: true,
    requestId: ctx.request.identity.id,
    itemIndex: getEmitterItemCount(ctx.response),
    provenance: {
      blockName: seqRef.name,
      blockInstanceId: seqRef.instanceId,
      parentBlockInstanceId: ctx._blockIdentity?.parentBlockInstanceId,
      phase: ctx._blockIdentity?.phase ?? "main",
      stepIndex,
    },
    ts: Date.now(),
    key: seqRef.instanceId,
    stepName,
    stepIndex,
    state: structuredClone(visibleState),
    version,
    durable: effectiveDurable,
    terminal,
    ...(suspensionId !== undefined ? { suspensionId } : {})
  };

  // Trace types (`state_snapshot`) are resolved to `{false,false}` by
  // `resolveItemVisibility` via `item.type` — no stamp needed.
  await ctx.response.emit({ type: "item.added", item });
  await ctx.response.emit({ type: "item.done", item });

  return currentStateJson;
}

// FIX-573: emitGeneratorBlockOutput is gone. The generator's output phase
// is fired by `_withExecutionScope`'s post-execute path along with all
// other block kinds; modelUsage flows via `_generatorModelUsage` on the
// scoped ctx (set in executeBlock above) so the unified hook handler picks
// it up when patching the trace row.

/**
 * Returns the current sequencer's path from ctx. Defaults to the root path
 * for standalone invocations where no execution scope is active.
 */
function currentPath(ctx: BlockContext): string {
  return ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
}

// FIX-643.
/**
 * Builds the child path for a block invoked by a sequencer operation.
 * The op segment identifies the structural position; an optional iteration
 * segment distinguishes individual iterations of an iterative op.
 *
 * When a `loopBack` jump is active (`runtime.activeLoopGeneration > 0`), a
 * `loop[N]` segment is inserted *before* the op segment so the whole
 * re-executed pass groups under one iteration scope and each pass yields a
 * distinct `blockInstanceId`. Generation 0 inserts nothing.
 */
function childBlockPath(
  ctx: BlockContext,
  runtime: SequencerRuntimeState,
  op: string,
  stepIndex: number,
  iteration?: number
): string {
  let path = currentPath(ctx);
  if (runtime.activeLoopGeneration > 0) {
    path = extendBlockPath(path, blockPathLoop(runtime.activeLoopGeneration));
  }
  path = extendBlockPath(path, blockPathSegment(op, stepIndex));
  if (iteration !== undefined) {
    path = extendBlockPath(path, blockPathIteration(iteration));
  }
  return path;
}

// FIX-663; FIX-573.
/**
 * Run a single child block at a caller-derived `path` with full execution-scope
 * wiring. Forwards the input descriptor stashed by the calling op,
 * intercepts generator model usage, and — when the server installed
 * `ctx._withExecutionScope` — opens a scoped child context that drives the
 * unified trace lifecycle; otherwise it runs the block directly (unit-test
 * contexts). The `options.phase`/`signalOverride` thread background dispatch
 * (`"sideChain"` phase, background signal) into the descendant scope. The kernel
 * primitives (`runChild`/`runSideChain`) and the loop/aggregator/rescue paths
 * all dispatch through here; it is the one place a child block is invoked.
 */
export async function executeBlock(
  block: BlockDefinition<any, any>,
  input: unknown,
  ctx: BlockContext,
  path: string,
  options?: {
    phase?: "main" | "sideChain";
    signalOverride?: AbortSignal;
    // FIX-1005.
    /** The background signal this child's SUBTREE dispatches read. */
    sideChainSignalOverride?: AbortSignal;
  }
): Promise<unknown> {
  const startedAt = Date.now();
  const requestId = ctx.request.identity.id;
  const instanceId = buildBlockInstanceId(requestId, path, 0);

  // Pull the input descriptor stashed by the calling op (FIX-573). Forwarded
  // onto the scoped child ctx as `_blockInputHint` so build-block.ts's
  // `added`-phase capture can stamp the right BlockValue source. Cleared
  // after one read so it can't leak across siblings.
  const pendingInputHint =
    (ctx as InternalBlockContext)._pendingChildInputHint;
  if (pendingInputHint !== undefined) {
    (ctx as InternalBlockContext)._pendingChildInputHint = undefined;
  }

  // Resume replay (FIX-811): when a request continues under its own id, a block
  // whose logical path already produced a committed output on a prior run is
  // injected rather than re-executed. Returning here skips the block body
  // entirely — no model call, no `emit`, no state mutation — and emits no
  // duplicate trace, because the recorded output IS the canonical one. Keyed on
  // the attempt-independent logical id (`${requestId}:${path}`). Inert when no
  // ReplayLog is present (the normal, non-resume path), which the server only
  // builds at re-entry (Step 3). Placed AFTER the one-shot `_pendingChildInputHint`
  // read+clear so a replayed child never leaks the stashed hint to a later
  // sibling. (Wiring replayed blocks into the sibling registry for
  // `ctx.getBlockOutput()` is owned by the Step 3 server re-entry path.)
  const replayLog = (ctx as InternalBlockContext)._replayLog;
  if (replayLog !== undefined) {
    const cached = replayLog.getCompletedOutput(`${requestId}:${path}`);
    // The block finished, but its output was over the record limit and only a
    // placeholder was saved (FIX-1772). Injecting it would hand the later
    // steps a size and a preview as if they were data; running the block again
    // could repeat its side effects. Fail, naming the block.
    if (cached !== undefined && cached.kind === "omitted") {
      throw new RecordedValueOmittedError(block.name, cached);
    }
    if (cached !== undefined && cached.kind === "inline") {
      // Keep this condition and `childWillReplay` in agreement — the dispatch
      // sites ask that predicate whether this child is about to be injected.
      // `buildReplayLog` materialises recorded outputs to `inline`, so the
      // value is read directly with no live item lookup.
      //
      // Register a completed sibling entry so a later sibling can still read
      // this block's output via `ctx.getBlockOutput()` — the short-circuit
      // returns before `_withExecutionScope`, which is the only other path that
      // populates the sibling registry. The descriptor mirrors the one
      // `_withExecutionScope` builds below (name/kind/instanceId/path/transient);
      // `getBlockOutput` keys on `parent.name`. No-op in unit contexts.
      ctx._registerReplayedChild?.(
        {
          name: block.name,
          kind: block.kind,
          instanceId,
          path,
          transient: block.transient || undefined
        },
        cached.value,
        replayLog.completedRescued(`${requestId}:${path}`)
      );
      return cached.value;
    }
  }

  const run = async (scopedCtx: BlockContext): Promise<unknown> => {
    if (pendingInputHint !== undefined) {
      (scopedCtx as { _blockInputHint?: BlockValueInternal<unknown> })._blockInputHint = pendingInputHint;
    }
    scopedCtx._runtimeHooks?.onBlockStart?.(block.name, block.kind, input, block.transient);
    resolveActiveStatusMessage(block, input, scopedCtx);

    // For generator and evaluator blocks, intercept onGeneratorModelResult to
    // capture token usage. Evaluators also report the model identity that
    // answered, which is stashed for the trace row alongside usage.
    let modelUsage: GeneratorModelUsageMeta | undefined;
    let evaluatorModelIdentity: ModelIdentity | undefined;
    const execCtx = block.kind === "generator" || block.kind === "evaluator"
      ? {
          ...scopedCtx,
          _runtimeHooks: {
            ...scopedCtx._runtimeHooks,
            onGeneratorModelResult: (payload: GeneratorModelResultPayload) => {
              // A ledger-only report is not this block's row: forward it only.
              if (block.kind === "evaluator" && payload.countsIn !== "ledger" && payload.identity !== undefined) {
                evaluatorModelIdentity = payload.identity;
              }
              if (payload.usage && payload.countsIn !== "ledger") {
                const cache = cacheTokensOf(payload.usage, payload.providerMetadata);
                modelUsage = {
                  model: payload.model,
                  promptTokens: payload.usage.promptTokens,
                  completionTokens: payload.usage.completionTokens,
                  totalTokens: payload.usage.totalTokens,
                  providerMetadata: payload.providerMetadata,
                  cacheReadTokens: cache.read,
                  cacheCreationTokens: cache.creation,
                };
              }
              // Chain to original hook
              scopedCtx._runtimeHooks?.onGeneratorModelResult?.(payload);
            },
          },
        } as BlockContext
      : scopedCtx;

    // FIX-573: nested-block trace emission is driven entirely by
    // `onBlockTraceCapture` firing the `added` phase from build-block.ts.
    try {
      const output = await asRuntime(block).run(input, execCtx);
      scopedCtx._runtimeHooks?.onBlockComplete?.(block.name, block.kind, output, Date.now() - startedAt, block.transient);

      // FIX-573: stash captured generator modelUsage on the scoped ctx so
      // `_withExecutionScope`'s `output` phase capture picks it up. The
      // unified trace lifecycle uses one row per block; the prior split
      // (sequencer.ts emit + _withExecutionScope skip) is gone. Also forward
      // the FIX-480 ref hint that streaming-text generators set on their own
      // (separate) ctx up to the scoped ctx so the output phase reads it.
      if (block.kind === "generator") {
        if (modelUsage !== undefined) {
          (scopedCtx as { _generatorModelUsage?: GeneratorModelUsageMeta })._generatorModelUsage = modelUsage;
        }
        const generatorHint = (execCtx as { _blockOutputHint?: BlockOutputHint })._blockOutputHint;
        if (generatorHint !== undefined) {
          (scopedCtx as { _blockOutputHint?: BlockOutputHint })._blockOutputHint = generatorHint;
        }
      }
      if (block.kind === "evaluator") {
        stashEvaluatorModelResult(scopedCtx, modelUsage, evaluatorModelIdentity);
      }

      return output;
    } catch (error) {
      scopedCtx._runtimeHooks?.onBlockError?.(block.name, block.kind, error, Date.now() - startedAt, block.transient, scopedCtx);

      // FIX-573: forward partial modelUsage on the failure path too. The
      // `output` phase in `_withExecutionScope` reads it and patches the
      // shared block_trace row before emitting item.done.
      if (block.kind === "generator" && modelUsage !== undefined) {
        (scopedCtx as { _generatorModelUsage?: GeneratorModelUsageMeta })._generatorModelUsage = modelUsage;
      }
      if (block.kind === "evaluator") {
        stashEvaluatorModelResult(scopedCtx, modelUsage, evaluatorModelIdentity);
      }

      // FIX-742: block-level rescue for scoped (in-flow) child invocations — run
      // the first matching handler with this block's scoped context and return
      // its output, so the enclosing chain / fan-out / branch continues. The
      // `_withExecutionScope !== undefined` gate makes this seam mutually
      // exclusive with build-block's scope-less seam, so a throwing rescue
      // handler in a unit harness is not "rescued" twice. `SuspensionError` is
      // control flow and is never rescued; sequencers handle chain-level rescue
      // in their operation loop and are excluded to avoid double-handling.
      const rescueHandlers =
        ctx._withExecutionScope !== undefined && block.kind !== "sequencer"
          ? block.config.rescue
          : undefined;
      if (rescueHandlers !== undefined && rescueHandlers.length > 0 && !(error instanceof SuspensionError)) {
        const rescued = await runRescue(execCtx, rescueHandlers, toError(error), path);
        if (rescued !== undefined) {
          // Stamp the recovery on the SCOPED ctx (not `execCtx`, which is a
          // spread copy for generators) so `_withExecutionScope` records
          // `result.rescued` for `ctx.wasRescued(...)`.
          (scopedCtx as { _didRescue?: boolean })._didRescue = true;
          if (rescued.descriptor.kind !== "inline") {
            (scopedCtx as { _blockOutputHint?: BlockOutputHint })._blockOutputHint = rescued.descriptor;
          }
          // The block errored then recovered: `onBlockError` above records the
          // underlying failure (matching chain-level rescue precedent), and this
          // fires `onBlockComplete` so the runtime hook stream matches the
          // `completed + rescued` trace `_withExecutionScope` will record.
          scopedCtx._runtimeHooks?.onBlockComplete?.(block.name, block.kind, rescued.value, Date.now() - startedAt, block.transient);
          return rescued.value;
        }
      }

      throw error;
    }
  };

  if (ctx._withExecutionScope === undefined) {
    // No server scope hook (unit-test context). `ctx.signal` was already
    // substituted by the caller's `taskCtx` spread when dispatching `.sideChain()`,
    // so the override is implicit here. Nothing more to thread.
    return run(ctx);
  }

  const containerConfig =
    block.kind === "sequencer" || block.kind === "router"
      ? (block.config as { container?: { component?: string; label?: string | ((input: unknown) => string); metadata?: Record<string, unknown> | ((input: unknown) => Record<string, unknown>); } }).container
      : undefined;

  return ctx._withExecutionScope(
    {
      name: block.name,
      kind: block.kind,
      instanceId,
      path,
      transient: block.transient || undefined,
      // FIX-914: any block with an own `stateSchema` gets a container now,
      // not just sequencers.
      stateSchema: block.config.stateSchema,
      input,
      phase: options?.phase ?? ctx._blockIdentity?.phase,
      container:
        containerConfig === undefined
          ? undefined
          : {
              component: containerConfig.component,
              label:
                typeof containerConfig.label === "function"
                  ? containerConfig.label(input as any)
                  : containerConfig.label,
              metadata:
                typeof containerConfig.metadata === "function"
                  ? containerConfig.metadata(input as any)
                  : containerConfig.metadata
            }
    },
    run,
    // FIX-663: thread the background signal override (set at `.sideChain()`
    // dispatch) into the child scope so the entire descendant tree sees it.
    options?.signalOverride,
    options?.sideChainSignalOverride
  );
}

// per FIX-742.
/**
 * Run the first rescue handler whose `when` matches `error`, at a rescue path
 * under `basePath`, using `ctx` (the block's scoped context — so the handler can
 * read sequencer state). Returns the handler's output and a
 * BlockValue descriptor for it, or `undefined` when nothing matched (the caller
 * must then re-throw the original error).
 *
 * Setting the out-of-band `_didRescue` flag is left to the caller, which knows
 * the scope-relevant context to stamp (the sequencer ctx in the op-loop path;
 * the scoped ctx in the block-execution path, which may differ from `ctx` for a
 * generator's spread copy). NEVER call this for a `SuspensionError` — the caller
 * must re-throw that first, since suspension is control flow, not a failure.
 *
 * Exported so the server's top-level `executeBlock` can honor `config.rescue`
 * on a bare action-root block (in-flow children are handled by the core
 * `executeBlock` seam below); `server` may depend on `core`, never the reverse.
 */
export async function runRescue(
  ctx: BlockContext,
  handlers: RescueHandlerSpec[],
  error: Error,
  basePath: string
): Promise<{ value: unknown; descriptor: BlockOutputHint; name: string } | undefined> {
  for (let i = 0; i < handlers.length; i += 1) {
    const handler = handlers[i];
    if (!matchesRescueHandler(error, handler)) {
      continue;
    }
    const rescuePath = extendBlockPath(basePath, blockPathRescue(i));
    // Rescue receives the thrown error inline — no upstream item to ref.
    stashInputHint(ctx, { kind: "inline", value: undefined });
    const value = await executeBlock(handler.block, error, ctx, rescuePath);
    const descriptor = refDescriptorForPath(ctx, rescuePath);
    return { value, descriptor, name: handler.block.config.name ?? "rescue" };
  }
  return undefined;
}

function createRuntimeState(owner: BlockDefinition<any, any>): SequencerRuntimeState {
  sequencerScopeCounter += 1;
  return {
    owner,
    stepHistory: [],
    loopCounts: new Map<string, number>(),
    pendingSideChainTasks: [],
    stateVersion: 0,
    scopeId: `seq_scope_${sequencerScopeCounter}`,
    lastChildPath: undefined,
    lastChildInputHint: undefined,
    activeLoopGeneration: 0,
    loopJumps: 0,
    openLoopPasses: new Map<number, number>()
  };
}

// FIX-1005; FIX-663.
/**
 * The background signal a subtree's `.sideChain()` dispatches should read, once
 * `extra` has been composed into it.
 *
 * `.sideChain()` / `.sideChainIf()` / `.forEachSideChain()` deliberately do NOT run
 * under `ctx.signal` — they substitute the request's background signal so a
 * task tree survives transport teardown. That substitution is right
 * about the transport signal and wrong about everything else composed on top:
 * a caller that added a signal to this subtree via `.step(block, { abortSignal })`
 * has that signal silently dropped the moment the subtree dispatches background
 * work, which is precisely where the un-cancelled work goes on costing money.
 *
 * Composing rather than substituting keeps both promises: the task still
 * outlives a disconnected client, and it still stops when the caller's signal
 * fires.
 *
 * Returns `undefined` when the request installed no background signal (unit
 * contexts). That case must stay untouched — there, `sideChainTaskCtx` runs
 * the task on `ctx.signal`, which already carries `extra`, and installing one
 * here would substitute `extra` for the request signal instead of adding to it.
 */
export function composeSideChainSignal(
  ctx: BlockContext,
  extra: AbortSignal
): AbortSignal | undefined {
  const background = ctx._requestSideChainSignal;
  if (background === undefined) return undefined;
  return AbortSignal.any([background, extra]);
}

// FIX-663.
/**
 * Build the context for a background `.sideChain()` / `.sideChainIf()` /
 * `.forEachSideChain()` task. When the request executor supplied a
 * `_requestSideChainSignal`, substitute it for `ctx.signal` so the task tree
 * survives transport teardown and aborts only on explicit user cancellation.
 * Returns the parent ctx unchanged in unit-test contexts (no background
 * signal), where it keeps the parent's signal. The returned `signalOverride` is
 * threaded into `executeBlock` so descendant scopes inherit the same signal.
 */
export function sideChainTaskCtx(ctx: BlockContext): {
  taskCtx: BlockContext;
  signalOverride: AbortSignal | undefined;
} {
  const bgSignal = ctx._requestSideChainSignal;
  if (bgSignal === undefined) {
    return { taskCtx: ctx, signalOverride: undefined };
  }
  return { taskCtx: { ...ctx, signal: bgSignal }, signalOverride: bgSignal };
}

// FIX-811.
/**
 * True when the child at `path` will be INJECTED from the resume replay log
 * rather than executed.
 *
 * A pure query over the same log and the same key `executeBlock`'s
 * short-circuit uses — deliberately a shared predicate rather than a flag the
 * short-circuit sets, because sibling dispatches run concurrently and a
 * context-level marker could not say which of them it belonged to.
 *
 * The dispatch sites need it because a replayed child is not a dispatch: its
 * body never runs, it emits nothing, and it mutates nothing. Anything a caller
 * hangs off the *act* of dispatching — `StepOptions.onSettled` — must not fire
 * for it, exactly as it does not fire for a `.stepIf()` whose condition was
 * false. Both are "nothing was dispatched"; a resume would otherwise re-run
 * every completed step's cleanup on every re-entry.
 */
function childWillReplay(ctx: BlockContext, path: string): boolean {
  const replayLog = (ctx as InternalBlockContext)._replayLog;
  if (replayLog === undefined) return false;
  const cached = replayLog.getCompletedOutput(`${ctx.request.identity.id}:${path}`);
  return cached !== undefined && cached.kind === "inline";
}

/**
 * Run a step's `onSettled` hook without letting it change the step's outcome.
 *
 * The hook runs in a `finally`, and a synchronous throw out of a `finally`
 * REPLACES whatever the block was completing with — its return value, its
 * error, or, worst of the three, its `SuspensionError`. Suspension is control
 * flow rather than failure, and it is the specific exit this hook exists to
 * catch, so a cleanup bug there would turn a parked request into a crash. The
 * documented contract is that the hook cannot change the outcome; this is what
 * makes that true instead of a request the caller has to honour.
 *
 * Its own failure is logged rather than swallowed. The hook releases something
 * — a timer, a lease renewal, a subscription — and a release that fails in
 * silence is exactly how a mechanism goes on running with nothing left to say
 * so.
 */
function runOnSettled(
  onSettled: ((ctx: BlockContext, outcome: StepOutcome) => void) | undefined,
  ctx: BlockContext,
  outcome: StepOutcome,
  blockName: string
): void {
  if (onSettled === undefined) return;
  try {
    onSettled(ctx, outcome);
  } catch (error) {
    console.error(
      `[sequencer] onSettled hook for step "${blockName}" threw on the "${outcome}" path; ` +
        `the step's own outcome is unchanged:`,
      error instanceof Error ? (error.stack ?? error.message) : error
    );
  }
}

/**
 * Dispatch a side-chain task. When the request-scoped pool is present
 * (server runtime), push to it tagged with the sequencer's scopeId. When
 * absent (unit-test contexts), fall back to the per-sequencer work list so
 * the inner-sequencer auto-await path keeps working unchanged. Consumed by the
 * `runSideChain` kernel primitive and `.forEachSideChain`'s batch dispatch.
 */
export function dispatchSideChainTask(
  ctx: BlockContext,
  runtime: SequencerRuntimeState,
  name: string,
  rawPromise: Promise<unknown>
): void {
  if (joinSideChainPool(ctx, name, runtime.scopeId, rawPromise)) return;

  // Fallback: per-sequencer auto-await path (unit-test contexts).
  const wrapped = rawPromise
    .then((result): SideChainResult => ({ name, status: "fulfilled", value: result }))
    .catch((error): SideChainResult => ({ name, status: "rejected", reason: toError(error) }));
  runtime.pendingSideChainTasks.push({ name, promise: wrapped });
}

/**
 * Add a background promise to the request's side-chain pool, tagged `scopeId`,
 * so the request drains it before it ends. False when the context has no pool
 * (a hand-built context). The one place work joins the pool: `.sideChain()` and
 * a hook declared `alongside` both come here.
 */
export function joinSideChainPool(
  ctx: BlockContext,
  name: string,
  scopeId: string,
  rawPromise: Promise<unknown>
): boolean {
  const pool = ctx._requestSideChainPool;
  if (pool === undefined) return false;
  pool.addTask({ promise: rawPromise, meta: { name, scopeId } });
  return true;
}

/**
 * Result of running a sequencer's operation chain. Carries the computed value
 * alongside the last state-mutating step's name, so the output-validation
 * wrapper can attribute a failure without re-deriving it.
 */
type SequencerInnerResult = { value: unknown; lastStepName: string | undefined };

function runSequencerOperations(
  operations: SequencerOperation[],
  rescueHandlers: RescueHandlerSpec[],
  durable: boolean,
  stateSchema: ZodTypeAny | undefined
): (input: unknown, ctx: BlockContext, self: BlockDefinition<any, any>) => Promise<SequencerInnerResult> {
  return async (input: unknown, ctx: BlockContext, self: BlockDefinition<any, any>): Promise<SequencerInnerResult> => {
    // The running definition's name, not the authored one: a `.as()` copy
    // shares this closure, and its steps and errors must name the copy.
    const sequencerName = self.name;
    const runtime = createRuntimeState(self);
    let currentValue: unknown = input;
    // Running BlockValue descriptor for the sequencer's output (FIX-413).
    // Starts as inline because the sequencer's initial value is its input,
    // which is not itself a persisted item to ref. Each op can override this.
    let lastDescriptor: BlockOutputHint = { kind: "inline" };

    // Monotonic write counter for the (requestId, blockInstanceId) checkpoint —
    // increments on each emission so the durability provider can disambiguate
    // overwrites and clients can render version progress.
    let snapshotVersion = 0;
    let lastStepName = "__initial__";
    let lastStepIndex = -1;
    let lastStateJson: string | undefined;
    let currentStepIndex = -1;

    // Resume mode: when `_resumeState` is present on ctx, restore this
    // sequencer's accumulator state from the saved checkpoint before running
    // children. Step skipping is driven per-logical-path by `ctx._replayLog` in
    // `executeBlock` (FIX-811), not positionally here.
    const resumeState = (ctx as InternalBlockContext)._resumeState;

    // Log-as-source-of-truth resume (FIX-811): under same-request continuation
    // the requestId and blockInstanceId are unchanged, so a durable baseline
    // snapshot carrying the sequencer's default/empty accumulator state would
    // clobber the saved checkpoint (the checkpoint store is latest-only, not
    // version-gated) before the resume runtime restores from it. Suppress the
    // durable baseline emit on re-entry; per-step snapshots after restore still
    // write normally.
    const replayMode = (ctx as InternalBlockContext)._replayLog !== undefined;

    try {
      try {
        // Emit initial state snapshot before any steps execute. For durable
        // sequencers this also writes a baseline checkpoint so a crash before
        // the first step still leaves a resumable record.
        lastStateJson = await emitStateSnapshot(
          ctx,
          lastStepName,
          lastStepIndex,
          undefined,
          durable && !replayMode,
          snapshotVersion,
          stateSchema
        );

        // Checkpoint over schema defaults, so a field the checkpoint lacks (a transient one) keeps its default.
        // Only the sequencer the checkpoint belongs to restores it: a nested one sees it too.
        const ownsResumeState =
          resumeState?.blockInstanceId === undefined || resumeState.blockInstanceId === ctx._blockIdentity?.blockInstanceId;
        if (resumeState !== undefined && resumeState.state !== undefined && ownsResumeState && ctx.sequencer !== undefined) {
          const restored = { ...ctx.sequencer.state, ...resumeState.state };
          resumeState.restored = restored;
          await ctx.sequencer.setState(restored);
          // The restored state is what the checkpoint holds, so a replayed
          // step that leaves it unchanged writes no new checkpoint: one taken
          // at the wait keeps its wait's id until the gate (FIX-2444).
          lastStateJson = JSON.stringify(
            stripTransientKeys(ctx.sequencer.state as Record<string, unknown>, getTransientKeys(stateSchema))
          );
        }

        for (let index = 0; index < operations.length; index += 1) {
          const operation = operations[index];
          const operationName = operation.nameFor?.(sequencerName) ?? operation.name;
          runtime.stepHistory.push(operationName);
          currentStepIndex = index;

          const result = await operation.run(currentValue, ctx, runtime, index);
          currentValue = result.value;
          if (result.descriptor !== undefined) {
            lastDescriptor = result.descriptor;
          }

          // Emit state snapshot only if state changed since last snapshot.
          const prevStateJson = lastStateJson;
          snapshotVersion += 1;
          lastStateJson = await emitStateSnapshot(
            ctx,
            operationName,
            index,
            lastStateJson,
            durable,
            snapshotVersion,
            stateSchema
          );
          // Roll back the version bump when the snapshot was suppressed (state
          // unchanged) so version stays a true write counter.
          if (lastStateJson === prevStateJson) {
            snapshotVersion -= 1;
          } else {
            lastStepName = operationName;
            lastStepIndex = index;
          }

          if (result.exit === true) {
            break;
          }

          if (result.jumpTo !== undefined) {
            const jumpIndex = operations.findIndex((candidate) => candidate.name === result.jumpTo);
            if (jumpIndex < 0) {
              throw new Error(`loopBack target "${result.jumpTo}" was not found in sequencer "${runtime.stepHistory[0]}"`);
            }

            index = jumpIndex - 1;
          }
        }

        // Per-sequencer auto-await fallback. Runs only when the request
        // executor's `_requestSideChainPool` is absent (unit-test contexts). Under
        // the request-scoped pool model, inner sequencers do not block on
        // their own side-chain work — the request executor drains the pool to
        // quiescence before terminal status. See FIX-554, FIX-1001.
        const hasRequestPool = ctx._requestSideChainPool !== undefined;
        if (!hasRequestPool && runtime.pendingSideChainTasks.length > 0) {
          const pending = runtime.pendingSideChainTasks.splice(0, runtime.pendingSideChainTasks.length);
          let remaining = pending.length;
          ctx.emit.status(undefined, { blocked: false, sideChainTasks: remaining });

          await Promise.all(pending.map((t) =>
            t.promise.then(async (result) => {
              remaining--;
              if (result.status === "rejected") {
                console.error(`[sequencer] Background work "${result.name}" failed:`, result.reason?.message ?? result.reason);
              }
              ctx.emit.status(undefined, { blocked: false, sideChainTasks: remaining });
            })
          ));
        }

        // Expose the running descriptor to the outer emitter so the sequencer's
        // own block_output carries a ref/structure instead of duplicating the
        // child's content (FIX-413). `inline` is the emitter default and needs
        // no hint — leaves it carried as the raw value.
        if (lastDescriptor.kind !== "inline") {
          ctx._blockOutputHint = lastDescriptor;
        }

        return { value: currentValue, lastStepName };
      } catch (error) {
        // SuspensionError is a control-flow signal, not a block failure.
        // Rescue handlers must NOT fire for it — propagate directly to runAction.
        // Stamp step context so runAction can build a correct SuspensionRecord
        // and the resume runtime can skip-and-inject up to this point.
        if (error instanceof SuspensionError) {
          error._stepIndex = currentStepIndex;
          error._currentValue = currentValue;
          error._sequencerState = ctx.sequencer !== undefined
            ? (typeof ctx.sequencer.state === "object" ? { ...ctx.sequencer.state as Record<string, unknown> } : undefined)
            : undefined;
          // Stamp the nearest enclosing (this) sequencer's checkpoint key on the
          // first catch only, so resume loads the right accumulator checkpoint
          // (FIX-811). Only durable sequencers checkpoint, so gate on it; the
          // first sequencer to catch is the innermost, which owns the state.
          if (durable && error._sequencerInstanceId === undefined && ctx._blockIdentity?.blockInstanceId !== undefined) {
            error._sequencerInstanceId = ctx._blockIdentity.blockInstanceId;
          }
          // Save the state as it stands at the wait (FIX-2444). The resume runs
          // the waiting step's code again from the checkpoint, and the last one
          // was written when the step before it ended: a write the waiting step
          // made before it stopped would read as never made, though what it
          // wrote from (an in-memory map, a one-shot read) may be gone.
          // Written even when nothing changed, so the checkpoint names the
          // wait it was taken at (`suspensionId`), which the resume settles at.
          if (durable && currentStepIndex >= 0) {
            snapshotVersion += 1;
            lastStateJson = await emitStateSnapshot(
              ctx,
              operations[currentStepIndex]?.nameFor?.(sequencerName) ?? operations[currentStepIndex]?.name ?? lastStepName,
              currentStepIndex,
              lastStateJson,
              durable,
              snapshotVersion,
              stateSchema,
              false,
              error.suspensionId
            );
          }
          throw error;
        }
        const normalizedError = toError(error);
        const rescued = await runRescue(ctx, rescueHandlers, normalizedError, currentPath(ctx));
        if (rescued !== undefined) {
          // A rescue branch passes through to the handler block's output.
          if (rescued.descriptor.kind !== "inline") {
            ctx._blockOutputHint = rescued.descriptor;
          }
          // Record the recovery out-of-band so a downstream block can ask
          // `ctx.wasRescued(...)` without the rescued value carrying a marker.
          // Read post-execution by `_withExecutionScope` to stamp this block's
          // sibling-registry result.
          ctx._didRescue = true;
          return { value: rescued.value, lastStepName: rescued.name };
        }

        throw normalizedError;
      }
    } finally {
      // Always emit a terminal snapshot — success, error, or cancellation.
      // The server-side durability hook treats `terminal: true` as a delete
      // signal, so each sequencer (root or nested) cleans up its own
      // checkpoint without a separate enumeration pass at request termination.
      // Errors during emit shouldn't mask the underlying execution outcome,
      // so failures here are swallowed.
      try {
        snapshotVersion += 1;
        await emitStateSnapshot(
          ctx,
          lastStepName,
          lastStepIndex,
          lastStateJson,
          durable,
          snapshotVersion,
          stateSchema,
          true
        );
      } catch (terminalEmitError) {
        // Don't mask the underlying execution outcome, but surface this
        // for diagnostics — a broken emitter signature would otherwise
        // ship silently and leave checkpoints uncleaned.
        // eslint-disable-next-line no-console
        console.error("[flow-state] terminal state_snapshot emit failed:", terminalEmitError);
      }
    }
  };
}

/**
 * Single-chokepoint runtime gate for a sequencer's declared `outputSchema`.
 *
 * Unwraps the inner `{ value, lastStepName }` result unconditionally — every
 * exit path (natural tail, `exitIf`, `rescue`) flows through here, so the
 * unwrap must happen even when no schema is declared, or `buildBlock` would
 * receive the tuple as the block's output. When `outputSchema` is set the
 * value is validated; on failure a `SequencerOutputSchemaError` is thrown,
 * on success the (possibly `.transform()`-ed) parsed value is returned.
 *
 * Uses `safeParseAsync` — the wrapper is already async, so this costs nothing
 * extra and correctly runs async refinements (`.refineAsync`, async
 * `superRefine`) that `safeParse` would silently skip.
 */
function wrapWithOutputValidation(
  inner: (input: unknown, ctx: BlockContext, self: BlockDefinition<any, any>) => Promise<SequencerInnerResult>,
  outputSchema: ZodTypeAny | undefined
): (input: unknown, ctx: BlockContext, self: BlockDefinition<any, any>) => Promise<unknown> {
  return async (input, ctx, self) => {
    const sequencerName = self.name;
    const { value, lastStepName } = await inner(input, ctx, self);
    if (outputSchema === undefined) {
      return value;
    }
    const result = await outputSchema.safeParseAsync(value);
    if (result.success) {
      return result.data;
    }
    const issue = result.error.issues[0];
    const path = issue?.path?.join(".") ?? "";
    const suffix = path.length > 0 ? ` at "${path}"` : "";
    const message = issue?.message ?? "schema validation failed";
    throw new SequencerOutputSchemaError(
      `Sequencer "${sequencerName}" output validation failed${suffix}: ${message}`,
      {
        sequencerName,
        lastStepName,
        rawOutput: value,
        issues: result.error.issues
      },
      result.error
    );
  };
}

/**
 * A branch arm as the implementation runs it. The public `BranchStep` types
 * the condition's ctx as the sequencer's `SequencerCtx`; the implementation
 * hands it the run's `BlockContext`, as `stepIf`'s implementation does.
 */
type BranchArm<TInput> = readonly [
  connector: ConnectorFn<TInput, any>,
  condition: (input: any, ctx: BlockContext) => boolean | Promise<boolean>,
  block: BlockDefinition<any, any>,
];

function createSequencer<
  TInput,
  TOutput,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
>(
  config: SequencerConfig<any>,
  operations: SequencerOperation[],
  rescueHandlers: RescueHandlerSpec[],
  lastOutputSchema?: ZodTypeAny,
  resolvedInputSchema?: ZodTypeAny,
  accumulatedResources?: DeclaredResources,
  capabilityRefs?: import("../capability/types").CapabilityRef[],
  // The sequencer's OWN declared resources — only its capability-injected
  // resources (a sequencer has no direct `resources` config field). Captured
  // once at the `sequencer()` entry point, before any child resources merge
  // into `accumulatedResources`, and threaded unchanged through every rebuild.
  // Surfaced as `BlockDefinition.ownDeclaredResources` for the block-dispatch
  // prefetch hook (FIX-688), which must load this block's own declarations
  // without re-loading descendants'.
  ownDeclaredResources?: DeclaredResources,
  // Every child block this chain has composed so far — one per `.step()`,
  // `.tap()`, `.branch()` arm, and so on, in the order they were added.
  //
  // Retained because a `SequencerOperation` is `{name, run}`: the child lives
  // inside the closure and nowhere else, which made the sequencer edge opaque to
  // any definition-time traversal. Since a board's drain IS a sequencer, that
  // opacity is what stopped "every dispatcher this flow reaches names an entry
  // that exists" from being checkable at all.
  childBlocks: readonly BlockDefinition<any, any>[] = [],
  // Set by the rebuilds that adapt this same sequencer (`.rescue()`,
  // `.connectInput()`), so a copy a router selects at run time raises with
  // the original's fills. A longer chain is a block of its own.
  hookOwner?: BlockDefinition<any, any>
): SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema> {
  // The tracked output schema reflects the chain's last step (informational for devtools/composition).
  // We pass undefined to buildBlock's outputSchema so the sequencer itself doesn't validate output —
  // individual blocks in the chain already validate their own outputs.
  const trackedOutputSchema = lastOutputSchema ?? config.outputSchema;
  // Its config is rebuilt from a field list below, so a retired lifecycle
  // callback would be dropped in silence: refuse it by name here instead.
  refuseRetiredBlockFields(config.name, config);

  // Default `durable: true` (FIX-401). Always-on under latest-only checkpoint
  // semantics is cheap (constant storage per sequencer); explicit `false` is
  // the opt-out for tests and ephemeral fanouts.
  const durable = config.durable ?? true;

  // Children's sequencerStateSchema joins stateSchema, or passes up when this
  // sequencer has none. Recomputed from the unchanged `config` on every
  // rebuild, so nothing is folded twice.
  const composedChildren = [...childBlocks, ...rescueHandlers.map((handler) => handler.block)];
  const foldedState = foldSequencerStateRequirements(config.stateSchema, composedChildren, config.name);
  const stateSchema = config.stateSchema === undefined ? undefined : foldedState;
  const sequencerStateSchema = config.stateSchema === undefined ? foldedState : undefined;

  const baseBlock = buildBlock({
    kind: "sequencer",
    config: {
      name: config.name,
      description: config.description,
      transient: config.transient,
      inputSchema: resolvedInputSchema ?? config.inputSchema,
      outputSchema: undefined,
      stateSchema,
      ...(sequencerStateSchema !== undefined ? { sequencerStateSchema } : {}),
      container: config.container,
      activeStatusMessage: config.activeStatusMessage,
      hooks: config.hooks,
      // Carried through like every other declared slot. Unlike the three leaf
      // builders, which spread their config, this one is rebuilt from an
      // explicit field list — so a slot omitted HERE is dropped at run time
      // while its generic still type-checks, and the declaration becomes a
      // silent no-op. `collectRequiredFlowConfig` reads this off the built
      // block, so a sequencer's requirement reaches the flow only through it.
      flowConfigSchema: config.flowConfigSchema
    },
    execute: wrapWithOutputValidation(
      runSequencerOperations(operations, rescueHandlers, durable, stateSchema),
      config.outputSchema
    ),
    declaredResources: accumulatedResources,
    ownDeclaredResources,
    resolvedCapabilities: capabilityRefs,
    // Read off the operations, which every rebuild hands over whole.
    declaredHooks: operations.flatMap((operation) =>
      operation.declaration === undefined ? [] : [operation.declaration]
    ),
    hookOwner,
    // A chain-level rescue handler is a child like any other — it runs as a real
    // block and may itself contain a board. It is listed here rather than in
    // `config.rescue` (which `buildBlock` folds in on its own) because a
    // sequencer keeps its handlers outside the config, in the operation loop.
    childBlocks: composedChildren,
  });

  // Override the informational schema on the block definition so devtools and consumers
  // (parallel, forEach) see the real output type — without triggering validation.
  if (trackedOutputSchema !== undefined) {
    stampInformationalOutputSchema(baseBlock, trackedOutputSchema);
  }

  /** Merge a child block's declaredResources into the sequencer's accumulator. */
  const mergeFrom = (...blocks: Array<BlockDefinition<any, any> | undefined>): DeclaredResources | undefined => {
    let merged = accumulatedResources;
    for (const block of blocks) {
      if (block?.declaredResources !== undefined) {
        merged = mergeDeclaredResources(merged, block.declaredResources);
      }
    }
    return merged;
  };

  /**
   * Append one operation and the block(s) it dispatches, returning the extended
   * chain.
   *
   * **Every chaining method funnels through here, and hands over the child
   * blocks themselves rather than per-rail projections of them.** That is the
   * whole point: a child block carries `declaredResources` and
   * its place in the walkable graph, and each rail used to be re-derived and
   * re-passed by hand at every one of the ~16 call sites — so the defect rate
   * was sites × rails, and a site that remembered two rails out of three
   * failed silently. With the block itself as the argument, a site can only
   * forget the block, and forgetting the block drops all rails at once.
   *
   * `undefined` entries are accepted and skipped: `.tap()` and `.forEach()` take
   * a plain function or a per-item factory in some shapes, and there is no child
   * block to hand over in those.
   */
  const extend = <TNext>(
    operation: SequencerOperation,
    newOutputSchema?: ZodTypeAny,
    newInputSchema?: ZodTypeAny,
    ...stepBlocks: Array<BlockDefinition<any, any> | undefined>
  ): SequencerDefinition<TInput, TNext, TStateSchema> => {
    const children = stepBlocks.filter(
      (block): block is BlockDefinition<any, any> => block !== undefined
    );
    return createSequencer<TInput, TNext, TStateSchema>(
      config,
      [...operations, operation],
      rescueHandlers,
      newOutputSchema,
      newInputSchema ?? resolvedInputSchema,
      mergeFrom(...children),
      capabilityRefs,
      ownDeclaredResources,
      [...childBlocks, ...children]
    );
  };

  /**
   * On the first step (no operations yet) when neither config nor resolved input
   * schema is set, capture the block's inputSchema as the sequencer's inputSchema.
   * Returns the captured schema or undefined (meaning no override).
   */
  const inferFirstBlockInput = (block: BlockDefinition<any, any>): ZodTypeAny | undefined => {
    if (operations.length === 0 && resolvedInputSchema === undefined && config.inputSchema === undefined) {
      return block.config.inputSchema;
    }
    return undefined;
  };

  const definition = Object.assign(baseBlock, {
    step<TStepIn, TNext>(
      arg1: BlockDefinition<any, any> | ConnectorFn<TOutput, TStepIn> | InlineBlockFactory,
      arg2?: BlockDefinition<any, any> | Record<string, unknown>,
      arg3?: Record<string, unknown>
    ): SequencerDefinition<TInput, TNext, TStateSchema> {
      // Shapes: step(block) | step(connector, block) | step(factory, inlineConfig),
      // each optionally followed by a `StepOptions` bag (FIX-1005).
      const shape = resolveCallShape([arg1, arg2, arg3], "child");
      const block = shape.block ?? buildInlineBlock(shape.factory!, shape.inlineConfig!, lastOutputSchema);
      const connector = shape.connector as ConnectorFn<TOutput, TStepIn> | undefined;
      const resolveAbortSignal = shape.stepOptions?.abortSignal;
      const onSettled = shape.stepOptions?.onSettled;
      const capturedInput = inferFirstBlockInput(block);

      return extend<TNext>(
        {
          name: block.name,
          run: async (value, ctx, runtime, stepIndex) => {
            const path = childBlockPath(ctx, runtime, "step", stepIndex);
            // A replayed child is injected, not dispatched, so it has no
            // settle to report — see `childWillReplay`.
            const replayed = childWillReplay(ctx, path);
            // `finally`, so it also runs on the one exit no composed handler
            // sees: a `SuspensionError`, which bypasses `.rescue()` by design.
            // The outcome is reported because those exits are not
            // interchangeable to a caller releasing a resource — see
            // `StepOptions.onSettled`.
            let outcome: StepOutcome = "returned";
            try {
              // Resolved INSIDE the guard, per dispatch. The signal is a runtime
              // fact (which claim this iteration holds), so a step composed once
              // and run many times gets its own each turn — and a resolver that
              // throws is a failed dispatch like any other. Resolving above the
              // `try` would skip `onSettled` entirely on that path, leaking
              // whatever a preceding setup step established, against a contract
              // that promises every exit.
              //
              // Skipped on replay for the same reason the hook is: there is no
              // dispatch to run under. The resolver reads live runtime state,
              // and on a resume that state belongs to the original run.
              const extraSignal = replayed ? undefined : resolveAbortSignal?.(ctx);
              const result = await runChild(
                ctx,
                { block, connector },
                path,
                value,
                sequentialInputHint(ctx, runtime),
                extraSignal
              );
              recordSequentialChild(runtime, path);
              return result;
            } catch (error) {
              outcome = error instanceof SuspensionError ? "suspended" : "threw";
              throw error;
            } finally {
              if (!replayed) runOnSettled(onSettled, ctx, outcome, block.name);
            }
          }
        },
        block.config.outputSchema,
        capturedInput,
        block
      );
    },

    stepIf<TStepIn, TNext>(
      condition: (input: TOutput, ctx: BlockContext) => boolean | Promise<boolean>,
      arg2: BlockDefinition<any, any> | ConnectorFn<TOutput, TStepIn> | InlineBlockFactory,
      arg3?: BlockDefinition<any, any> | Record<string, unknown>,
      arg4?: Record<string, unknown>
    ): SequencerDefinition<TInput, TOutput | TNext, TStateSchema> {
      // Shapes: stepIf(cond, block) | stepIf(cond, connector, block) |
      // stepIf(cond, factory, inlineConfig), each optionally followed by a
      // `StepOptions` bag (FIX-1005). The condition is stripped before
      // resolving and re-applied as a runtime gate below.
      const shape = resolveCallShape([arg2, arg3, arg4], "child");
      const block = shape.block ?? buildInlineBlock(shape.factory!, shape.inlineConfig!, lastOutputSchema);
      const connector = shape.connector as ConnectorFn<TOutput, TStepIn> | undefined;
      const resolveAbortSignal = shape.stepOptions?.abortSignal;
      const onSettled = shape.stepOptions?.onSettled;

      return extend<TOutput | TNext>(
        {
          name: `if:${block.name}`,
          run: async (value, ctx, runtime, stepIndex) => {
            const matches = await condition(value as TOutput, ctx);
            if (!matches) {
              // Condition not matched: carry running descriptor forward.
              return { value };
            }

            const path = childBlockPath(ctx, runtime, "stepIf", stepIndex);
            // Below the condition gate on purpose: a step that was never
            // dispatched has nothing to settle (see `StepOptions.onSettled`).
            // A replayed child is the same situation one layer over.
            const replayed = childWillReplay(ctx, path);
            let outcome: StepOutcome = "returned";
            try {
              // Inside the guard, and gated on replay, for the reasons `.step`
              // above spells out. This dispatch path carries its own copy.
              const extraSignal = replayed ? undefined : resolveAbortSignal?.(ctx);
              const result = await runChild(
                ctx,
                { block, connector },
                path,
                value,
                sequentialInputHint(ctx, runtime),
                extraSignal
              );
              recordSequentialChild(runtime, path);
              return result;
            } catch (error) {
              outcome = error instanceof SuspensionError ? "suspended" : "threw";
              throw error;
            } finally {
              if (!replayed) runOnSettled(onSettled, ctx, outcome, block.name);
            }
          }
        },
        block.config.outputSchema,
        undefined,
        block
      );
    },

    map<TNext>(mapper: (input: TOutput, ctx: BlockContext) => TNext | Promise<TNext>): SequencerDefinition<TInput, TNext, TStateSchema> {
      return extend<TNext>(
        {
          name: "map",
          // `.map` produces novel content — always inline (FIX-413).
          run: async (value, ctx) => ({
            value: await mapper(value as TOutput, ctx),
            descriptor: { kind: "inline" }
          })
        },
        undefined
      );
    },

    parallel<TSteps extends Record<string, ParallelStep<TOutput>>>(
      steps: TSteps,
      options?: { maxConcurrency?: number }
    ): SequencerDefinition<TInput, { [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> }, TStateSchema> {
      // Build composite output schema: { key: step.outputSchema, ... }
      const schemaShape: Record<string, ZodTypeAny> = {};
      const stepBlocks: BlockDefinition<any, any>[] = [];
      for (const [key, step] of Object.entries(steps)) {
        const stepBlock = isBlockDefinition(step)
          ? (step as BlockDefinition<any, any>)
          : (step as { block: BlockDefinition<any, any> }).block;
        schemaShape[key] = stepBlock.config.outputSchema ?? z.any();
        stepBlocks.push(stepBlock);
      }
      const compositeSchema = z.object(schemaShape);

      return extend<{ [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> }>(
        {
          name: "parallel",
          run: async (value, ctx, runtime, stepIndex) => {
            const entries = Object.entries(steps) as Array<[keyof TSteps, TSteps[keyof TSteps]]>;
            const parallelPath = childBlockPath(ctx, runtime, "parallel", stepIndex);
            const branchPaths: string[] = [];
            // Each branch sees the same upstream input — capture the shared
            // hint once before dispatching so every branch stamps the same
            // input source (FIX-573 §3.3 fan-out).
            const branchInputHint = sequentialInputHint(ctx, runtime);
            const outputs = await mapLimit(
              entries,
              options?.maxConcurrency,
              async ([, step], branchIndex): Promise<unknown> => {
                const branchPath = extendBlockPath(parallelPath, blockPathSegment("branch", branchIndex));
                branchPaths[branchIndex] = branchPath;
                const block = isBlockDefinition(step) ? (step as BlockDefinition<any, any>) : step.block;
                const connector = isBlockDefinition(step) ? undefined : step.connector;
                return (await runChild(ctx, { block, connector }, branchPath, value, branchInputHint)).value;
              }
            );

            const result = {} as { [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> };
            entries.forEach(([key], index) => {
              result[key] = outputs[index] as ParallelStepOutput<TSteps[typeof key]>;
            });

            // `.parallel` composes an object of existing branch outputs.
            // Emit a structure BlockValue whose entries point at each branch's
            // item (FIX-413). Branches whose item id can't be found fall back
            // to inline using the branch output itself.
            const shapeEntries: Record<string, BlockValueInternal<unknown>> = {};
            entries.forEach(([key], index) => {
              const branchPath = branchPaths[index];
              const ref = branchPath !== undefined ? refDescriptorForPath(ctx, branchPath) : { kind: "inline" as const };
              shapeEntries[String(key)] =
                ref.kind === "ref"
                  ? { kind: "ref", sourceItemId: ref.sourceItemId }
                  : { kind: "inline", value: outputs[index] };
            });

            // Downstream sequential ops should see this object as their input
            // source. `lastChildPath` is meaningless for an aggregator, so
            // record the structure as `lastChildInputHint` instead.
            const branchEntries: Array<{ key: string; path: string }> = entries.map(
              ([key], index) => ({ key: String(key), path: branchPaths[index] })
            );
            runtime.lastChildPath = undefined;
            runtime.lastChildInputHint = inputDescriptorFromBranches(ctx, branchEntries, "object");

            return {
              value: result,
              descriptor: { kind: "structure", shape: { container: "object", entries: shapeEntries } }
            };
          }
        },
        compositeSchema,
        undefined,
        ...stepBlocks
      );
    },

    forEach<TItem, TStepIn, TStepOut>(
      arg1:
        | BlockDefinition<any, any>
        | ((item: TItem, index: number, ctx: BlockContext) => BlockDefinition<any, any>)
        | ConnectorFn<TOutput, TStepIn[]>,
      arg2?:
        | BlockDefinition<any, any>
        | ((item: TStepIn, index: number, ctx: BlockContext) => BlockDefinition<any, any>)
        | IterationOptions,
      arg3?: IterationOptions
    ): SequencerDefinition<TInput, TStepOut[], TStateSchema> {
      // Shapes: forEach(block|factory) | forEach(connector, block|factory),
      // each with optional trailing concurrency options.
      const shape = resolveCallShape([arg1, arg2, arg3], "iterating");
      const connector = shape.connector as ConnectorFn<TOutput, TStepIn[]> | undefined;
      const blockOrFactory = shape.blockOrFactory as
        | BlockDefinition<any, any>
        | ((item: TStepIn, index: number, ctx: BlockContext) => BlockDefinition<any, any>);
      const options = shape.options as IterationOptions | undefined;

      // Determine element output schema for z.array() propagation
      const elementBlock = isBlockDefinition(blockOrFactory)
        ? (blockOrFactory as BlockDefinition<any, any>)
        : undefined;
      const arraySchema = elementBlock?.config.outputSchema
        ? z.array(elementBlock.config.outputSchema)
        : undefined;

      return extend<TStepOut[]>(
        {
          name: "forEach",
          run: async (value, ctx, runtime, stepIndex) => {
            const items = (
              connector === undefined ? (value as unknown as TStepIn[]) : await connector(value as TOutput, ctx)
            ) ?? [];

            if (!Array.isArray(items)) {
              throw new Error("forEach expected an array input");
            }

            const iterationPaths: string[] = [];
            const outputs = await mapLimit(items, options?.maxConcurrency, async (item, index) => {
              const block =
                typeof blockOrFactory === "function" && !isBlockDefinition(blockOrFactory)
                  ? blockOrFactory(item, index, ctx)
                  : (blockOrFactory as BlockDefinition<any, any>);

              const path = childBlockPath(ctx, runtime, "forEach", stepIndex, index);
              iterationPaths[index] = path;
              // Each iteration's child sees the element inline (FIX-573 §5).
              return (await runChild(ctx, { block }, path, item, { kind: "inline", value: item })).value;
            });

            // `.forEach` aggregates an array of existing iteration outputs.
            // Emit a structure BlockValue whose entries ref each iteration.
            const entries: BlockValueInternal<unknown>[] = iterationPaths.map((path, i) => {
              const ref = refDescriptorForPath(ctx, path);
              return ref.kind === "ref"
                ? { kind: "ref", sourceItemId: ref.sourceItemId }
                : { kind: "inline", value: outputs[i] };
            });

            runtime.lastChildPath = undefined;
            runtime.lastChildInputHint = inputDescriptorFromBranches(
              ctx,
              iterationPaths.map((path) => ({ path })),
              "array"
            );

            return {
              value: outputs,
              descriptor: { kind: "structure", shape: { container: "array", entries } }
            };
          }
        },
        arraySchema,
        undefined,
        elementBlock,
        ...(options?.blocks ?? [])
      );
    },

    forEachSideChain<TItem, TStepIn>(
      arg1:
        | BlockDefinition<any, any>
        | ((item: TItem, index: number, ctx: BlockContext) => BlockDefinition<any, any>)
        | ConnectorFn<TOutput, TStepIn[]>,
      arg2?:
        | BlockDefinition<any, any>
        | ((item: TStepIn, index: number, ctx: BlockContext) => BlockDefinition<any, any>)
        | SideChainIterationOptions,
      arg3?: SideChainIterationOptions
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      // Shapes mirror forEach(); the trailing options carry `concurrency`.
      const shape = resolveCallShape([arg1, arg2, arg3], "iterating");
      const connector = shape.connector as ConnectorFn<TOutput, TStepIn[]> | undefined;
      const blockOrFactory = shape.blockOrFactory as
        | BlockDefinition<any, any>
        | ((item: TStepIn, index: number, ctx: BlockContext) => BlockDefinition<any, any>);
      const options = shape.options as SideChainIterationOptions | undefined;

      const elementBlock = isBlockDefinition(blockOrFactory)
        ? (blockOrFactory as BlockDefinition<any, any>)
        : undefined;

      const DEFAULT_SIDE_CHAIN_CONCURRENCY = 16;

      return extend<TOutput>(
        {
          name: "forEachSideChain",
          run: async (value, ctx, runtime, stepIndex) => {
            const items = (
              connector === undefined ? (value as unknown as TStepIn[]) : await connector(value as TOutput, ctx)
            ) ?? [];

            if (!Array.isArray(items)) {
              throw new Error("forEachSideChain expected an array input");
            }

            const concurrency = Math.max(1, options?.concurrency ?? DEFAULT_SIDE_CHAIN_CONCURRENCY);

            // FIX-663: iterations are fire-and-forget, so substitute the
            // background signal. The per-iteration abort check below and each
            // executeBlock then break only on explicit user cancellation, not
            // on transport teardown — consistent with `.sideChain()`.
            const { taskCtx, signalOverride } = sideChainTaskCtx(ctx);

            // Dispatch all iterations as side-chain work with concurrency limiting.
            // Each iteration's failure is isolated — one failing doesn't stop others
            // or propagate to the parent sequencer.
            let nextIndex = 0;
            const iterationResults: SideChainResult[] = [];
            const worker = async (): Promise<void> => {
              while (nextIndex < items.length) {
                if (taskCtx.signal?.aborted) break;
                const currentIndex = nextIndex;
                nextIndex += 1;
                const item = items[currentIndex];

                const block =
                  typeof blockOrFactory === "function" && !isBlockDefinition(blockOrFactory)
                    ? blockOrFactory(item, currentIndex, ctx)
                    : (blockOrFactory as BlockDefinition<any, any>);

                const iterName = `${block.name}[${currentIndex}]`;
                const path = childBlockPath(ctx, runtime, "forEachSideChain", stepIndex, currentIndex);
                try {
                  // Side-chain iterations run in the "sideChain" phase; this flows
                  // into _blockIdentity.phase and drives the generator's
                  // position-based default role (sideChain → "trace"). Element is
                  // the iteration's input — stamp it inline (FIX-573 §5).
                  stashInputHint(ctx, { kind: "inline", value: item });
                  const result = await executeBlock(block, item, taskCtx, path, { phase: "sideChain", signalOverride });
                  iterationResults.push({ name: iterName, status: "fulfilled", value: result });
                } catch (error) {
                  iterationResults.push({ name: iterName, status: "rejected", reason: toError(error) });
                }
              }
            };

            const workerCount = Math.min(concurrency, items.length);
            const workers: Promise<void>[] = [];
            for (let i = 0; i < workerCount; i += 1) {
              workers.push(worker());
            }

            // Wrap the whole batch as a single side-chain task. Pushed to the
            // request-scoped pool when present, otherwise the per-sequencer
            // fallback list (see dispatchSideChainTask).
            const batchName = `forEachSideChain[${items.length}]`;
            const rawBatchPromise = Promise.all(workers).then(() => {
              const failed = iterationResults.filter((r) => r.status === "rejected");
              if (failed.length > 0) {
                throw failed[0].reason ?? new Error(`forEachSideChain batch failed`);
              }
              return undefined;
            });
            dispatchSideChainTask(ctx, runtime, batchName, rawBatchPromise);
            return { value };
          }
        },
        lastOutputSchema,
        undefined,
        elementBlock,
        ...(options?.blocks ?? [])
      );
    },

    doUntil<TStepIn, TNext>(
      condition: (value: TNext | TOutput, ctx: BlockContext) => boolean | Promise<boolean>,
      arg2: BlockDefinition<any, any> | ConnectorFn<TOutput, TStepIn>,
      arg3?: BlockDefinition<any, any>
    ): SequencerDefinition<TInput, TNext, TStateSchema> {
      const connector = arg3 === undefined ? undefined : (arg2 as ConnectorFn<TOutput, TStepIn>);
      const block = (arg3 ?? arg2) as BlockDefinition<any, any>;

      return extend<TNext>(
        {
          name: `doUntil:${block.name}`,
          run: async (value, ctx, runtime, stepIndex) => {
            let nextInput =
              connector === undefined ? value : await connector(value as TOutput, ctx);
            let guard = 0;
            let iteration = 0;
            // First iteration sees the upstream sequencer value; later
            // iterations see the prior iteration's emitted item (FIX-573 §5).
            let pendingHint: BlockValueInternal<unknown> = sequentialInputHint(ctx, runtime);

            while (true) {
              const path = childBlockPath(ctx, runtime, "doUntil", stepIndex, iteration);
              // Connector already applied once to the initial value; each
              // iteration dispatches the bare block with the prior output.
              const { value: output, descriptor } = await runChild(ctx, { block }, path, nextInput, pendingHint);
              const done = await condition(output as TNext, ctx);
              if (done) {
                recordSequentialChild(runtime, path);
                // Pass-through to the final iteration's item.
                return { value: output, descriptor };
              }

              guard += 1;
              if (guard > DEFAULT_MAX_LOOP_GUARD) {
                throw new Error(`doUntil exceeded max loop guard (${DEFAULT_MAX_LOOP_GUARD})`);
              }

              nextInput = output;
              iteration += 1;
              pendingHint = inputDescriptorFromPrevPath(ctx, path);
            }
          }
        },
        block.config.outputSchema,
        undefined,
        block
      );
    },

    doWhile<TStepIn, TNext>(
      condition: (value: TNext | TOutput, ctx: BlockContext) => boolean | Promise<boolean>,
      arg2: BlockDefinition<any, any> | ConnectorFn<TOutput, TStepIn>,
      arg3?: BlockDefinition<any, any>
    ): SequencerDefinition<TInput, TNext, TStateSchema> {
      const connector = arg3 === undefined ? undefined : (arg2 as ConnectorFn<TOutput, TStepIn>);
      const block = (arg3 ?? arg2) as BlockDefinition<any, any>;

      return extend<TNext>(
        {
          name: `doWhile:${block.name}`,
          run: async (value, ctx, runtime, stepIndex) => {
            let nextInput =
              connector === undefined ? value : await connector(value as TOutput, ctx);
            let iteration = 0;
            let lastPath = childBlockPath(ctx, runtime, "doWhile", stepIndex, iteration);
            // Connector already applied once to the initial value; each
            // iteration dispatches the bare block with the prior output.
            let { value: output, descriptor } = await runChild(ctx, { block }, lastPath, nextInput, sequentialInputHint(ctx, runtime));
            let guard = 0;

            while (await condition(output as TNext, ctx)) {
              guard += 1;
              if (guard > DEFAULT_MAX_LOOP_GUARD) {
                throw new Error(`doWhile exceeded max loop guard (${DEFAULT_MAX_LOOP_GUARD})`);
              }

              iteration += 1;
              nextInput = output;
              const prevPath = lastPath;
              lastPath = childBlockPath(ctx, runtime, "doWhile", stepIndex, iteration);
              ({ value: output, descriptor } = await runChild(ctx, { block }, lastPath, nextInput, inputDescriptorFromPrevPath(ctx, prevPath)));
            }

            recordSequentialChild(runtime, lastPath);
            // Pass-through to the final iteration's item.
            return { value: output, descriptor };
          }
        },
        block.config.outputSchema,
        undefined,
        block
      );
    },

    loopBack(
      targetStepName: string,
      options: {
        when?: (value: unknown, ctx: BlockContext) => boolean | Promise<boolean>;
        maxIterations: number;
      }
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      return extend<TOutput>(
        {
          name: `loopBack:${targetStepName}`,
          run: async (value, ctx, runtime, stepIndex) => {
            // Loop exits: steps after this op run in the pass of a later
            // loopBack that is still open, else unsegmented (FIX-643).
            const exit = () => {
              let enclosing = 0;
              for (const [index, generation] of runtime.openLoopPasses) {
                if (index <= stepIndex) runtime.openLoopPasses.delete(index);
                else enclosing = Math.max(enclosing, generation);
              }
              runtime.activeLoopGeneration = enclosing;
              return { value };
            };
            const shouldLoop = options.when === undefined ? true : await options.when(value, ctx);
            if (!shouldLoop) return exit();

            const key = `${targetStepName}:${stepIndex}`;
            const currentCount = runtime.loopCounts.get(key) ?? 0;
            if (currentCount >= options.maxIterations) return exit();

            // Each jump starts a pass with a generation no earlier pass used;
            // carry it on runtime so re-run children get a distinct `loop[N]` prefix.
            runtime.loopCounts.set(key, currentCount + 1);
            runtime.loopJumps += 1;
            runtime.openLoopPasses.set(stepIndex, runtime.loopJumps);
            runtime.activeLoopGeneration = runtime.loopJumps;
            return { value, jumpTo: targetStepName };
          }
        },
        lastOutputSchema
      );
    },

    sideChain<TStepIn>(
      arg1: BlockDefinition<any, any> | ConnectorFn<TOutput, TStepIn>,
      arg2?: BlockDefinition<any, any> | SideChainOptions,
      arg3?: SideChainOptions
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      // Shapes: sideChain(block) | sideChain(connector, block) |
      // sideChain(block, options) | sideChain(connector, block, options).
      const shape = resolveCallShape([arg1, arg2, arg3], "sideChain");
      const block = shape.block;
      const connector = shape.connector as ConnectorFn<TOutput, TStepIn> | undefined;
      const options = shape.options as SideChainOptions | undefined;

      return extend<TOutput>(
        {
          name: options?.name ?? `sideChain:${block.name}`,
          run: async (value, ctx, runtime, stepIndex) => {
            // Dispatched in the "sideChain" phase so nested generators apply the
            // trace default; the side-chain block's input is the parent step's
            // output (FIX-573 §5). runSideChain passes the value through.
            const path = childBlockPath(ctx, runtime, "sideChain", stepIndex);
            return runSideChain(ctx, runtime, { block, connector }, path, value, options?.name ?? block.name);
          }
        },
        lastOutputSchema,
        undefined,
        block
      );
    },

    sideChainIf<TStepIn>(
      condition:
        | boolean
        | ((value: TOutput, ctx: BlockContext) => boolean | Promise<boolean>),
      arg2: BlockDefinition<any, any> | ConnectorFn<TOutput, TStepIn>,
      arg3?: BlockDefinition<any, any> | SideChainOptions,
      arg4?: SideChainOptions
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      // Shapes mirror sideChain(), prefixed by a boolean/predicate condition.
      const shape = resolveCallShape([arg2, arg3, arg4], "sideChain");
      const block = shape.block;
      const connector = shape.connector as ConnectorFn<TOutput, TStepIn> | undefined;
      const options = shape.options as SideChainOptions | undefined;

      return extend<TOutput>(
        {
          name: options?.name ?? `sideChainIf:${block.name}`,
          run: async (value, ctx, runtime, stepIndex) => {
            const shouldDispatch =
              typeof condition === "function"
                ? await condition(value as TOutput, ctx)
                : condition;

            if (!shouldDispatch) {
              return { value };
            }

            // sideChainIf() dispatches run in the "work" phase, matching work().
            const path = childBlockPath(ctx, runtime, "sideChainIf", stepIndex);
            return runSideChain(ctx, runtime, { block, connector }, path, value, options?.name ?? block.name);
          }
        },
        lastOutputSchema,
        undefined,
        block
      );
    },

    hook(hook: HookDefinition, options?: HookDeclarationOptions): SequencerDefinition<TInput, TOutput, TStateSchema> {
      const declaration = toHookDeclaration(config.name, hook, options);
      return extend<TOutput>(
        {
          name: `hook:${hook.name}`,
          declaration,
          run: async (value, ctx, runtime, stepIndex) => {
            // Raised as the running sequencer, so a `.as()` copy raises as
            // the copy. The value passes through: fills are taps.
            const path = childBlockPath(ctx, runtime, "hook", stepIndex);
            // Tagged with this sequencer's scope, so a later
            // `.waitForSideChain()` waits for `alongside` fills as for `.sideChain()`.
            await raiseHook(ctx, runtime.owner, declaration, value, path, runtime.scopeId);
            return { value };
          }
        },
        lastOutputSchema
      );
    },

    waitForSideChain(options?: WaitForSideChainOptions): SequencerDefinition<TInput, TOutput, TStateSchema> {
      return extend<TOutput>(
        {
          name: "waitForSideChain",
          run: async (value, ctx, runtime) => {
            const pool = ctx._requestSideChainPool;
            if (pool !== undefined) {
              // No early-return on hasPendingForScope: a task can settle
              // (resolve or reject) between dispatch and this barrier, but
              // settled-but-undrained entries still need to be drained so
              // their failures surface. drainScope is a no-op when no
              // entries match — let it handle the empty case.
              // Told when this wait gives up, so what settles later is the pool's to keep.
              const abandoned = new AbortController();
              const result = await withTimeout(
                pool.drainScope(runtime.scopeId, { failOnError: options?.failOnError, abandoned: abandoned.signal }),
                options?.timeoutMs,
                "waitForSideChain"
              ).catch((error: unknown) => {
                abandoned.abort();
                throw error;
              });
              // drainScope already throws when failOnError is true and any
              // task failed. With failOnError off, log failures so they still
              // surface in diagnostics — matches the per-sequencer auto-await
              // log behavior so silent failures don't slip through.
              if (options?.failOnError !== true) {
                for (const f of result.failed) {
                  // eslint-disable-next-line no-console
                  console.error(`[sequencer] Background work "${f.meta.name}" failed:`, (f.reason as { message?: string } | undefined)?.message ?? f.reason);
                }
              }
              return { value };
            }

            // Per-sequencer fallback (unit-test path).
            if (runtime.pendingSideChainTasks.length === 0) {
              return { value };
            }

            const pendingSideChainTasks = runtime.pendingSideChainTasks.splice(0, runtime.pendingSideChainTasks.length);
            const results = await withTimeout(
              Promise.all(pendingSideChainTasks.map((task) => task.promise)),
              options?.timeoutMs,
              "waitForSideChain"
            );

            if (options?.failOnError === true) {
              const rejected = results.find((result) => result.status === "rejected");
              if (rejected !== undefined) {
                throw rejected.reason ?? new Error(`Background work "${rejected.name}" failed`);
              }
            }

            return { value };
          }
        },
        lastOutputSchema
      );
    },

    tap<TStepIn>(
      arg1:
        | BlockDefinition<any, any>
        | ((value: TOutput, ctx: BlockContext) => void | Promise<void>)
        | ConnectorFn<TOutput, TStepIn>
        | InlineBlockFactory,
      arg2?: BlockDefinition<any, any> | Record<string, unknown>
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      // Path 1: tap(factory, inlineConfig) — inline block as side effect
      if (typeof arg1 === "function" && !isBlockDefinition(arg1) && arg2 !== undefined && isInlineConfig(arg2)) {
        const block = buildInlineBlock(arg1 as InlineBlockFactory, arg2 as Record<string, unknown>, lastOutputSchema);
        return extend<TOutput>(
          {
            name: `tap:${block.name}`,
            run: async (value, ctx, runtime, stepIndex) => {
              const path = childBlockPath(ctx, runtime, "tap", stepIndex);
              // .tap is a side-effect — its child runs and emits, but the
              // sequencer's running output and chain pointer are unchanged
              // (no recordSequentialChild), so subsequent ops still chain from
              // the prior producer. The child's descriptor is discarded.
              await runChild(ctx, { block }, path, value, sequentialInputHint(ctx, runtime));
              return { value };
            }
          },
          lastOutputSchema,
          undefined,
          block
        );
      }

      // Path 2: tap(block | fn) — pre-defined block or function
      // Path 3: tap(connector, block) — connector + pre-defined block
      const connector = arg2 === undefined ? undefined : (arg1 as ConnectorFn<TOutput, TStepIn>);
      const tapTarget = (arg2 ?? arg1) as
        | BlockDefinition<any, any>
        | ((value: TOutput, ctx: BlockContext) => void | Promise<void>);

      // Only merge resources if tapTarget is a block (not a function)
      const tapBlock = isBlockDefinition(tapTarget) ? (tapTarget as BlockDefinition<any, any>) : undefined;

      return extend<TOutput>(
        {
          name: "tap",
          run: async (value, ctx, runtime, stepIndex) => {
            const path = childBlockPath(ctx, runtime, "tap", stepIndex);
            // Block target: dispatch via the kernel (side-effect; descriptor and
            // chain pointer untouched). Function target: invoke directly — a
            // plain side-effect function never pairs with a connector.
            if (tapBlock !== undefined) {
              await runChild(ctx, { block: tapBlock, connector }, path, value, sequentialInputHint(ctx, runtime));
            } else {
              await (tapTarget as (value: TOutput, ctx: BlockContext) => void | Promise<void>)(
                value as TOutput,
                ctx
              );
            }

            return { value };
          }
        },
        lastOutputSchema,
        undefined,
        tapBlock
      );
    },

    tapIf<TStepIn>(
      condition: (value: TOutput, ctx: BlockContext) => boolean | Promise<boolean>,
      arg2:
        | BlockDefinition<any, any>
        | ((value: TOutput, ctx: BlockContext) => void | Promise<void>)
        | ConnectorFn<TOutput, TStepIn>,
      arg3?: BlockDefinition<any, any>
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      const connector = arg3 === undefined ? undefined : (arg2 as ConnectorFn<TOutput, TStepIn>);
      const tapTarget = (arg3 ?? arg2) as
        | BlockDefinition<any, any>
        | ((value: TOutput, ctx: BlockContext) => void | Promise<void>);

      const tapIfBlock = isBlockDefinition(tapTarget) ? (tapTarget as BlockDefinition<any, any>) : undefined;

      return extend<TOutput>(
        {
          name: "tapIf",
          run: async (value, ctx, runtime, stepIndex) => {
            const matches = await condition(value as TOutput, ctx);
            if (!matches) {
              return { value };
            }

            const path = childBlockPath(ctx, runtime, "tapIf", stepIndex);
            if (tapIfBlock !== undefined) {
              await runChild(ctx, { block: tapIfBlock, connector }, path, value, sequentialInputHint(ctx, runtime));
            } else {
              await (tapTarget as (value: TOutput, ctx: BlockContext) => void | Promise<void>)(
                value as TOutput,
                ctx
              );
            }

            return { value };
          }
        },
        lastOutputSchema,
        undefined,
        tapIfBlock
      );
    },

    rescue(handlers: RescueHandlerSpec[]): SequencerDefinition<TInput, TOutput, TStateSchema> {
      // Collect resources from rescue handler blocks
      const rescueResources = handlers.reduce<DeclaredResources | undefined>(
        (acc, h) => mergeDeclaredResources(acc, h.block.declaredResources),
        accumulatedResources
      );
      // A rescue handler is an ordinary block and may itself contain a board (a
      // cleanup drain, say), so it is listed among the children like every
      // other — and `handlers` REPLACES the installed set, so a replaced
      // handler disappears from the walkable graph by not being passed.
      return createSequencer<TInput, TOutput, TStateSchema>(config, operations, handlers, lastOutputSchema, resolvedInputSchema, rescueResources, capabilityRefs, ownDeclaredResources, childBlocks, definition.hookOwner ?? definition);
    },

    branch<TBranches extends Record<string, BranchArm<TOutput>>>(
      branches: TBranches
    ): SequencerDefinition<TInput, BranchStepOutput<TBranches[keyof TBranches]>, TStateSchema> {
      // Branch output schema is ambiguous (depends on which branch matches at runtime),
      // so we take the first branch block's outputSchema as a best-effort propagation.
      const branchEntries = Object.values(branches) as Array<BranchArm<TOutput>>;
      const firstBranchSchema = branchEntries.length > 0
        ? branchEntries[0][2].config.outputSchema
        : undefined;

      // Collect resources from all branch blocks
      const branchBlocks = branchEntries.map((entry) => entry[2]);

      return extend<BranchStepOutput<TBranches[keyof TBranches]>>(
        {
          name: "branch",
          run: async (value, ctx, runtime, stepIndex) => {
            const basePath = childBlockPath(ctx, runtime, "branch", stepIndex);
            const branchHint = sequentialInputHint(ctx, runtime);
            for (const key of Object.keys(branches) as Array<keyof TBranches>) {
              const [connector, condition, block] = branches[key];
              const connectedInput = await connector(value as TOutput, ctx);
              const matches = await condition(connectedInput, ctx);
              if (!matches) {
                continue;
              }

              const branchPath = extendBlockPath(basePath, blockPathBranch(String(key)));
              // The per-arm connector already produced `connectedInput`; the
              // child sees the captured branch hint as its input source.
              const result = await runChild(ctx, { block }, branchPath, connectedInput, branchHint);
              recordSequentialChild(runtime, branchPath);
              // Pass-through from the selected branch's item.
              return result;
            }

            throw new Error("branch had no matching route");
          }
        },
        firstBranchSchema,
        undefined,
        ...branchBlocks
      );
    },

    stepAll<TSteps extends Array<ParallelStep<TOutput>>>(
      steps: [...TSteps],
      options?: { maxConcurrency?: number }
    ): SequencerDefinition<TInput, { [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> }, TStateSchema> {
      const stepBlocks: BlockDefinition<any, any>[] = steps.map((step) =>
        isBlockDefinition(step) ? (step as BlockDefinition<any, any>) : (step as { block: BlockDefinition<any, any> }).block
      );

      return extend<{ [K in keyof TSteps]: ParallelStepOutput<TSteps[K]> }>(
        {
          name: "stepAll",
          run: async (value, ctx, runtime, stepIndex) => {
            const basePath = childBlockPath(ctx, runtime, "stepAll", stepIndex);
            const branchPaths: string[] = [];
            const branchInputHint = sequentialInputHint(ctx, runtime);
            const outputs = await mapLimit(
              steps,
              options?.maxConcurrency,
              async (step, branchIndex): Promise<unknown> => {
                const branchPath = extendBlockPath(basePath, blockPathSegment("branch", branchIndex));
                branchPaths[branchIndex] = branchPath;
                const block = isBlockDefinition(step) ? (step as BlockDefinition<any, any>) : step.block;
                const connector = isBlockDefinition(step) ? undefined : step.connector;
                return (await runChild(ctx, { block, connector }, branchPath, value, branchInputHint)).value;
              }
            );

            // `.stepAll` aggregates an array of existing branch outputs.
            // Emit a structure BlockValue whose entries ref each branch's item.
            const entries: BlockValueInternal<unknown>[] = branchPaths.map((path, i) => {
              const ref = refDescriptorForPath(ctx, path);
              return ref.kind === "ref"
                ? { kind: "ref", sourceItemId: ref.sourceItemId }
                : { kind: "inline", value: outputs[i] };
            });

            runtime.lastChildPath = undefined;
            runtime.lastChildInputHint = inputDescriptorFromBranches(
              ctx,
              branchPaths.map((path) => ({ path })),
              "array"
            );

            return {
              value: outputs,
              descriptor: { kind: "structure", shape: { container: "array", entries } }
            };
          }
        },
        undefined,
        undefined,
        ...stepBlocks
      );
    },

    stepAny(
      blocks: BlockDefinition<any, any>[]
    ): SequencerDefinition<TInput, unknown, TStateSchema> {
      return extend<unknown>(
        {
          name: "stepAny",
          run: async (value, ctx, runtime, stepIndex) => {
            if (blocks.length === 0) {
              throw new AggregateError([], "stepAny called with no blocks");
            }

            // Try each block sequentially; return the first that succeeds.
            const basePath = childBlockPath(ctx, runtime, "stepAny", stepIndex);
            const errors: Error[] = [];
            const branchInputHint = sequentialInputHint(ctx, runtime);

            for (let branchIndex = 0; branchIndex < blocks.length; branchIndex += 1) {
              const block = blocks[branchIndex];
              try {
                const branchPath = extendBlockPath(basePath, blockPathSegment("branch", branchIndex));
                // Each attempt stamps the same captured hint; runChild leaves the
                // chain pointer untouched so a failed candidate doesn't corrupt
                // the next attempt's input source.
                const { value: output, descriptor } = await runChild(ctx, { block }, branchPath, value, branchInputHint);
                recordSequentialChild(runtime, branchPath);
                return { value: output, descriptor };
              } catch (error) {
                errors.push(toError(error));
              }
            }

            throw new AggregateError(errors, "All blocks in stepAny failed");
          }
        },
        undefined,
        undefined,
        ...blocks
      );
    },

    race(
      blocks: BlockDefinition<any, any>[],
      options?: { maxConcurrency?: number }
    ): SequencerDefinition<TInput, unknown, TStateSchema> {
      return extend<unknown>(
        {
          name: "race",
          run: async (value, ctx, runtime, stepIndex) => {
            if (blocks.length === 0) {
              throw new Error("race called with no blocks");
            }

            const basePath = childBlockPath(ctx, runtime, "race", stepIndex);
            const branchInputHint = sequentialInputHint(ctx, runtime);

            if (blocks.length === 1) {
              const singlePath = extendBlockPath(basePath, blockPathSegment("branch", 0));
              const { value: output, descriptor } = await runChild(ctx, { block: blocks[0] }, singlePath, value, branchInputHint);
              recordSequentialChild(runtime, singlePath);
              return { value: output, descriptor };
            }

            // Create a derived abort controller to cancel losers once a winner is found.
            const controller = new AbortController();
            const onParentAbort = (): void => { controller.abort(); };
            ctx.signal?.addEventListener("abort", onParentAbort);

            const derivedCtx = { ...ctx, signal: controller.signal } as BlockContext;

            const errors: Error[] = [];
            let resolved = false;
            let resolvedValue: unknown;
            let winnerPath: string | undefined;

            try {
              if (options?.maxConcurrency !== undefined) {
                // Worker-pool approach: concurrency-limited, first success wins.
                const limit = Math.max(1, options.maxConcurrency);
                let nextIndex = 0;

                const worker = async (): Promise<void> => {
                  while (nextIndex < blocks.length && !resolved) {
                    const currentIndex = nextIndex;
                    nextIndex += 1;
                    try {
                      const branchPath = extendBlockPath(basePath, blockPathSegment("branch", currentIndex));
                      stashInputHint(derivedCtx, branchInputHint);
                      const output = await executeBlock(blocks[currentIndex], value, derivedCtx, branchPath);
                      if (!resolved) {
                        resolved = true;
                        resolvedValue = output;
                        winnerPath = branchPath;
                        controller.abort();
                      }
                    } catch (error) {
                      errors.push(toError(error));
                    }
                  }
                };

                const workers: Promise<void>[] = [];
                for (let i = 0; i < Math.min(limit, blocks.length); i += 1) {
                  workers.push(worker());
                }
                await Promise.all(workers);
              } else {
                // Full parallelism — fire all, first success wins.
                await new Promise<void>((resolve) => {
                  let remaining = blocks.length;

                  for (let i = 0; i < blocks.length; i += 1) {
                    const block = blocks[i];
                    const branchPath = extendBlockPath(basePath, blockPathSegment("branch", i));
                    stashInputHint(derivedCtx, branchInputHint);
                    executeBlock(block, value, derivedCtx, branchPath).then(
                      (output) => {
                        if (!resolved) {
                          resolved = true;
                          resolvedValue = output;
                          winnerPath = branchPath;
                          controller.abort();
                        }
                        remaining -= 1;
                        if (remaining === 0) resolve();
                      },
                      (error) => {
                        errors.push(toError(error));
                        remaining -= 1;
                        if (remaining === 0) resolve();
                      }
                    );
                  }
                });
              }
            } finally {
              ctx.signal?.removeEventListener("abort", onParentAbort);
            }

            if (!resolved) {
              throw new AggregateError(errors, "All blocks in race failed");
            }

            if (winnerPath !== undefined) {
              runtime.lastChildPath = winnerPath;
              runtime.lastChildInputHint = undefined;
            }
            return {
              value: resolvedValue,
              descriptor: winnerPath !== undefined ? refDescriptorForPath(ctx, winnerPath) : { kind: "inline" }
            };
          }
        },
        undefined,
        undefined,
        ...blocks
      );
    },

    waitForCondition(
      predicate: (items: readonly OutputItem[]) => boolean,
      options: {
        timeoutMs: number;
        wakeOn?: (
          item: OutputItem,
          kind: "added" | "updated" | "done"
        ) => boolean;
      }
    ): SequencerDefinition<TInput, { timedOut: boolean }, TStateSchema> {
      return extend<{ timedOut: boolean }>(
        {
          name: "waitForCondition",
          run: async (_value, ctx) => {
            const response = ctx.response;
            if (response === undefined) {
              throw new Error("waitForCondition requires a response emitter on the context");
            }
            // Predicates and wakeOn stay OutputItem; both receive trace rows unfiltered.
            const items = (): readonly OutputItem[] => response.getItems() as readonly OutputItem[];
            const wakeOn = options.wakeOn as
              | ((item: RuntimeItem, kind: "added" | "updated" | "done") => boolean)
              | undefined;

            // Initial synchronous eval — if already satisfied, no subscription
            // and no timer. Predicate throws here propagate directly.
            if (predicate(items())) {
              return { value: { timedOut: false } };
            }

            // Derived abort controller so timer/parent abort can stop the wait
            // without abusing the parent signal.
            const controller = new AbortController();
            const onParentAbort = (): void => { controller.abort(); };
            ctx.signal?.addEventListener("abort", onParentAbort);
            // AbortSignal.addEventListener does not fire for listeners
            // registered after `aborted` already flipped true. Without this
            // sync check, an already-aborted parent would still cost a full
            // `timeoutMs` of waiting before the timer fired.
            if (ctx.signal?.aborted === true) controller.abort();

            let timedOut = false;
            let evaluationError: unknown = undefined;
            let unsubscribe: undefined | (() => void) = undefined;
            let timer: ReturnType<typeof setTimeout> | undefined = undefined;

            try {
              await new Promise<void>((resolve) => {
                // Resolve once on first satisfaction (predicate true / timeout / abort).
                let settled = false;
                const settle = (): void => {
                  if (settled) return;
                  settled = true;
                  resolve();
                };

                controller.signal.addEventListener("abort", settle);
                // Parent may have aborted synchronously above; in that
                // case the listener we just registered never fires because
                // `controller.signal.aborted` was already true. Settle now
                // and skip subscribing/timing.
                if (controller.signal.aborted) {
                  settle();
                  return;
                }

                timer = setTimeout(() => {
                  timedOut = true;
                  controller.abort();
                }, options.timeoutMs);

                unsubscribe = response.subscribeToItems(
                  (_item, _kind) => {
                    if (settled) return;
                    try {
                      if (predicate(items())) {
                        controller.abort();
                      }
                    } catch (error) {
                      evaluationError = error;
                      controller.abort();
                    }
                  },
                  wakeOn !== undefined ? { filter: wakeOn } : undefined
                );
              });
            } finally {
              ctx.signal?.removeEventListener("abort", onParentAbort);
              if (timer !== undefined) clearTimeout(timer);
              const unsub = unsubscribe as (() => void) | undefined;
              if (unsub !== undefined) unsub();
            }

            if (evaluationError !== undefined) throw evaluationError;
            return { value: { timedOut } };
          }
        },
        waitForConditionOutputSchema
      );
    },

    exitIf(
      condition: (value: TOutput, ctx: BlockContext) => boolean | Promise<boolean>
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      return extend<TOutput>(
        {
          name: "exitIf",
          run: async (value, ctx) => {
            const shouldExit = await condition(value as TOutput, ctx);
            if (shouldExit) {
              return { value, exit: true };
            }
            return { value };
          }
        },
        lastOutputSchema
      );
    },

    throwIf(
      condition: (value: TOutput, ctx: BlockContext) => boolean | Promise<boolean>,
      error: Error | ((value: TOutput, ctx: BlockContext) => Error | Promise<Error>)
    ): SequencerDefinition<TInput, TOutput, TStateSchema> {
      return extend<TOutput>(
        {
          name: "throwIf",
          run: async (value, ctx) => {
            const shouldThrow = await condition(value as TOutput, ctx);
            if (shouldThrow) {
              throw typeof error === "function" ? await error(value as TOutput, ctx) : error;
            }
            return { value };
          }
        },
        lastOutputSchema
      );
    },

    connectInput<TFrom>(mapper: ConnectorFn<TFrom, TInput>): SequencerDefinition<TFrom, TOutput, TStateSchema> {
      const connectOp: SequencerOperation = {
        name: `${config.name}/connect-input`,
        nameFor: (sequencerName) => `${sequencerName}/connect-input`,
        run: async (value, ctx) => {
          // `connectInput` transforms input; the transform itself is not a
          // content-bearing item. Leave descriptor unset — downstream ops
          // emit the sequencer's real descriptor.
          const mapped = await mapper(value as TFrom, ctx);
          return { value: mapped };
        }
      };

      return createSequencer<TFrom, TOutput, TStateSchema>(
        { ...config, inputSchema: undefined },
        [connectOp, ...operations],
        rescueHandlers,
        lastOutputSchema,
        undefined,
        accumulatedResources,
        capabilityRefs,
        ownDeclaredResources,
        childBlocks,
        definition.hookOwner ?? definition
      );
    },

    validate() {
      // No-op when there's nothing to compare: schema-less sequencers, or
      // chains whose tail erased the tracked schema (stepAny/race/stepAll/branch).
      if (config.outputSchema === undefined || lastOutputSchema === undefined) {
        return;
      }
      // Same schema instance → trivially compatible.
      if (config.outputSchema === lastOutputSchema) {
        return;
      }
      const mismatch = compareZodSchemasStructurally(config.outputSchema, lastOutputSchema);
      if (mismatch !== null) {
        throw new SequencerSchemaMismatchError(
          `Sequencer "${config.name}" .validate() failed: ${mismatch.reason}`,
          {
            sequencerName: config.name,
            declaredKind: mismatch.declaredKind ?? "unknown",
            inferredKind: mismatch.inferredKind,
            reason: mismatch.reason
          }
        );
      }
    }
  });

  return definition as unknown as SequencerDefinition<TInput, TOutput, TStateSchema, TFlowConfigSchema>;
}

export function sequencer<
  const TInputSchema extends ZodTypeAny = ZodTypeAny,
  const TStateSchema extends ZodTypeAny | undefined = undefined,
  TInput = z.infer<TInputSchema>,
  // FIX-1331: what this sequencer requires of the flow that installs it.
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
>(
  config: SequencerConfig<TInputSchema, TInput, TStateSchema, TFlowConfigSchema>
): SequencerDefinition<TInput, TInput, TStateSchema, TFlowConfigSchema> {
  const { declaredResources, resolvedCapabilities, stateSchema: ownStateSchema, mergedSurface } =
    resolveCapabilities(config, "sequencer");

  // FIX-914 PR2: `resolveCapabilities` already merged any capability-
  // contributed own state (`ctx.self`) with the sequencer's own `stateSchema`
  // declaration. Runtime-only — sequencer capabilities aren't statically typed
  // (see `SequencerCtx`'s hardcoded `TCapabilities = {}`), so this doesn't
  // affect the `TStateSchema` generic.
  const capabilityRequirement = mergedSurface?.sequencerStateSchema;
  // With no own stateSchema the requirement lands on an empty object, so a
  // required field joins as optional like a child's would.
  const stateSchema =
    capabilityRequirement === undefined
      ? ownStateSchema
      : absorbSequencerStateRequirement(
          ownStateSchema ?? z.object({}),
          capabilityRequirement,
          config.name,
          "its capabilities"
        );
  const effectiveConfig = { ...config, stateSchema };

  // A sequencer has no direct `resources` config field — its OWN declarations
  // are exactly its capability-injected resources, which `resolveCapabilities`
  // returns here before any child resources merge in. Capture this as the
  // sequencer's `ownDeclaredResources` (FIX-688): identical to the initial
  // accumulator, but it stays fixed as children bubble into the accumulator.
  return createSequencer<TInput, TInput, TStateSchema, TFlowConfigSchema>(
    effectiveConfig as SequencerConfig<any>,
    [],
    [],
    config.inputSchema,
    config.inputSchema,
    declaredResources,
    resolvedCapabilities,
    declaredResources
  );
}
