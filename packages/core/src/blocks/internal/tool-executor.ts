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
  InternalBlockContext,
} from "../../types/block";
import type { ItemVisibility } from "../../items/types";
import type { ToolsConfig } from "../../types/flow";
import type { GeneratorTool } from "../generator";
import { toError } from "./utils";
import { withDeadline } from "../../helpers/with-timeout";
import { mergeRetryPolicy, runWithRetryPolicy } from "../../helpers/retry-policy";
import { emitToolOutputAround, ToolModelOutputMapError } from "./emit-tool-output";
import { runRecordingModelResult } from "./record-model-result";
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
  /** The generator's own `flowTools`, which win key by key over the flow's `tools.defaults`. */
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
   * The tool's `mapModelOutput` mapper, when declared. Applied once per call,
   * as it settles: the text is recorded as `tool_output.modelOutput` and
   * returned as {@link ToolResult.modelText}.
   */
  mapModelOutput?: (output: unknown, ctx: BlockContext) => string | Promise<string>;
  // FIX-2174.
  /**
   * The calling generator's run, marked once this tool starts: an overflow
   * after it must not answer again, or the tool would run twice. Set on the
   * SDK-owned loop, where the generator sees no step boundary.
   */
  progress?: { pastFirstCall: boolean };
}

/** What a tool call settles with: its output, and what its `mapModelOutput` made of it for the model. */
export interface ToolResult {
  output: unknown;
  modelText?: string;
}

/**
 * Build an execute closure for a single tool. The closure handles
 * cache, retry, status-guard, a scope and deadline per attempt, and the
 * `tool_output` envelope — the full decorator stack that
 * `compileToolsWithExecute` used to own inline.
 */
export function buildToolExecutor(
  tool: GeneratorTool,
  config: ToolExecutorConfig,
  ctx: BlockContext,
): (args: unknown, options?: { toolCallId?: string; stepNumber?: number }) => Promise<ToolResult> {
  const { flowTools, generatorBlockName, itemVisibility, agentName, statusGuard } = config;
  const { timeoutMs, retry } = { ...(ctx as InternalBlockContext)._flowToolDefaults, ...flowTools?.defaults };
  const retryPolicy = mergeRetryPolicy(retry, undefined);

  return async (args: unknown, options?: { toolCallId?: string; stepNumber?: number }) => {
    let modelText: string | undefined;
    const mapModelOutput = config.mapModelOutput === undefined
      ? undefined
      : async (output: unknown) => (modelText = await config.mapModelOutput!(output, ctx));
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
        mapModelOutput,
      );
      if (cacheResult.kind === "hit") return { output: cacheResult.output, modelText };
      if (cacheResult.kind === "in-flight") {
        const output = await cacheResult.promise;
        // The call this one joined can be another generator's, whose copy of the tool maps differently.
        await mapModelOutput?.(output).catch((error: unknown) => {
          throw new ToolModelOutputMapError(tool.name, error);
        });
        return { output, modelText };
      }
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

    /**
     * One attempt, in its own execution scope. The scope's `ctx.signal` is the
     * attempt's: the request's signal joined with the tool limit, so the limit
     * aborts this attempt and nothing else. Only `signalOverride` is passed, so
     * background work the tool starts (`.sideChain()`) keeps the request's own
     * background signal, which a person's stop aborts and a limit does not.
     */
    const runAttempt = (
      attemptIndex: number,
      prepare: ((scopedCtx: BlockContext) => void) | undefined,
    ): Promise<unknown> => {
      // The status guard is taken inside the scope and released when the
      // caller is done with the attempt, so an attempt that ignores its
      // signal and never settles can't leave the status line held.
      let release: (() => void) | undefined;
      // Set once the caller is done with the attempt. A scope can wait before
      // it runs the work (a stateful tool's container item), so a limit or a
      // stop can settle first; an attempt that starts after that takes no guard.
      let settled = false;
      const attempt = (scopedCtx: BlockContext): Promise<unknown> => {
        if (settled) return Promise.reject(scopedCtx.signal?.reason ?? new Error(`tool "${tool.name}" was abandoned`));
        if (config.progress !== undefined) config.progress.pastFirstCall = true;
        prepare?.(scopedCtx);
        if (statusGuard.active === 0) {
          statusGuard.saved = scopedCtx._peekStatus?.() ?? "";
        }
        statusGuard.active++;
        release = () => {
          release = undefined;
          statusGuard.active--;
          if (statusGuard.active === 0) {
            scopedCtx.emit.status(statusGuard.saved);
          }
        };
        scopedCtx.emit.status(`Using ${tool.name}…`);
        // The scope also ends when its signal aborts, so the engine records the
        // attempt as failed and closes its trace row even when the tool ignores
        // the signal and never settles.
        return untilSignalEnds(runRecordingModelResult(tool, args, scopedCtx), scopedCtx.signal);
      };
      return withDeadline(
        (signal) => withScope(attemptIndex, signal, attempt),
        { signal: ctx.signal, timeoutMs, label: `tool "${tool.name}"` },
      ).finally(() => {
        settled = true;
        release?.();
      });
    };

    /** Every attempt of the call under the retry policy, which keeps the call's own signal. */
    const runAttempts = async (prepare?: (scopedCtx: BlockContext) => void): Promise<unknown> => {
      const debugTools = typeof process !== "undefined" && process.env?.FSDEV_DEBUG_TOOLS === "1";
      const toolStartedAt = debugTools ? Date.now() : 0;
      if (debugTools) {
        // eslint-disable-next-line no-console
        console.error(`[fsd-tool] start ${tool.name} callId=${options?.toolCallId ?? "-"}`);
      }
      let attempts = 0;
      try {
        const output = await runWithRetryPolicy(
          () => runAttempt(attempts++, prepare),
          retryPolicy,
          { signal: ctx.signal },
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
        throw toError(err);
      }
    };

    const withScope = (
      attemptIndex: number,
      signal: AbortSignal | undefined,
      run: (scopedCtx: BlockContext) => Promise<unknown>,
    ): Promise<unknown> => {
      const ownSignal = signal !== undefined && signal !== ctx.signal ? signal : undefined;
      if (ctx._withExecutionScope === undefined) return run(ownSignal === undefined ? ctx : { ...ctx, signal: ownSignal });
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
      const instanceId = buildBlockInstanceId(ctx.request.identity.id, toolPath, attemptIndex);
      return ctx._withExecutionScope(
        // FIX-914: a tool that declares its own `stateSchema` gets a
        // container too (a tool's own `ctx.self` resets per call — fresh
        // scope node each invocation — so its valuable path is `ctx.parent`
        // reaching back to the generator that owns it).
        { name: tool.name, kind: tool.kind, instanceId, path: toolPath, input: args, stateSchema: tool.config.stateSchema },
        run,
        ownSignal,
      );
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
      return { output: await runAndRecord(() => runAttempts()) };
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
      mapModelOutput,
    };
    const output = await runAndRecord(() =>
      emitToolOutputAround(tool, ctx, args, attribution, (_outerCtx, toolOutputId) =>
        runAttempts((scopedCtx) => {
          (scopedCtx as { _blockOutputHint?: { kind: "ref"; sourceItemId: string } })
            ._blockOutputHint = { kind: "ref", sourceItemId: toolOutputId };
        }),
      ),
    );
    return { output, modelText };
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
  mapModelOutput: ((output: unknown) => Promise<string>) | undefined,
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
        mapModelOutput,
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

/** `work`, or a rejection with the signal's reason once `signal` aborts, whichever comes first. */
function untilSignalEnds<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work;
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      // The work still settles later; observe it so its rejection is not unhandled.
      work.catch(() => undefined);
      reject(signal.reason);
      return;
    }
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}
