/**
 * Shared `tool_output` envelope emit machinery. Used by both the AI SDK
 * tool-loop wrapper inside `compileToolsWithExecute` and the public
 * `BlockDefinition.asTool()` method so the two origins produce identical
 * items with identical lifecycle (`item.added` → `item.updated` → `item.done`).
 *
 * Callers handle scope wrapping, retry, timeout, and observer hooks; this
 * helper handles only the item envelope.
 */
import type { BlockContext, BlockDefinition } from "../../types/block";
import type { ItemVisibility, ModelIdentity } from "../../items/types";
import { sanitizeToolName } from "../../helpers/tool-name";
import { getEmitterItemCount } from "./utils";
import { toError } from "./utils";
import { SuspensionError, SuspensionRejectedError } from "../../errors/suspension-error";
import { errorDetailsWithCause } from "../../errors/serialize-error";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";

/** `tool_output.error.code` recorded when a tool's `mapModelOutput` throws. */
export const MODEL_OUTPUT_MAP_FAILED = "MODEL_OUTPUT_MAP_FAILED";

/**
 * A tool ran, but its `mapModelOutput` mapper threw. This is the framework's
 * failure, not the tool's: the owned loop fails the run on it rather than
 * telling the model the call failed. Recorded on the `tool_output` with
 * {@link MODEL_OUTPUT_MAP_FAILED} so a resume or recovery fails the same way
 * instead of replaying the raw output as a success.
 */
export class ToolModelOutputMapError extends Error {
  readonly code = MODEL_OUTPUT_MAP_FAILED;
  constructor(toolName: string, cause: unknown) {
    const reason = errorText(cause);
    super(`mapModelOutput for tool "${toolName}" failed: ${reason}`, { cause });
    this.name = "ToolModelOutputMapError";
  }
}

/**
 * Attribution fields stamped on the emitted `tool_output` item. The AI SDK
 * tool-loop path populates these from the parent generator and supplies the
 * model-provided `callId`; the `.asTool()` path synthesizes a `callId` and
 * forwards opts-supplied attribution.
 */
export type EmitToolOutputAttribution = {
  /** Stable tool-call identifier — model-provided in the AI-SDK path; synthesized in `.asTool`. */
  callId: string;
  /** Name of the block that initiated the call (parent generator or wrapping block). */
  generatorBlock: string;
  itemVisibility?: ItemVisibility;
  agentName?: string;
  /**
   * Resolved identity of the generator model that invoked this tool. Stamped
   * on the emitted `tool_output` item so consumers can attribute tool
   * results back to the model that issued the call. Only set by the AI SDK
   * tool-loop path; the `.asTool()` path leaves it absent.
   */
  model?: ModelIdentity;
  // FIX-814.
  /**
   * The disambiguated, model-facing alias the tool was compiled under.
   * Recorded on `tool_output.toolCall.alias` so resume
   * reconstruction rebuilds the tool dictionary exactly as the model saw it —
   * including `ensureUniqueAlias` suffixes for colliding tool names. Absent on
   * the legacy `.asTool()` path, where alias falls back to
   * `sanitizeToolName(blockName)` (today's behavior, no regression).
   */
  alias?: string;
  // FIX-814.
  /**
   * The model step index this call belongs to (owned loop only).
   * Recorded on `tool_output.toolCall.stepNumber` so resume replay and
   * canonical collapse key by generator path + step + call id, disambiguating
   * a provider call id reused across steps. Absent on the legacy `.asTool()`
   * path (single call, no steps).
   */
  stepNumber?: number;
  // FIX-814.
  /**
   * Settle-time model-output mapper. When set, the success path
   * computes the persisted `tool_output.modelOutput` by applying it to the
   * tool's real output — once, here at settle time — so resume never recomputes
   * a mapper that could observe drifted state. When absent, `modelOutput` is
   * the raw output. Sourced from a tool's `mapModelOutput` declaration by the
   * owned-loop executor; the mapper receives only `output` (its `ctx` is bound
   * by the caller). A throw records the call as failed with
   * {@link MODEL_OUTPUT_MAP_FAILED} and rethrows a {@link ToolModelOutputMapError},
   * so nothing persists a completed call the model never received.
   */
  mapModelOutput?: (output: unknown) => unknown | Promise<unknown>;
  // FIX-610.
  /**
   * Cache-hit attribution. When set, the emitted `tool_output`
   * item carries `cached: true` plus the supplied `cacheAgeMs` and (when
   * the hit crossed a task boundary inside a Task Board run) a
   * `sourceTask` pointer back to the originating task. Absent for normal
   * uncached calls.
   */
  cached?: {
    ageMs: number;
    sourceTask?: { collectionId: string; taskId: string };
  };
};

/**
 * Wraps the inner block invocation with the `tool_output` item lifecycle.
 * Emits `item.added` before calling `runInner`, then `item.updated` +
 * `item.done` after the inner call resolves (or fails). Returns the inner
 * call's output. Rethrows the original error after marking the item failed.
 *
 * `runInner` receives the outer `ctx` (not a scoped derivative — callers
 * that need a scope are responsible for deriving one themselves) and the
 * emitted item's id, so the caller can stash it as a
 * `_blockOutputHint = { kind: "ref", sourceItemId }` on whatever ctx the
 * inner block will see. That keeps the inner block's own block_trace
 * pointing at the tool_output as a ref rather than producing a duplicate
 * inline output.
 */
export async function emitToolOutputAround(
  block: BlockDefinition<any, any>,
  ctx: BlockContext,
  args: unknown,
  attribution: EmitToolOutputAttribution,
  runInner: (outerCtx: BlockContext, toolOutputId: string) => Promise<unknown>,
): Promise<unknown> {
  const parentIdentity = ctx._blockIdentity;
  const blockName = block.name;
  const itemId = `item_tool_output_${Date.now()}_${Math.random().toString(16).slice(2)}`;

  const item: any = {
    id: itemId,
    type: "tool_output" as const,
    status: "in_progress" as const,
    requestId: ctx.request.identity.id,
    itemIndex: getEmitterItemCount(ctx.response),
    provenance: {
      blockName: parentIdentity?.blockName ?? blockName,
      blockInstanceId: parentIdentity?.blockInstanceId ?? blockName,
      parentBlockInstanceId: parentIdentity?.parentBlockInstanceId,
      phase: parentIdentity?.phase ?? "main",
    },
    ts: Date.now(),
    ownedBy: parentIdentity?.ownedBy,
    taskId: parentIdentity?.taskId,
    ...(attribution.itemVisibility !== undefined ? { itemVisibility: attribution.itemVisibility } : {}),
    ...(attribution.agentName !== undefined ? { agentName: attribution.agentName } : {}),
    ...(attribution.model !== undefined ? { model: attribution.model } : {}),
    ...(attribution.cached !== undefined
      ? {
          cached: true,
          cacheAgeMs: attribution.cached.ageMs,
          ...(attribution.cached.sourceTask !== undefined
            ? { sourceTask: attribution.cached.sourceTask }
            : {}),
        }
      : {}),
    blockName,
    output: undefined,
    toolCall: {
      callId: attribution.callId,
      name: blockName,
      // Record the adapter's disambiguated alias when the owned loop supplied
      // it (FIX-814); the legacy `.asTool()` path leaves it absent and falls
      // back to the sanitized block name, preserving prior behavior.
      alias: attribution.alias ?? sanitizeToolName(blockName),
      arguments: typeof args === "string" ? args : JSON.stringify(args),
      generatorBlock: attribution.generatorBlock,
      ...(attribution.stepNumber !== undefined ? { stepNumber: attribution.stepNumber } : {}),
    },
  };

  await ctx.response.emit({ type: "item.added", item });

  try {
    const output = await runInner(ctx, itemId);
    // Apply the tool's `mapModelOutput` ONCE, at settle, and persist the mapped
    // value so resume never recomputes the mapper (FIX-814). It is recorded
    // ONLY when a mapper is declared — its presence means "a mapper produced
    // this," which lets resume reproduce the live content-vs-text envelope
    // exactly (`toolResultOutputForModel(output, mappedText)`); when absent,
    // readers fall back to `output`.
    let modelOutput: unknown;
    if (attribution.mapModelOutput !== undefined) {
      try {
        modelOutput = await attribution.mapModelOutput(output);
      } catch (mapError) {
        throw new ToolModelOutputMapError(blockName, mapError);
      }
    }
    item.status = "completed";
    item.output = output;
    if (modelOutput !== undefined) item.modelOutput = modelOutput;
    await ctx.response.emit({
      type: "item.updated",
      itemId,
      patch: { status: "completed", output, ...(modelOutput !== undefined ? { modelOutput } : {}) },
    });
    await ctx.response.emit({ type: "item.done", item });
    return output;
  } catch (error) {
    const err = toError(error) as Error & {
      code?: string;
      details?: Record<string, unknown>;
      cause?: unknown;
    };
    item.status = "failed";
    item.output = undefined;
    const details = errorDetailsWithCause(err);
    // Discriminate a suspension-origin failure from an ordinary tool error
    // (FIX-814). A tool that called `ctx.suspend()` (the winning gate, or a
    // losing concurrent suspension) propagates a `SuspensionError` /
    // `SuspensionRejectedError` through here; stamping `code: "SUSPENSION"`
    // lets resume reconstruction re-enter its gate instead of replaying it to
    // the model as a genuine failure. Overrides any incidental `err.code`.
    const isSuspension =
      error instanceof SuspensionError || error instanceof SuspensionRejectedError;
    item.error = {
      message: err.message,
      ...(isSuspension ? { code: "SUSPENSION" } : err.code ? { code: err.code } : {}),
      ...(details ? { details } : {}),
    };
    await ctx.response.emit({
      type: "item.updated",
      itemId,
      patch: { status: "failed", output: undefined, error: item.error },
    });
    await ctx.response.emit({ type: "item.done", item });
    throw err;
  }
}
