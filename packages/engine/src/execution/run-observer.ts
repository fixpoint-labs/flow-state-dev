/**
 * The one list runner: every block a lifecycle point or a declared hook runs,
 * in order, with the failure rule its declaration sets.
 *
 * Two places raise a point. The request runtime raises the request and action
 * points beside the action's block, each fill on a top-level path of its own.
 * A block raises a point it declares (`.hook()`, `ctx.hook()`) through
 * `ctx._runHook`, and its fills run as its children, so they are in the trace
 * where the point was raised.
 */
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { SuspensionError } from "@flow-state-dev/core";
import { blockPathSegment, extendBlockPath } from "@flow-state-dev/contracts/block-instance-id";
import {
  blockPathObserver,
  executeChildBlock,
  joinSideChainPool,
  runRescue,
  sideChainTaskCtx,
  type HookDeclaration
} from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import type { ExecutionContext } from "../context/types";
import { executeBlock } from "./executeBlock";
import type { InternalExecutionSeams } from "./internal/seams";
import { logRuntimeEvent, type RuntimeLogger } from "./logging";

/**
 * Where a list's fills run.
 * - `beside-action`: a request or action point; each fill on a top-level path
 *   of its own beside the action's block.
 * - `child`: a point a block raised; each fill a child at `parentPath`.
 *   `scopeId` is the raising sequencer's side-chain scope, so its
 *   `.waitForSideChain()` waits for `alongside` fills as for `.sideChain()`.
 *   A handler has none: its `alongside` fills drain with the request.
 */
export type FillPlacement =
  | { kind: "beside-action" }
  | { kind: "child"; parentPath: string; scopeId?: string };

/** How a list runs: the point, its declared rule, and where its fills go. */
export type ObserverRunOptions = {
  /** The point's name, for paths and the report. */
  point: string;
  /** How the point runs. Left out, each fill is waited for and a failure throws. */
  declaration?: Pick<HookDeclaration, "alongside" | "rescue">;
  /** The block that raised it, for the report. */
  raisedBy?: string;
  placement: FillPlacement;
  internalSeams: InternalExecutionSeams;
  /** The request's logger. A rescued failure is reported here, and nowhere else. */
  logger?: RuntimeLogger;
};

/**
 * Run `fills` in order with `input`. A fill's output is dropped.
 *
 * A failure is handled as the declaration says: rethrown (the default),
 * reported on the request's logger and passed over (`"report"`), or handed to
 * the first matching rescue handler. A suspension is never rescued.
 */
export async function runObserver(
  fills: readonly BlockDefinition<any, any>[],
  input: unknown,
  ctx: ExecutionContext,
  options: ObserverRunOptions
): Promise<void> {
  for (let index = 0; index < fills.length; index += 1) {
    const fill = fills[index]!;
    const path = fillPath(options, index);
    const placement = options.placement;
    if (placement.kind === "child" && options.declaration?.alongside === true) {
      runAlongside(fill, input, ctx, path, placement.scopeId ?? path, options);
      continue;
    }
    try {
      await dispatchFill(fill, input, ctx, path, options);
    } catch (error) {
      await handleFailure(error, fill, ctx, path, options);
    }
  }
}

/** The path a fill runs at: under the raising block, or beside the action's block. */
function fillPath(options: ObserverRunOptions, index: number): string {
  if (options.placement.kind === "child") {
    return extendBlockPath(options.placement.parentPath, blockPathSegment("fill", index));
  }
  // The first keeps the path a single observer has always had.
  return blockPathObserver(index === 0 ? options.point : `${options.point}.${index}`);
}

async function dispatchFill(
  fill: BlockDefinition<any, any>,
  input: unknown,
  ctx: ExecutionContext,
  path: string,
  options: ObserverRunOptions
): Promise<void> {
  if (options.placement.kind === "child") {
    // As `.tap()` runs a child: a scoped child of the raising block.
    await executeChildBlock(fill, input, ctx, path);
    return;
  }
  const result = await executeBlock({
    block: fill,
    input,
    ctx,
    internalSeams: options.internalSeams,
    metadata: { scope: "request", blockPath: path },
    // Without it, executeBlock falls back to a console logger, which writes
    // straight to stdout and corrupts NDJSON (fsdev run) and fsdev chat.
    logger: options.logger
  });
  if (result.error !== undefined) throw result.error;
}

/** As `.sideChain()` runs a child: in the side-chain phase, joined to the request's pool. */
function runAlongside(
  fill: BlockDefinition<any, any>,
  input: unknown,
  ctx: ExecutionContext,
  path: string,
  scopeId: string,
  options: ObserverRunOptions
): void {
  const { taskCtx, signalOverride } = sideChainTaskCtx(ctx);
  const promise = executeChildBlock(fill, input, taskCtx, path, { phase: "sideChain", signalOverride }).catch(
    (error: unknown) => handleFailure(error, fill, taskCtx as ExecutionContext, path, options)
  );
  // Only a hand-built context has no pool, and it resolves no fills.
  joinSideChainPool(ctx, `hook:${options.point}:${fill.name}`, scopeId, promise);
}

async function handleFailure(
  error: unknown,
  fill: BlockDefinition<any, any>,
  ctx: ExecutionContext,
  path: string,
  options: ObserverRunOptions
): Promise<void> {
  const rescue = options.declaration?.rescue;
  if (rescue === undefined || error instanceof SuspensionError) throw error;
  if (rescue === "report") {
    logRuntimeEvent(options.logger, "warn", "[flow-state] a hook fill failed and was rescued", {
      requestId: ctx.request.identity.id,
      point: options.point,
      fill: fill.name,
      ...(options.raisedBy !== undefined ? { raisedBy: options.raisedBy } : {}),
      error: errorText(error)
    });
    return;
  }
  const rescued = await runRescue(ctx, [...rescue], error instanceof Error ? error : new Error(String(error)), path);
  if (rescued === undefined) throw error;
}
