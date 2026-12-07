/**
 * Per-tool execute-closure factory for the generator block. Owns the
 * decorator stack that wraps every tool invocation: cache lookup, retry,
 * status-guard, execution-scope, and the
 * `tool_output` envelope. Extracted from `compileToolsWithExecute` so
 * each concern is testable without a live AI SDK model.
 */
import type {
  BlockCacheableConfig,
  BlockContext,
} from "../../types/block";
import { asRuntime } from "../../types/block";
import type { ItemVisibility } from "../../items/types";
import type { ToolsConfig } from "../../types/flow";
import type { GeneratorTool } from "../generator";
import { toError } from "./utils";
import { withTimeout } from "../../helpers/with-timeout";
import { mergeRetryPolicy, runWithRetryPolicy } from "../../helpers/retry-policy";
import { emitToolOutputAround } from "./emit-tool-output";
import { runEvaluatorCapturingModelResult } from "./evaluator-model-result";
import {
  buildCacheKey,
  getInFlightMap,
  isFresh,
  normalizeCacheable,
  resolveCacheSourceTask,
  resolveToolCacheStore,
  writeToolObservation,
  type ToolCacheStore,
} from "./cache-tool-call";
import {
  blockPathTool,
  buildBlockInstanceId,
  extendBlockPath,
  ROOT_BLOCK_PATH,
} from "./block-instance-id";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";

export interface ToolExecutorConfig {
  flowTools: ToolsConfig | undefined;
  generatorBlockName: string;
  itemVisibility: ItemVisibility | undefined;
  agentName: string | undefined;
  statusGuard: { active: number; saved: string };
  // FIX-814.
  /**
   * The model-facing disambiguated alias this tool was compiled under.
   * Recorded on the emitted `tool_output.toolCall.alias`. Absent on
   * legacy call sites, where alias falls back to the sanitized block name.
   */
  alias?: string;
  // FIX-814.
  /**
   * The tool's `mapModelOutput` mapper, when declared. Applied once
   * at settle time to compute the persisted `tool_output.modelOutput`.
   */
  mapModelOutput?: (output: unknown, ctx: BlockContext) => unknown | Promise<unknown>;
}

/**
 * Build an execute closure for a single tool. The closure handles
 * cache, retry, status-guard, execution-scope, and the
 * `tool_output` envelope — the full decorator stack that
 * `compileToolsWithExecute` used to own inline.
 */
export function buildToolExecutor(
  tool: GeneratorTool,
  config: ToolExecutorConfig,
  ctx: BlockContext,
): (args: unknown, options?: { toolCallId?: string; stepNumber?: number }) => Promise<unknown> {
  const { flowTools, generatorBlockName, itemVisibility, agentName, statusGuard } = config;
  const timeoutMs = flowTools?.defaults?.timeoutMs;
  const retryPolicy = mergeRetryPolicy(flowTools?.defaults?.retry, undefined);

  return async (args: unknown, options?: { toolCallId?: string; stepNumber?: number }) => {
    const cacheable = tool.config.cacheable;
    let cacheMiss: { key: string; cfg: BlockCacheableConfig; store: ToolCacheStore } | undefined;
    if (cacheable !== undefined) {
      const cacheResult = await tryServeFromCache(
        tool,
        args,
        ctx,
        generatorBlockName,
        itemVisibility,
        agentName,
        options?.toolCallId,
        config.alias,
        config.mapModelOutput,
      );
      if (cacheResult.kind === "hit") return cacheResult.output;
      if (cacheResult.kind === "in-flight") return cacheResult.promise;
      if (
        cacheResult.kind === "miss" &&
        cacheResult.key !== undefined &&
        cacheResult.cfg !== undefined &&
        cacheResult.store !== undefined
      ) {
        cacheMiss = {
          key: cacheResult.key,
          cfg: cacheResult.cfg,
          store: cacheResult.store,
        };
      }
    }

    const callTool = async (scopedCtx: BlockContext): Promise<unknown> => {
      if (statusGuard.active === 0) {
        statusGuard.saved = scopedCtx._peekStatus?.() ?? "";
      }
      statusGuard.active++;
      scopedCtx.emit.status(`Using ${tool.name}…`);
      const debugTools = typeof process !== "undefined" && process.env?.FSDEV_DEBUG_TOOLS === "1";
      const toolStartedAt = debugTools ? Date.now() : 0;
      if (debugTools) {
        // eslint-disable-next-line no-console
        console.error(`[fsd-tool] start ${tool.name} callId=${options?.toolCallId ?? "-"}`);
      }
      try {
        // An evaluator tool reports its usage and model identity onto its
        // own trace row. Only inside an execution scope: without one,
        // `scopedCtx` is the generator's own ctx and there is no row.
        const runTool = (): Promise<unknown> =>
          tool.kind === "evaluator" && scopedCtx !== ctx
            ? runEvaluatorCapturingModelResult(scopedCtx, (execCtx) =>
                Promise.resolve(asRuntime(tool).run(args, execCtx)),
              )
            : Promise.resolve(asRuntime(tool).run(args, scopedCtx));
        const output = await runWithRetryPolicy(
          () => withTimeout(runTool(), timeoutMs, `tool:${tool.name}`),
          retryPolicy,
          { signal: scopedCtx.signal },
        );
        if (debugTools) {
          // eslint-disable-next-line no-console
          console.error(`[fsd-tool] done  ${tool.name} callId=${options?.toolCallId ?? "-"} dur=${Date.now() - toolStartedAt}ms`);
        }
        return output;
      } catch (err) {
        if (debugTools) {
          const msg = errorText(err);
          // eslint-disable-next-line no-console
          console.error(`[fsd-tool] fail  ${tool.name} callId=${options?.toolCallId ?? "-"} dur=${Date.now() - toolStartedAt}ms err=${msg}`);
        }
        throw err;
      } finally {
        statusGuard.active--;
        if (statusGuard.active === 0) {
          scopedCtx.emit.status(statusGuard.saved);
        }
      }
    };

    const withScope = (run: (scopedCtx: BlockContext) => Promise<unknown>): Promise<unknown> => {
      if (ctx._withExecutionScope === undefined) return run(ctx);
      const parentPath = ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
      // Fold the model step index into the path disambiguator so a provider
      // that reuses a tool-call id across two different steps of the same
      // owned loop can't collide on one logical path (FIX-814). The embedded
      // `:` is escaped by `blockPathTool`. Legacy call sites (no `stepNumber`)
      // keep the bare `callId` disambiguator, unchanged.
      const disambiguator =
        options?.stepNumber !== undefined
          ? `${options.stepNumber}:${options?.toolCallId ?? "0"}`
          : (options?.toolCallId ?? "0");
      const toolPath = extendBlockPath(parentPath, blockPathTool(tool.name, disambiguator));
      const instanceId = buildBlockInstanceId(ctx.request.identity.id, toolPath, 0);
      return ctx._withExecutionScope(
        // FIX-914: a tool that declares its own `stateSchema` gets a
        // container too (a tool's own `ctx.self` resets per call — fresh
        // scope node each invocation — so its valuable path is `ctx.parent`
        // reaching back to the generator that owns it).
        { name: tool.name, kind: tool.kind, instanceId, path: toolPath, input: args, stateSchema: tool.config.stateSchema },
        run,
      );
    };

    const callToolNormalized = async (scopedCtx: BlockContext): Promise<unknown> => {
      try {
        return await callTool(scopedCtx);
      } catch (error) {
        throw toError(error);
      }
    };

    const runAndRecord = async (runOnce: () => Promise<unknown>): Promise<unknown> => {
      const inFlightMap = cacheMiss !== undefined ? getInFlightMap(ctx) : undefined;
      const execute = runOnce();
      if (inFlightMap !== undefined && cacheMiss !== undefined) {
        inFlightMap.set(cacheMiss.key, execute);
      }
      try {
        const output = await execute;
        if (cacheMiss !== undefined) {
          maybeWriteCache(tool, args, output, ctx, cacheMiss);
        }
        writeToolObservation(ctx, {
          toolName: tool.name,
          args,
          result: output,
          cached: false,
        });
        return output;
      } catch (err) {
        writeToolObservation(ctx, {
          toolName: tool.name,
          args,
          error: errorText(err),
          cached: false,
        });
        throw err;
      } finally {
        if (inFlightMap !== undefined && cacheMiss !== undefined) {
          inFlightMap.delete(cacheMiss.key);
        }
      }
    };

    if (options?.toolCallId === undefined) {
      return await runAndRecord(() => withScope(callToolNormalized));
    }
    const attribution = {
      callId: options.toolCallId,
      generatorBlock: generatorBlockName,
      itemVisibility,
      agentName,
      model: ctx._currentModelIdentity,
      // Persist the model step index alongside the call id (owned loop only) so
      // resume replay and canonical collapse disambiguate a provider call id
      // reused across steps — mirroring the step-folded tool path (FIX-814).
      ...(options.stepNumber !== undefined ? { stepNumber: options.stepNumber } : {}),
      ...(config.alias !== undefined ? { alias: config.alias } : {}),
      ...(config.mapModelOutput !== undefined
        ? { mapModelOutput: (output: unknown) => config.mapModelOutput!(output, ctx) }
        : {}),
    };
    return await runAndRecord(() =>
      emitToolOutputAround(tool, ctx, args, attribution, (_outerCtx, toolOutputId) =>
        withScope((scopedCtx) => {
          (scopedCtx as { _blockOutputHint?: { kind: "ref"; sourceItemId: string } })
            ._blockOutputHint = { kind: "ref", sourceItemId: toolOutputId };
          return callToolNormalized(scopedCtx);
        }),
      ),
    );
  };
}

// ---------------------------------------------------------------------------
// Cache helpers
// ---------------------------------------------------------------------------

async function tryServeFromCache(
  tool: GeneratorTool,
  args: unknown,
  ctx: BlockContext,
  generatorBlockName: string,
  itemVisibility: ItemVisibility | undefined,
  agentName: string | undefined,
  toolCallId: string | undefined,
  alias: string | undefined,
  mapModelOutput: ((output: unknown, ctx: BlockContext) => unknown | Promise<unknown>) | undefined,
): Promise<
  | { kind: "hit"; output: unknown }
  | { kind: "in-flight"; promise: Promise<unknown> }
  | { kind: "miss"; key?: string; cfg?: BlockCacheableConfig; store?: ToolCacheStore }
> {
  const cacheable = tool.config.cacheable;
  if (cacheable === undefined) return { kind: "miss" };
  const store = resolveToolCacheStore(ctx);
  if (store === undefined) return { kind: "miss" };

  const cfg = normalizeCacheable(cacheable);
  let key: string;
  try {
    key = buildCacheKey(tool.name, args, ctx, cfg, store);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn((err as Error).message);
    return { kind: "miss" };
  }

  const inFlightMap = getInFlightMap(ctx);
  const inFlight = inFlightMap.get(key);
  if (inFlight !== undefined) return { kind: "in-flight", promise: inFlight };

  const entry = store.get(key);
  if (entry !== undefined && isFresh(entry, cfg, store)) {
    const ageMs = Date.now() - entry.storedAt;

    if (toolCallId !== undefined) {
      const attribution = {
        callId: toolCallId,
        generatorBlock: generatorBlockName,
        itemVisibility,
        agentName,
        model: ctx._currentModelIdentity,
        ...(alias !== undefined ? { alias } : {}),
        ...(mapModelOutput !== undefined
          ? { mapModelOutput: (output: unknown) => mapModelOutput(output, ctx) }
          : {}),
        cached: {
          ageMs,
          ...(entry.sourceTask !== undefined ? { sourceTask: entry.sourceTask } : {}),
        },
      };
      await emitToolOutputAround(
        tool,
        ctx,
        args,
        attribution,
        async () => entry.output,
      );
    }

    writeToolObservation(ctx, {
      toolName: tool.name,
      args,
      result: entry.output,
      cached: true,
    });

    return { kind: "hit", output: entry.output };
  }

  return { kind: "miss", key, cfg, store };
}

function maybeWriteCache(
  tool: GeneratorTool,
  args: unknown,
  output: unknown,
  ctx: BlockContext,
  miss: { key: string; cfg: BlockCacheableConfig; store: ToolCacheStore },
): void {
  const ttl = miss.cfg.ttl ?? miss.store.defaultTtl;
  const sourceTask = resolveCacheSourceTask(ctx);
  miss.store.set(miss.key, {
    output,
    storedAt: Date.now(),
    ...(ttl !== undefined ? { ttl } : {}),
    toolName: tool.name,
    ...(sourceTask !== undefined ? { sourceTask } : {}),
  });
}

// BP-034.
/** The tool observers a `tools` config used to take. */
const REMOVED_TOOL_OBSERVERS = ["onToolStarted", "onToolCompleted", "onToolErrored"] as const; // retired-name-refusal: the names it refuses

/**
 * Refuse a removed tool observer by name. A `tools` config written for one
 * would otherwise build cleanly and its observer would never run. `where` names the config that
 * carried it, e.g. `Flow "support"`.
 */
export function rejectToolObservers(tools: unknown, where: string, field: string): void {
  if (typeof tools !== "object" || tools === null) return;
  for (const key of REMOVED_TOOL_OBSERVERS) {
    if (Object.hasOwn(tools, key)) {
      throw new Error(
        `${where} sets "${field}.${key}", which was removed. ` +
          `Run that work in the tool block itself, or declare a point on the tool block and fill it through that block's own "hooks".`
      );
    }
  }
}
