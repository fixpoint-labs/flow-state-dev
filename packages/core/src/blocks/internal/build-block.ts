import { z, type ZodTypeAny } from "zod";
import type {
  AsToolOpts,
  BlockAsOptions,
  BlockConfig,
  BlockContext,
  BlockDefinition,
  BlockKind,
  BlockRuntime,
  ConnectorFn,
  DeclaredResources,
  RescueHandlerSpec
} from "../../types/block";
import { asRuntime } from "../../types/block";
import type { DefinedResource } from "../../types/resource";
import type { DefinedResourceCollection } from "../../types/resource-collection";
import type { JsonObject } from "../../schema/common";
import type { CapabilityRef } from "../../capability/types";
import type { DispatchAddress } from "../../types/dispatch";
import { capabilityHookFills, getBaseCapability } from "../../capability/merge";
import { matchesRescueHandler, toError } from "./utils";
import { emitToolOutputAround } from "./emit-tool-output";
import { SuspensionError } from "../../errors/suspension-error";
import { fillBlocksOf, rescueBlocksOf, type HookDeclaration } from "../../hooks/define-hook";
import { blockPathHook, boundHook } from "../../hooks/raise";
import { BLOCK_COMPLETED, BLOCK_ERRORED, refuseRetiredBlockFields } from "../../hooks/lifecycle";
import { filledPointsOf } from "../../hooks/resolve";
import { extendBlockPath, ROOT_BLOCK_PATH } from "./block-instance-id";

// FIX-435.
/**
 * Extract resource declarations from a block config into a `DeclaredResources`
 * metadata object. Returns `undefined` when no resources are declared.
 *
 * The flat `resources` field is the canonical source; each
 * resource's intrinsic `scope` is what routes it to a storage layer at
 * registry-construction time.
 */
export function extractDeclaredResources(config: {
  resources?: Record<string, DefinedResource | DefinedResourceCollection<JsonObject>>;
}): DeclaredResources | undefined {
  if (config.resources === undefined || Object.keys(config.resources).length === 0) {
    return undefined;
  }
  return { ...config.resources };
}

// FIX-688; FIX-1052, FIX-1051.
/**
 * Merge two flat `DeclaredResources` objects. Same accessor key + same
 * `defineResource()` reference deduplicates; same accessor key with a
 * different reference is a build-time error.
 *
 * Effective-storage-key collisions (different accessor keys pointing at the
 * same `(scope, ref, flowIsolation)`) are detected at flow-build time, not
 * here — this layer only merges the bubble-up sets.
 *
 * **Never writes to either argument, and never returns one — the result is
 * always a fresh object.** Builders hand this function sets a block has already
 * published, and some pass ONE reference as both a block's own set and its
 * bubble-up accumulator (a sequencer's capability resources, a leaf's
 * `resources`). Merging in place therefore rewrote the published
 * `ownDeclaredResources` that the block-dispatch prefetch hook reads. Copying is what lets callers keep sharing that reference.
 */
export function mergeDeclaredResources(
  target: DeclaredResources | undefined,
  source: DeclaredResources | undefined
): DeclaredResources | undefined {
  if (source === undefined) return target === undefined ? undefined : { ...target };
  if (target === undefined) return { ...source };

  const merged = { ...target };
  for (const [name, resource] of Object.entries(source)) {
    const existing = merged[name];
    if (existing === undefined) {
      merged[name] = resource;
      continue;
    }
    if (existing === resource) continue;
    throw new Error(
      `Resource conflict: "${name}" is declared with different defineResource() references. Use the same reference across blocks, or pick distinct accessor keys.`
    );
  }

  return merged;
}

type ExecuteFn<
  TInputSchema extends ZodTypeAny,
  TOutputSchema extends ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
> = (
  input: TInput,
  ctx: BlockContext,
  /**
   * The definition that is running. A builder reads its own name here, never
   * from its construction-time config: a `.as()` copy shares the original's
   * execute, and only this argument tells the two apart.
   */
  self: BlockDefinition<any, any>
) => Promise<TOutput> | TOutput;

export type BuildBlockOptions<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
> = {
  kind: BlockKind;
  config: BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput>;
  execute?: ExecuteFn<TInputSchema, TOutputSchema, TInput, TOutput>;
  declaredResources?: DeclaredResources;
  // FIX-688.
  /**
   * This block's OWN declared resources — its own `resources` config plus its
   * own capability-injected resources, EXCLUDING resources that bubble up from
   * descendant/child blocks. For leaf blocks (handler/generator) this equals
   * `declaredResources`. For composites (sequencer/router) it is the strict
   * subset the block itself contributes. Used by the block-dispatch prefetch
   * hook to load just this block's declarations.
   */
  ownDeclaredResources?: DeclaredResources;
  /** Resolved capabilities from `uses`, stored for ctx.cap construction at runtime. */
  resolvedCapabilities?: CapabilityRef[];
  /**
   * Every block this block statically composes — a sequencer's step children
   * and chain-level rescue handlers, a router's routes, the block `asTool`
   * wraps. Rescue handlers installed via `config.rescue` are folded in here
   * automatically and must NOT be passed again.
   *
   * Retained on the definition so the graph is walkable at flow-definition
   * time — `defineFlow` walks it to find every dispatcher the flow can reach.
   */
  childBlocks?: readonly BlockDefinition<any, any>[];
  /** The points this block declares. See `BlockDefinition.declaredHooks`. */
  declaredHooks?: readonly HookDeclaration[];
  /** The block whose fills this one raises with. See `BlockDefinition.hookOwner`. */
  hookOwner?: BlockDefinition<any, any>;
  /**
   * `execute` raises `blockCompleted` itself, on the authored output, so the
   * run does not raise it again on the mapped one (`.connectOutput()`).
   */
  completedRaisedByExecute?: boolean;
  /**
   * A transparent wrapper (`.asTool()`): it forwards its inner block's
   * capabilities and resources, but installs none of their fills. The inner
   * block raises its own points with them.
   */
  transparent?: boolean;
  /**
   * A generator's authored static `tools` array. See
   * `BlockDefinition.staticTools`.
   */
  staticTools?: readonly BlockDefinition<any, any>[];
  /**
   * The address this block dispatches to, when it is a dispatcher. Stamped on
   * the built definition by `markDispatcher`; every rebuild path forwards
   * `definition.dispatch` so a `connectInput` or `.rescue()` on a dispatcher
   * hands back a dispatcher.
   */
  dispatch?: DispatchAddress;
  /**
   * Mapper installed via `BlockDefinition.mapModelOutput`. Carried on the
   * runtime view; the generator tool bridge reads it via `asRuntime(tool)`
   * and forwards it to the AI SDK as `toModelOutput`.
   */
  modelOutputMapper?: (output: TOutput, ctx: BlockContext) => string | Promise<string>;
};

function validateSchema<TValue>(
  schema: ZodTypeAny | undefined,
  value: unknown,
  kind: "input" | "output",
  blockName: string
): TValue {
  if (schema === undefined) {
    return value as TValue;
  }

  const result = schema.safeParse(value);
  if (result.success) {
    return result.data as TValue;
  }

  const issue = result.error.issues[0];
  const issuePath = issue === undefined ? "" : issue.path.join(".");
  const issueMessage = issue === undefined ? "schema validation failed" : issue.message;
  const pathSuffix = issuePath.length > 0 ? ` at "${issuePath}"` : "";
  throw new Error(`Block "${blockName}" ${kind} validation failed${pathSuffix}: ${issueMessage}`);
}

/**
 * Stamp an informational output schema on a built block, without making the
 * block validate against it. A sequencer reports the output type of its last
 * step this way, so consumers (`parallel`, `forEach`, devtools) see the real
 * type while the chain's own steps do the validating. `.as()` re-applies the
 * stamp to its copy, which a plain rebuild from the config would drop.
 *
 * @internal
 */
export function stampInformationalOutputSchema(block: BlockDefinition<any, any>, schema: ZodTypeAny): void {
  (block as { outputSchema: ZodTypeAny }).outputSchema = schema;
  (block as { config: BlockConfig }).config = { ...block.config, outputSchema: schema };
}

/**
 * Raise one of a block's own lifecycle points, as `definition`, with its fills
 * as children at `<block path>/hook[<point>][0]`. Raised only when a source the
 * fill resolver reads fills the point (the block's own config, or a capability
 * its `uses` lists): a block with none raises nothing, so a block no build walk
 * saw (a tool a function returns at run time) runs as it did, and one with
 * fills the walk never reached is refused by the runner. A context with no
 * runner (a unit harness) resolved no fills, so nothing runs.
 */
async function raiseBlockPoint(
  ctx: BlockContext,
  definition: BlockDefinition<any, any>,
  declaration: HookDeclaration,
  value: unknown
): Promise<void> {
  if (ctx._runHook === undefined) return;
  if (!definition.filledPoints?.has(declaration.hook.name)) return;
  const base = ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH;
  const path = extendBlockPath(base, blockPathHook(declaration.hook.name, 0));
  await ctx._runHook(definition, declaration, value, path);
}

export function buildBlock<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
>(options: BuildBlockOptions<TInputSchema, TOutputSchema>): BlockRuntime<TInputSchema, TOutputSchema, TInput, TOutput> {
  const { kind, config } = options;
  // An author's `config.execute` is called with `(input, ctx)` only; the third
  // argument, the running definition, is for a builder's own execute.
  const authoredExecute = config.execute;
  const internalExecute: ExecuteFn<TInputSchema, TOutputSchema, TInput, TOutput> | undefined =
    options.execute ??
    (authoredExecute === undefined ? undefined : (input, ctx) => authoredExecute(input, ctx));

  if (typeof config.name !== "string" || config.name.trim().length === 0) {
    throw new Error(`Cannot build "${kind}" block without a non-empty "name"`);
  }

  if (internalExecute === undefined) {
    throw new Error(`Cannot build "${config.name}" (${kind}) without an execute function`);
  }
  // The old lifecycle callbacks, refused by name: a block's lifecycle points
  // are hooks now, filled from `hooks` with blocks.
  refuseRetiredBlockFields(config.name, config);

  const resolvedInputSchema = (config.inputSchema ?? z.any()) as TInputSchema;
  const resolvedOutputSchema = (config.outputSchema ?? z.any()) as TOutputSchema;

  const runtimeConfig: BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput> = {
    ...config,
    inputSchema: resolvedInputSchema,
    outputSchema: resolvedOutputSchema
  };

  // Store resolved capabilities for ctx.cap construction at runtime.
  if (options.resolvedCapabilities && options.resolvedCapabilities.length > 0) {
    (runtimeConfig as any).__resolvedCapabilities = options.resolvedCapabilities;
  }

  const transient = config.transient === true;

  // Every block this one statically composes. Rescue handlers are children like
  // any other — a board reachable only on the failure path is still a board the
  // flow has to route to — and they are folded in HERE, from the currently
  // installed `config.rescue`, rather than by the caller. That is what makes
  // `.rescue([a]).rescue([b])` correct: the rebuild hands over the same
  // non-rescue children and the new config, and `a` simply is not among the
  // handlers any more, so nothing has to remember to remove it.
  //
  // Hook fills are folded in the same way, from `config.hooks`: a fill runs as
  // a real block in the request, so the flow walks it like any child and its
  // resources install.
  // A capability's preset fills are children too, read once here from the
  // block's resolved capabilities; the fill resolver reads the same list.
  const capabilityHooks = options.transparent === true ? [] : capabilityHookFills(options.resolvedCapabilities ?? []);
  // The points a source fills, read on every block completion and error.
  const filledPoints = filledPointsOf(config.hooks, capabilityHooks);
  const childBlocks: readonly BlockDefinition<any, any>[] = [
    ...(options.childBlocks ?? []),
    ...(config.rescue ?? []).map((handler) => handler.block),
    ...fillBlocksOf(config.hooks),
    ...capabilityHooks.flatMap((entry) => fillBlocksOf(entry.hooks)),
    // A declaration's own rescue handlers run as real blocks too.
    ...rescueBlocksOf(options.declaredHooks)
  ];

  /**
   * Rebuild this block with `overrides`, carrying everything else across.
   *
   * Every rebuild (`.connectInput`, `.mapModelOutput`, `.rescue`,
   * `.connectOutput`, `.as`) goes through here and states only what it
   * changes, so the forwarded set is written once. The resources and the
   * dispatch address are read off `definition`, never `options`:
   * `markDispatcher` stamps the finished block, so the construction-time
   * `options` value predates the stamp, and rebuilding from it would hand back
   * a block that has silently stopped being a dispatcher.
   */
  const rebuild = (
    overrides: Partial<BuildBlockOptions<any, any, any, any>>
  ): BlockRuntime<any, any, any, any> =>
    buildBlock<any, any, any, any>({
      kind,
      config: runtimeConfig,
      execute: internalExecute,
      declaredResources: definition.declaredResources,
      ownDeclaredResources: definition.ownDeclaredResources,
      resolvedCapabilities: options.resolvedCapabilities,
      childBlocks: options.childBlocks,
      declaredHooks: options.declaredHooks,
      // An adapted copy raises with its original's fills.
      hookOwner: definition.hookOwner ?? definition,
      completedRaisedByExecute: options.completedRaisedByExecute,
      transparent: options.transparent,
      staticTools: options.staticTools,
      dispatch: definition.dispatch,
      modelOutputMapper: options.modelOutputMapper,
      ...overrides
    });

  const definition: BlockRuntime<TInputSchema, TOutputSchema, TInput, TOutput> = {
    kind,
    name: runtimeConfig.name,
    description: runtimeConfig.description,
    transient,
    inputSchema: resolvedInputSchema,
    outputSchema: resolvedOutputSchema,
    config: runtimeConfig,
    declaredResources: options.declaredResources,
    ownDeclaredResources: options.ownDeclaredResources,
    childBlocks,
    ...(options.declaredHooks !== undefined && options.declaredHooks.length > 0
      ? { declaredHooks: options.declaredHooks }
      : {}),
    ...(capabilityHooks.length > 0 ? { capabilityHooks } : {}),
    ...(filledPoints.size > 0 ? { filledPoints } : {}),
    ...(options.hookOwner !== undefined ? { hookOwner: options.hookOwner } : {}),
    ...(options.staticTools !== undefined ? { staticTools: options.staticTools } : {}),
    ...(options.dispatch !== undefined ? { dispatch: options.dispatch } : {}),
    _modelOutputMapper: options.modelOutputMapper,
    async run(rawInput: TInput, ctx: BlockContext): Promise<TOutput> {
      // A handler's `ctx.hook` raises as THIS handler. Put back on the way
      // out, because a hand-built context is shared by every block that runs
      // in it. Any other kind keeps the engine's refusal: only a handler
      // raises with ctx.hook(); a sequencer uses .hook().
      const outerHook = ctx.hook;
      if (kind === "handler") ctx.hook = boundHook(ctx, definition);
      try {
        // FIX-688 Wave 3: load this block's OWN declared resources into the
        // per-scope cache before it runs, so single resources (eager or lazy)
        // read synchronously inside execute(). Lazy collections are skipped —
        // their async accessor fetches on demand. No-op when the runtime does
        // not provide the loader (mock/unit contexts).
        if (options.ownDeclaredResources !== undefined) {
          await ctx._loadDeclaredResources?.(options.ownDeclaredResources, {
            loadLazySingles: true
          });
        }

        // Build `ctx.cap.<name>` accessors for the capabilities THIS block
        // declares, so a block that lists `uses: [cap]` reaches its own
        // capability accessors regardless of nesting depth. Additive and
        // skip-by-name: accessors provided by an ancestor are inherited
        // untouched (the server's executeBlock builds the root block's set,
        // and parents pass their ctx down), and a block only constructs the
        // caps it adds. Without this, nested blocks — which run only through
        // this core path, never the server's executeBlock — would see an
        // empty ctx.cap even though they declared the capability.
        const blockCaps = options.resolvedCapabilities;
        if (blockCaps !== undefined && blockCaps.length > 0) {
          const capCtx = ctx as { cap?: Record<string, unknown> };
          const capObj = capCtx.cap ?? (capCtx.cap = {});
          for (const capRef of blockCaps) {
            const base = getBaseCapability(capRef);
            if (base.fns !== undefined && !(base.name in capObj)) {
              capObj[base.name] = base.fns(ctx);
            }
          }
        }

        // Fire the `added` phase trace hook before running connectInput. The
        // server constructs the in_progress block_trace item from this and
        // emits item.added — establishes the row that subsequent phases patch.
        const inputHint = ctx._blockInputHint;
        ctx._runtimeHooks?.onBlockTraceCapture?.(
          {
            phase: "added",
            data: {
              status: "in_progress",
              input: { source: inputHint ?? { kind: "inline", value: rawInput } },
              // Surface this block's own declared accessor keys so the server
              // can render declared-vs-loaded resource observability.
              declaredResources:
                options.ownDeclaredResources !== undefined
                  ? Object.keys(options.ownDeclaredResources)
                  : undefined,
              startedAt: Date.now()
            }
          },
          ctx
        );

        const connectedInput = runtimeConfig.connectInput
          ? await runtimeConfig.connectInput(rawInput, ctx)
          : rawInput;
        // Fire the `input` phase only when the connector actually transformed
        // the value — a no-op connector adds no information beyond the source
        // already captured at `added`.
        if (runtimeConfig.connectInput && connectedInput !== rawInput) {
          ctx._runtimeHooks?.onBlockTraceCapture?.(
            {
              phase: "input",
              data: {
                input: {
                  source: inputHint ?? { kind: "inline", value: rawInput },
                  connected: connectedInput
                }
              }
            },
            ctx
          );
        }
        const validatedInput = validateSchema<TInput>(runtimeConfig.inputSchema, connectedInput, "input", runtimeConfig.name);
        // Hand execute the definition `buildBlock` built — never the receiver
        // (`this`). A spread copy of a definition shares this closure, so it
        // reports the name it was built with, not the one it was spread over.
        const output = await internalExecute(validatedInput, ctx, definition);
        const validatedOutput = validateSchema<TOutput>(
          runtimeConfig.outputSchema,
          output,
          "output",
          runtimeConfig.name
        );

        // `blockCompleted`: a fill that throws fails this block, and
        // `blockErrored` then runs, as for any other throw from it.
        if (options.completedRaisedByExecute !== true) {
          await raiseBlockPoint(ctx, definition, BLOCK_COMPLETED, validatedOutput);
        }

        return validatedOutput;
      } catch (error) {
        const normalizedError = toError(error);
        // `blockErrored`, never for a suspension (as `.rescue()` skips one).
        // Its declaration reports a fill that throws, so the block's own
        // error stands.
        if (!(normalizedError instanceof SuspensionError)) {
          await raiseBlockPoint(ctx, definition, BLOCK_ERRORED, normalizedError);
        }

        // FIX-742: block-level rescue for the scope-less path — a block run
        // directly via `asRuntime(block).run(...)` (e.g. a unit harness). When a
        // server execution scope IS present, the throw propagates to core's
        // `executeBlock`, which runs the handler with a full child scope and
        // trace instead, so this branch deliberately defers to it. `SuspensionError`
        // is control flow and is never rescued; sequencers handle their own
        // chain-level rescue in the operation loop.
        if (
          ctx._withExecutionScope === undefined &&
          kind !== "sequencer" &&
          !(normalizedError instanceof SuspensionError) &&
          runtimeConfig.rescue !== undefined &&
          runtimeConfig.rescue.length > 0
        ) {
          for (const handler of runtimeConfig.rescue) {
            if (!matchesRescueHandler(normalizedError, handler)) {
              continue;
            }
            const recovered = (await asRuntime(handler.block).run(normalizedError, ctx)) as TOutput;
            ctx._didRescue = true;
            return recovered;
          }
        }

        throw normalizedError;
      } finally {
        if (kind === "handler") ctx.hook = outerHook;
      }
    },
    connectInput<TFrom>(mapper: ConnectorFn<TFrom, TInput>): BlockDefinition<ZodTypeAny, TOutputSchema> {
      // `connectInput` preserves `TOutputSchema`, so any installed
      // `mapModelOutput` mapper stays valid and rides the rebuild.
      return rebuild({
        config: { ...runtimeConfig, connectInput: mapper as unknown as ConnectorFn<unknown, unknown> }
      }) as BlockDefinition<ZodTypeAny, TOutputSchema>;
    },
    mapModelOutput(
      mapper: (output: TOutput, ctx: BlockContext) => string | Promise<string>
    ): BlockDefinition<TInputSchema, TOutputSchema> {
      return rebuild({ modelOutputMapper: mapper }) as BlockDefinition<TInputSchema, TOutputSchema>;
    },
    rescue(handlers: RescueHandlerSpec[]): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
      // Fold each rescue handler block's declared resources into this block's
      // accumulator so a handler's resources resolve at run time, mirroring the
      // sequencer's chain-level `.rescue()`.
      let mergedResources = options.declaredResources;
      for (const handler of handlers) {
        mergedResources = mergeDeclaredResources(mergedResources, handler.block.declaredResources);
      }
      // `handlers` REPLACES the installed set, and `buildBlock` re-derives
      // `childBlocks` from the config it is handed, so a replaced handler
      // drops out of the walkable graph by not being passed.
      return rebuild({
        config: { ...runtimeConfig, rescue: handlers },
        declaredResources: mergedResources,
        ownDeclaredResources: options.ownDeclaredResources
      }) as BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;
    },
    as(asOptions: BlockAsOptions): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
      // A rebuild, not a spread: the copy gets its own `run` closure, so the
      // definition handed to execute — and every name a builder reads from
      // it — is the copy. `??`, not `||`: a blank name reaches `buildBlock`,
      // which refuses it as it refuses any blank-named block.
      const copy = rebuild({
        config: {
          ...runtimeConfig,
          name: asOptions.name ?? runtimeConfig.name,
          description: asOptions.description ?? runtimeConfig.description
        },
        // A copy under a new name is a block of its own: the walk sees it.
        hookOwner: undefined
      });
      // A sequencer stamps its tracked output schema on the built block after
      // `buildBlock`, outside `runtimeConfig`; carry that stamp to the copy.
      if (definition.outputSchema !== resolvedOutputSchema) {
        stampInformationalOutputSchema(copy, definition.outputSchema);
      }
      return copy as BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;
    },
    asTool(opts: AsToolOpts = {}): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
      const wrappedName = `${runtimeConfig.name}__as_tool`;
      // The wrapper's execute drives the `tool_output` envelope around an
      // inner `asRuntime(block).run(input, ctx)` call. The inner block sees a
      // `_blockOutputHint = { kind: "ref", sourceItemId }` so its
      // `block_trace.output` becomes a ref to the tool_output (matches the
      // AI-SDK tool-loop path; avoids devtool duplication).
      const wrappedExecute: ExecuteFn<TInputSchema, TOutputSchema, TInput, TOutput> = async (
        input,
        ctx
      ) => {
        const callId = `call_${Date.now()}_${Math.random().toString(16).slice(2)}`;
        const attribution = {
          callId,
          generatorBlock: ctx._blockIdentity?.blockName ?? definition.name,
          ...(opts.itemVisibility !== undefined ? { itemVisibility: opts.itemVisibility } : {}),
          ...(opts.agentName !== undefined ? { agentName: opts.agentName } : {}),
        };
        const hintRef = { kind: "ref" as const };
        const output = (await emitToolOutputAround(
          definition,
          ctx,
          input,
          attribution,
          async (outerCtx, toolOutputId) => {
            // `emitToolOutputAround` passes the outer ctx (no scope boundary
            // here, unlike the AI-SDK path which derives one via
            // `_withExecutionScope`). The inner block — especially a
            // generator/sequencer/router — may write its own
            // `_blockOutputHint` to the same ctx while it runs. Re-stamp the
            // tool_output ref after the inner returns so the outer executor
            // reads the wrapper's intended ref, not the inner's last write.
            const ctxAny = outerCtx as {
              _blockOutputHint?: { kind: "ref"; sourceItemId: string };
            };
            ctxAny._blockOutputHint = { ...hintRef, sourceItemId: toolOutputId };
            try {
              return await asRuntime(definition).run(input, outerCtx);
            } finally {
              ctxAny._blockOutputHint = { ...hintRef, sourceItemId: toolOutputId };
            }
          }
        )) as TOutput;
        return output;
      };

      // The wrapper is a transparent handler around the inner block's run.
      // Strip lifecycle hooks and connectInput so they fire only on the inner
      // block (via `asRuntime(definition).run` inside `runInner`), not twice.
      const wrappedConfig: BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput> = {
        name: wrappedName,
        description: runtimeConfig.description,
        inputSchema: runtimeConfig.inputSchema,
        outputSchema: runtimeConfig.outputSchema,
      };

      // declaredResources / resolvedCapabilities are forwarded so the inner
      // block's declarations still bubble up to the flow when the wrapper is the
      // surface added to a sequencer chain. The wrapper genuinely composes the
      // inner block — it runs it — so the inner block is its child, and the
      // bindings rail derives from that rather than being copied across.
      return buildBlock<TInputSchema, TOutputSchema, TInput, TOutput>({
        kind: "handler",
        config: wrappedConfig,
        execute: wrappedExecute,
        declaredResources: definition.declaredResources,
        ownDeclaredResources: definition.ownDeclaredResources,
        resolvedCapabilities: options.resolvedCapabilities,
        // The inner block raises its own points with its capabilities' fills.
        transparent: true,
        childBlocks: [definition],
      });
    },
    connectOutput<TTo>(
      mapper: (output: TOutput, ctx: BlockContext) => TTo | Promise<TTo>
    ): BlockDefinition<TInputSchema, ZodTypeAny> {
      const mappedExecute: ExecuteFn<TInputSchema, ZodTypeAny, TInput, TTo> = async (input, ctx, self) => {
        const output = await internalExecute(input, ctx, self);
        // `blockCompleted` fills take the authored output, so they run here,
        // before the mapper, raised as the running copy (whose fills are its
        // original's); the copy's run does not raise them again.
        await raiseBlockPoint(ctx, self, BLOCK_COMPLETED, output);
        return mapper(output as TOutput, ctx);
      };

      // Intentionally drop `modelOutputMapper`: `connectOutput` changes the
      // output type from `TOutput` to `TTo`, so the original mapper's
      // `(output: TOutput) => string` signature no longer matches.
      // Re-install via `.mapModelOutput(...)` after `.connectOutput(...)` if
      // a model-visible representation is still wanted on the rebuilt block.
      return rebuild({
        config: { ...runtimeConfig, outputSchema: z.any() as ZodTypeAny },
        execute: mappedExecute,
        completedRaisedByExecute: true,
        modelOutputMapper: undefined
      }) as BlockDefinition<TInputSchema, ZodTypeAny>;
    }
  };

  return definition;
}
