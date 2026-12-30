/**
 * Central block execution entrypoint: dispatch, retry, and error normalization.
 */
import type { BlockContext, BlockDefinition, BlockOutputHint } from "@flow-state-dev/core/types";
import type { MixinRef } from "@flow-state-dev/core";
import { SuspensionError } from "@flow-state-dev/core";
import { getBaseMixin } from "@flow-state-dev/core/mixin";
import { resolveActiveStatusMessage, buildBlockInstanceId, ROOT_BLOCK_PATH, runRescue, runRecordingModelResult } from "@flow-state-dev/core/internal";
import { normalizeError } from "../errors/normalize-error";
import { getResponseItems } from "./internal/response";
import {
  DEFAULT_RUNTIME_LOGGER,
  createExecutionLogContext,
  logRuntimeEvent,
  summarizeForLog
} from "./logging";
import { retryWithPolicy } from "./retry";
import { mergeRetryPolicy, isRetryableUnderPolicy } from "@flow-state-dev/core/helpers";
import type {
  ExecuteBlockContext,
  ExecuteBlockOptions,
  ExecuteBlockResult
} from "./types";
import { createExecutionMetadata } from "./types";

/**
 * Dispatches block execution to the runtime for each supported block kind.
 *
 * Observability hooks (`onBlockTraceCapture`) are installed on the shared
 * `_runtimeHooks` inside `createExecutionContext`. They're visible to every
 * context (root and nested) via the same shared reference, so this function
 * no longer wires them per-block.
 */
async function executeByKind(
  block: BlockDefinition,
  input: unknown,
  ctx: ExecuteBlockContext
): Promise<unknown> {
  // Declarative activeStatusMessage → emit.status. Fires before the block
  // actually runs so the in-flight indicator updates as soon as each block
  // enters execution. Nested sequencer/router children trigger their own
  // resolution via the core sequencer/router code paths.
  resolveActiveStatusMessage(block, input, ctx);
  if (
    block.kind === "handler" ||
    block.kind === "generator" ||
    block.kind === "evaluator" ||
    block.kind === "sequencer" ||
    block.kind === "router"
  ) {
    return runRecordingModelResult(block, input, ctx);
  }

  throw new Error(`Unknown block kind "${String(block.kind)}"`);
}

/**
 * Build the ctx.fns object from a block's resolved mixins.
 * Each mixin with a fns factory gets its helpers evaluated eagerly.
 */
function buildMixinObject(
  blockConfig: { __resolvedMixins?: MixinRef[] },
  ctx: BlockContext
): Record<string, Record<string, unknown>> {
  const mixins = blockConfig.__resolvedMixins;
  if (!mixins || mixins.length === 0) return {};

  const mixinObj: Record<string, Record<string, unknown>> = {};

  for (const mixin of mixins) {
    const base = getBaseMixin(mixin);
    if (base.fns) {
      mixinObj[base.name] = base.fns(ctx);
    }
  }

  return mixinObj;
}

/**
 * Executes a block and always returns a structured execution result.
 */
export async function executeBlock(
  options: ExecuteBlockOptions
): Promise<ExecuteBlockResult> {
  // BP-034: refused by name, so a caller written for the removed seams fails
  // instead of running with its interceptors silently dropped.
  if (Object.hasOwn(options, "internalSeams")) { // retired-name-refusal: the name it refuses
    throw new Error(
      `executeBlock options set "internalSeams", which was removed. ` + // retired-name-refusal: the name it refuses
        `Read a block's run from its block_trace items, or fill a hook point the block declares.`
    );
  }
  const startedAt = Date.now();
  // Resolve the request and structural path. For the root block this falls
  // back to ROOT_BLOCK_PATH; nested blocks inherit their parent's path via
  // `_blockIdentity.blockPath`.
  const identity = options.ctx._blockIdentity;
  const requestId =
    options.metadata?.requestId ?? options.ctx.requestRuntime.requestId;
  const blockPath =
    options.metadata?.blockPath ?? identity?.blockPath ?? ROOT_BLOCK_PATH;
  const metadata = createExecutionMetadata(options.ctx, {
    ...options.metadata,
    blockName: options.block.name,
    blockKind: options.block.kind,
    blockPath,
    scope: options.metadata?.scope ?? "block"
  });
  const logger = options.logger ?? DEFAULT_RUNTIME_LOGGER;
  // 0-indexed attempt counter. Initial execution is attempt 0; each retry
  // increments it. buildBlockInstanceId(requestId, blockPath, attempt) gives
  // a deterministic ID per (request, path, attempt) tuple.
  let attempt = -1;

  try {
    const run = async (): Promise<unknown> => {
      attempt += 1;
      const currentInstanceId = buildBlockInstanceId(requestId, blockPath, attempt);
      const attemptMetadata = {
        ...metadata,
        attempt,
        blockInstanceId: currentInstanceId
      };
      // Expose attempt counter on ctx so handlers (e.g. FIX-402 runOnce) can
      // read it without reaching into `_blockIdentity`.
      options.ctx.attempt = attempt;
      // FIX-402: stable idempotency key for this logical block step. Derived
      // from `(requestId, blockPath)` only — intentionally excludes attempt
      // so retries of the same step observe the same key (the cross-attempt
      // stability test in idempotency-runonce.test.ts depends on this).
      options.ctx.idempotencyKey =
        `${requestId}:${blockPath}`;

      logRuntimeEvent(
        logger,
        "debug",
        "[flow-state] block execution started",
        {
          ...createExecutionLogContext(attemptMetadata),
          input: summarizeForLog(options.input)
        }
      );


      const containerConfig =
        options.block.kind === "sequencer" || options.block.kind === "router"
          ? (options.block.config as {
              container?: {
                component?: string;
                label?: string | ((input: unknown) => string);
                metadata?: Record<string, unknown> | ((input: unknown) => Record<string, unknown>);
              };
            }).container
          : undefined;

      // Populate ctx.fns from the block's resolved mixins.
      const blockMixins = (options.block.config as any).__resolvedMixins;
      if (blockMixins && blockMixins.length > 0) {
        (options.ctx as any).fns = buildMixinObject(
          options.block.config as any,
          options.ctx
        );
      }

      const executeCore = async (): Promise<unknown> => {
        if (options.ctx._withExecutionScope === undefined) {
          return executeByKind(options.block, options.input, options.ctx);
        }
        return options.ctx._withExecutionScope(
          {
            name: options.block.name,
            kind: options.block.kind,
            instanceId: currentInstanceId,
            transient: options.block.transient || undefined,
            // FIX-914: any block with an own `stateSchema` gets a container
            // now, not just sequencers.
            stateSchema: options.block.config.stateSchema,
            // Recorded like a sequencer step's, so the root block's children
            // read it via `ctx.parent.input` the same as anywhere else.
            input: options.input,
            parentInstanceId: attemptMetadata.parentBlockInstanceId,
            path: blockPath,
            phase: attemptMetadata.scope === "sideChain" ? "sideChain" : "main",
            container:
              containerConfig === undefined
                ? undefined
                : {
                    component: containerConfig.component,
                    label:
                      typeof containerConfig.label === "function"
                        ? containerConfig.label(options.input)
                        : containerConfig.label,
                    metadata:
                      typeof containerConfig.metadata === "function"
                        ? containerConfig.metadata(options.input)
                        : containerConfig.metadata
                  }
          },
          async (scopedCtx) => {
            // Mirror the attempt counter onto the scoped context so
            // handler code reading `ctx.attempt` sees the current retry.
            (scopedCtx as { attempt?: number }).attempt = attempt;
            // FIX-402: mirror the idempotency key onto the scoped context.
            // Stable across retries (no attempt component).
            (scopedCtx as { idempotencyKey?: string }).idempotencyKey =
              `${requestId}:${blockPath}`;
            const childIdentity = (scopedCtx as { _blockIdentity?: { attempt?: number } })
              ._blockIdentity;
            if (childIdentity !== undefined) {
              childIdentity.attempt = attempt;
            }
            try {
              return await executeByKind(
                options.block,
                options.input,
                scopedCtx as ExecuteBlockContext
              );
            } catch (error) {
              // FIX-742: honor a bare action-root block's own `.rescue()` here,
              // in-scope, so its trace records `completed + rescued` — consistent
              // with the core child seam — rather than the outer catch (which
              // runs after `_withExecutionScope` already recorded a failed
              // trace). Only on the final retry attempt, so retries still run
              // first. `SuspensionError` is control flow; sequencers self-handle
              // chain-level rescue in their op-loop. In-flow child blocks never
              // reach here — they go through core's `executeBlock`.
              const rootRescueHandlers =
                options.block.kind !== "sequencer" ? options.block.config.rescue : undefined;
              const normalizedRescueError =
                error instanceof Error ? error : new Error(String(error));
              // Rescue after retries are exhausted. A non-retryable error is
              // also "final": `retryWithPolicy` aborts the loop early for it, so
              // there will be no further attempt — rescue must fire now or the
              // error escapes un-rescued (the "retries exhaust, then rescue"
              // contract must hold for non-retryable errors too).
              const isFinalAttempt =
                retryPolicy === undefined ||
                attempt >= retryPolicy.maxAttempts - 1 ||
                !isRetryableUnderPolicy(normalizedRescueError, retryPolicy);
              if (
                !(error instanceof SuspensionError) &&
                isFinalAttempt &&
                rootRescueHandlers !== undefined &&
                rootRescueHandlers.length > 0
              ) {
                const rescued = await runRescue(
                  scopedCtx,
                  rootRescueHandlers,
                  normalizedRescueError,
                  blockPath
                );
                if (rescued !== undefined) {
                  (scopedCtx as { _didRescue?: boolean })._didRescue = true;
                  // Mirror the other rescue seams: carry the handler's output
                  // descriptor so `_withExecutionScope` records a ref (not a
                  // defaulted `inline`) for the rescued block's trace output.
                  if (rescued.descriptor.kind !== "inline") {
                    (scopedCtx as { _blockOutputHint?: BlockOutputHint })._blockOutputHint = rescued.descriptor;
                  }
                  return rescued.value;
                }
              }
              throw error;
            }
          }
        );
      };

      const output = await executeCore();

      logRuntimeEvent(
        logger,
        "debug",
        "[flow-state] block execution completed",
        {
          ...createExecutionLogContext(attemptMetadata),
          durationMs: Date.now() - startedAt,
          output: summarizeForLog(output)
        }
      );

      return output;
    };

    const retryPolicy = mergeRetryPolicy(
      options.block.config.retry,
      options.retry
    );
    const output =
      retryPolicy === undefined
        ? await run()
        : await retryWithPolicy(run, retryPolicy, {
            signal: options.ctx.signal,
            onRetry: (retryAttempt, error) => {
              // retry.ts's onRetry fires with a 1-indexed "attempt that just
              // failed"; report it 0-indexed to stay consistent with the
              // deterministic-ID attempt suffix.
              logRuntimeEvent(
                logger,
                "warn",
                "[flow-state] block execution retry scheduled",
                {
                  ...createExecutionLogContext({
                    ...metadata,
                    attempt: retryAttempt - 1
                  }),
                  maxAttempts: retryPolicy.maxAttempts,
                  delayMs: Math.min(
                    retryPolicy.maxDelayMs,
                    retryPolicy.baseDelayMs * Math.pow(2, retryAttempt - 1)
                  ),
                  error: summarizeForLog(error)
                }
              );
              // FIX-724: capture each non-terminal failed attempt so a retried
              // root block reports per attempt, consistent with nested blocks
              // (which fire `onBlockError` on every attempt under a retried
              // parent). The terminal attempt is captured by the outer catch.
              // Deduped by the shared per-request set when `onBlockError`
              // already fired for this same throw.
              const failedAttempt = retryAttempt - 1;
              options.ctx._captureError?.(error, {
                blockName: options.block.name,
                blockKind: options.block.kind,
                blockInstanceId: buildBlockInstanceId(requestId, blockPath, failedAttempt),
                blockPath,
                attempt: failedAttempt,
                scope: "block"
              });
            }
          });

    // Clear any leftover hint so a retry or re-entry starts fresh.
    options.ctx._blockOutputHint = undefined;

    return {
      output,
      items: getResponseItems(options.ctx.response),
      durationMs: Date.now() - startedAt
    };
  } catch (error) {
    // SuspensionError is control flow, not a block failure — let it propagate.
    if (error instanceof SuspensionError) {
      throw error;
    }
    const normalized = normalizeError(error, {
      blockName: options.block.name,
      scope: "block"
    });

    // `attempt` may be -1 if we never entered `run()` (e.g. ctx setup threw
    // before the retry loop started). Fall back to the incoming metadata's
    // attempt in that case.
    const terminalAttempt = attempt >= 0 ? attempt : metadata.attempt ?? 0;
    const terminalInstanceId = buildBlockInstanceId(requestId, blockPath, terminalAttempt);

    logRuntimeEvent(
      logger,
      "error",
      "[flow-state] block execution failed",
      {
        ...createExecutionLogContext({
          ...metadata,
          attempt: terminalAttempt,
          blockInstanceId: terminalInstanceId
        }),
        durationMs: Date.now() - startedAt,
        error: summarizeForLog(normalized)
      }
    );

    // FIX-724: route the failure to the operator error-capture sink. Passes the
    // raw caught error so the per-request dedup matches any leaf-level capture
    // that `onBlockError` already fired for this same throw; only root blocks
    // (bare handlers/generators, or container errors) land here un-deduped.
    options.ctx._captureError?.(error, {
      blockName: options.block.name,
      blockKind: options.block.kind,
      blockInstanceId: terminalInstanceId,
      blockPath,
      attempt: terminalAttempt,
      scope: "block"
    });

    return {
      output: undefined,
      items: getResponseItems(options.ctx.response),
      durationMs: Date.now() - startedAt,
      error: normalized
    };
  }
}
