/**
 * The list runner for the engine-raised points: every block a lifecycle point
 * runs, in order, with the failure rule its declaration sets.
 *
 * Two places raise one. The request runtime raises the request and action
 * points beside the action's block, each fill on a top-level path of its own.
 * A block raises its own `blockCompleted` and `blockErrored` through
 * `ctx._runHook`, and their fills run as its children. A hook a flow places
 * is a block (`h.block`, `h.handler()`) and runs its own fills
 * (`core/src/blocks/hook-block.ts`).
 */
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { SuspensionError } from "@flow-state-dev/core";
import { blockPathSegment, extendBlockPath } from "@flow-state-dev/contracts/block-instance-id";
import { blockPathObserver, executeChildBlock, type HookDeclaration } from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import type { ExecutionContext } from "../context/types";
import { executeBlock } from "./executeBlock";
import { logRuntimeEvent, type RuntimeLogger } from "./logging";

/**
 * Where a list's fills run.
 * - `beside-action`: a request or action point; each fill on a top-level path
 *   of its own beside the action's block.
 * - `child`: a block's own lifecycle point; each fill a child at `parentPath`.
 */
export type FillPlacement = { kind: "beside-action" } | { kind: "child"; parentPath: string };

/** How a list runs: the point, its declared rule, and where its fills go. */
export type ObserverRunOptions = {
  /** The point's name, for paths and the report. */
  point: string;
  /** How the point runs. Left out, each fill is waited for and a failure throws. */
  declaration?: Pick<HookDeclaration, "rescue">;
  /** The block that raised it, for the report. */
  raisedBy?: string;
  placement: FillPlacement;
  /** The request's logger. A rescued failure is reported here, and nowhere else. */
  logger?: RuntimeLogger;
};

/**
 * Run `fills` in order with `input`. A fill's output is dropped.
 *
 * A failure is handled as the declaration says: rethrown (the default), or
 * reported on the request's logger and passed over (`"report"`). A suspension
 * is never rescued.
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
    try {
      await dispatchFill(fill, input, ctx, path, options);
    } catch (error) {
      handleFailure(error, fill, ctx, options);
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
    metadata: { scope: "request", blockPath: path },
    // Without it, executeBlock falls back to a console logger, which writes
    // straight to stdout and corrupts NDJSON (fsdev run) and fsdev chat.
    logger: options.logger
  });
  if (result.error !== undefined) throw result.error;
}

function handleFailure(
  error: unknown,
  fill: BlockDefinition<any, any>,
  ctx: ExecutionContext,
  options: ObserverRunOptions
): void {
  if (options.declaration?.rescue !== "report" || error instanceof SuspensionError) throw error;
  logRuntimeEvent(options.logger, "warn", "[flow-state] a hook fill failed and was rescued", {
    requestId: ctx.request.identity.id,
    point: options.point,
    fill: fill.name,
    ...(options.raisedBy !== undefined ? { raisedBy: options.raisedBy } : {}),
    error: errorText(error)
  });
}
