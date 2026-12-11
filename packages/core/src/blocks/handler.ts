import { z, type ZodTypeAny } from "zod";
import type {
  BlockConfig,
  BlockContext,
  BlockDefinition,
  ConnectorFn,
  InferBlockResources,
  InferFlowConfigFromSchema,
  InferStateFromSchema
} from "../types/block";
import type { AnyResourceRef } from "../types/resource";
import type { DeclaredResourceEntry } from "../types/block";
import type {
  InferCapabilities,
  InferCapabilityOwnState,
  InferCapabilityResources,
  InferCapabilitySequencerState,
  InferCapabilitySessionState,
  MergeTargetSchemas,
  Prettify,
  UsesEntry,
} from "../capability/types";

import { buildBlock, extractDeclaredResources, type BuildBlockOptions } from "./internal/build-block";
import { resolveCapabilities } from "./internal/resolve-capabilities";

export interface HandlerConfig<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
  // State schemas — optional, default to undefined (no schema declared)
  TRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TUserStateSchema extends ZodTypeAny | undefined = undefined,
  TOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TParentInputSchema extends ZodTypeAny | undefined = undefined,
  // Resource definitions — single flat map (FIX-435). Scope is intrinsic to
  // each resource via `defineResource({ scope })`.
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  // Capability type inference. Declared above the derived state/resource
  // params so their defaults can intersect capability contributions.
  TUses extends readonly UsesEntry[] = readonly [],
  // Derive-once: evaluate z.infer exactly once per provided schema, then
  // intersect with capability-declared shapes (block-own on the LEFT of `&`
  // so its property declaration wins on a valid-object collision).
  TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
  TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferCapabilitySessionState<TUses>>,
  TUserState extends object = InferStateFromSchema<TUserStateSchema>,
  TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
  TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferCapabilitySequencerState<TUses>>,
  TParentInput = TParentInputSchema extends ZodTypeAny ? z.infer<TParentInputSchema> : unknown,
  TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferCapabilityResources<TUses>>,
  // Merged target schema map handed to BlockContext (which runs its own
  // schema → handle conversion at `ctx.targets`).
  TMergedTargetSchemas extends Record<string, ZodTypeAny> | undefined = MergeTargetSchemas<TTargetSchemas, TUses>,
  TCapabilities extends Record<string, Record<string, (...args: any[]) => any>> = InferCapabilities<TUses>,
  // FIX-914: this block's own state (`stateSchema`) and its immediate
  // parent's state (`parentStateSchema`). Appended at the end so existing
  // positional `HandlerConfig<...>` usages stay valid.
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TParentStateSchema extends ZodTypeAny | undefined = undefined,
  TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferCapabilityOwnState<TUses>>,
  TParentState extends object = InferStateFromSchema<TParentStateSchema>,
  // FIX-1331: what this block requires of the flow that installs it
  // (`flowConfigSchema`), and the shape `ctx.flow.config` reads. Appended at
  // the end so existing positional usages stay valid.
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfig extends object = InferFlowConfigFromSchema<TFlowConfigSchema>,
> extends Omit<
  BlockConfig<TInputSchema, TOutputSchema, TInput, TOutput>,
  "execute" | "stateSchema" | "flowConfigSchema"
> {
  // FIX-1331.
  /**
   * What this block requires of whatever flow installs it. Types
   * `ctx.flow.config` off this schema, and makes the flow refuse when it
   * cannot supply a bag that satisfies it. Names no flow, so the block stays
   * portable. See {@link BlockConfig.flowConfigSchema}.
   */
  flowConfigSchema?: TFlowConfigSchema;
  requestStateSchema?: TRequestStateSchema;
  sessionStateSchema?: TSessionStateSchema;
  userStateSchema?: TUserStateSchema;
  orgStateSchema?: TOrgStateSchema;
  sequencerStateSchema?: TSequencerStateSchema;
  parentInputSchema?: TParentInputSchema;
  // FIX-914.
  /** This block's own request-scoped state. Exposed via `ctx.self`. */
  stateSchema?: TStateSchema;
  // FIX-914.
  /** Expected shape of the immediate parent's own state. Exposed
   *  via `ctx.parent`'s state ops when the parent declares `stateSchema`. */
  parentStateSchema?: TParentStateSchema;
  // FIX-435.
  /**
   * Flat resource declaration: accessor key → resource definition. Resources
   * are routed to the right storage layer via their intrinsic `scope`
   * (set on `defineResource`). Replaces the legacy
   * `sessionResources` / `userResources` / `orgResources`.
   */
  resources?: TResourceDefs;
  connectInput?: ConnectorFn<unknown, TInput>;
  targetStateSchemas?: TTargetSchemas;
  /** Capabilities to install. Merges resources, state schemas, targets,
   *  and any active preset surfaces into this block's config. */
  uses?: TUses;
  execute: (
    input: TInput,
    ctx: BlockContext<
      TRequestState, TSessionState, TUserState, TOrgState,
      TResources, TSequencerState, TParentInput, TMergedTargetSchemas,
      TCapabilities, TSelfState, TParentState, TFlowConfig
    >
  ) => Promise<TOutput> | TOutput;
}

export function handler<
  TInputSchema extends ZodTypeAny = ZodTypeAny,
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
  TInput = z.infer<TInputSchema>,
  TOutput = z.infer<TOutputSchema>,
  TRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TUserStateSchema extends ZodTypeAny | undefined = undefined,
  TOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TParentInputSchema extends ZodTypeAny | undefined = undefined,
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  TUses extends readonly UsesEntry[] = readonly [],
  TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
  TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferCapabilitySessionState<TUses>>,
  TUserState extends object = InferStateFromSchema<TUserStateSchema>,
  TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
  TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferCapabilitySequencerState<TUses>>,
  TParentInput = TParentInputSchema extends ZodTypeAny ? z.infer<TParentInputSchema> : unknown,
  TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferCapabilityResources<TUses>>,
  TMergedTargetSchemas extends Record<string, ZodTypeAny> | undefined = MergeTargetSchemas<TTargetSchemas, TUses>,
  TCapabilities extends Record<string, Record<string, (...args: any[]) => any>> = InferCapabilities<TUses>,
  TStateSchema extends ZodTypeAny | undefined = undefined,
  TParentStateSchema extends ZodTypeAny | undefined = undefined,
  TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferCapabilityOwnState<TUses>>,
  TParentState extends object = InferStateFromSchema<TParentStateSchema>,
  // FIX-1331: what this block requires of the flow that installs it
  // (`flowConfigSchema`), and the shape `ctx.flow.config` reads. Appended at
  // the end so existing positional usages stay valid.
  TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
  TFlowConfig extends object = InferFlowConfigFromSchema<TFlowConfigSchema>,
>(
  config: HandlerConfig<
    TInputSchema, TOutputSchema, TInput, TOutput,
    TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema, TParentInputSchema,
    TResourceDefs, TTargetSchemas, TUses,
    TRequestState, TSessionState, TUserState, TOrgState, TSequencerState, TParentInput,
    TResources, TMergedTargetSchemas, TCapabilities, TStateSchema, TParentStateSchema, TSelfState, TParentState,
    TFlowConfigSchema, TFlowConfig
  >
): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
  return buildHandler(config as never) as BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput>;
}

/**
 * Build a handler. `internal` is a builder's own: an `execute` that also gets
 * the running definition, and the hook a hook block places. Without it,
 * `buildBlock` runs the author's `config.execute` with `(input, ctx)` only,
 * and still refuses a handler that has none.
 *
 * @internal
 */
export function buildHandler(
  config: HandlerConfig<any, any, any, any>,
  internal?: Pick<BuildBlockOptions, "execute" | "hookPlacement">
): BlockDefinition<any, any> {
  // retired-name-refusal: `declares` and `ctx.hook()` were how a handler raised a point.
  if ((config as { declares?: unknown }).declares !== undefined) {
    throw new Error(
      `Block "${config.name}": declares was removed. A handler that raises a point mid-work is the hook's placement: ` +
        "h.handler({ execute(input, ctx, { fills, hook }) }), calling hook(fill, value) for each fill. A sequencer places it with .tap(h.block)."
    );
  }
  const { declaredResources, resolvedCapabilities, stateSchema } = resolveCapabilities(config, "handler");

  return buildBlock({
    kind: "handler",
    config: { ...config, stateSchema } as unknown as BlockConfig,
    declaredResources,
    // A handler is a leaf — its OWN declarations equal its bubble-up set
    // (own `resources` + capability-injected resources, no descendants).
    ownDeclaredResources: declaredResources,
    resolvedCapabilities,
    ...internal
  });
}

/**
 * The subset of `HandlerConfig` fields that make sense to default — shared
 * scaffolding like state schemas, declared resources, the output schema, and
 * the capability list. `name`, `inputSchema`, `execute`, and `description`
 * are deliberately excluded: those vary per block.
 */
export type HandlerDefaults<
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TUserStateSchema extends ZodTypeAny | undefined = undefined,
  TOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TOutputSchema extends ZodTypeAny | undefined = undefined,
  TUses extends readonly UsesEntry[] = readonly [],
> = {
  sessionStateSchema?: TSessionStateSchema;
  userStateSchema?: TUserStateSchema;
  orgStateSchema?: TOrgStateSchema;
  requestStateSchema?: TRequestStateSchema;
  sequencerStateSchema?: TSequencerStateSchema;
  resources?: TResourceDefs;
  outputSchema?: TOutputSchema;
  uses?: TUses;
};

/**
 * Build a `handler()` constructor with shared config baked in. The returned
 * function takes the rest of the handler config; the defaults are merged in
 * before being passed to `handler()`. Defaults can be overridden per-call by
 * specifying the field again.
 *
 * Typical use: an app or package defines a set of handlers that all share
 * the same `sessionStateSchema` and `resources` — `withDefaults` lets each
 * handler omit those fields.
 *
 * @example
 *   const memoHandler = handler.withDefaults({
 *     sessionStateSchema,
 *     resources: { memos: memosCollection },
 *     outputSchema: z.void(),
 *   });
 *
 *   export const commitBullMemo = memoHandler({
 *     name: "commit-memo-p2-bull",
 *     inputSchema: bullThesisSchema,
 *     execute: async (thesis, ctx) => {
 *       // ctx.session.state is typed from sessionStateSchema
 *       // ctx.resources.memos is typed from resources
 *       await ctx.resources.memos.get("p2/bull").patchState({ ... });
 *     },
 *   });
 */
handler.withDefaults = function withDefaults<
  TDSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TDUserStateSchema extends ZodTypeAny | undefined = undefined,
  TDOrgStateSchema extends ZodTypeAny | undefined = undefined,
  TDRequestStateSchema extends ZodTypeAny | undefined = undefined,
  TDSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TDResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TDOutputSchema extends ZodTypeAny | undefined = undefined,
  TDUses extends readonly UsesEntry[] = readonly [],
>(
  defaults: HandlerDefaults<
    TDSessionStateSchema,
    TDUserStateSchema,
    TDOrgStateSchema,
    TDRequestStateSchema,
    TDSequencerStateSchema,
    TDResourceDefs,
    TDOutputSchema,
    TDUses
  >,
) {
  return function configuredHandler<
    TInputSchema extends ZodTypeAny = ZodTypeAny,
    TOutputSchema extends ZodTypeAny = TDOutputSchema extends ZodTypeAny
      ? TDOutputSchema
      : ZodTypeAny,
    TInput = z.infer<TInputSchema>,
    TOutput = z.infer<TOutputSchema>,
    TRequestStateSchema extends ZodTypeAny | undefined = TDRequestStateSchema,
    TSessionStateSchema extends ZodTypeAny | undefined = TDSessionStateSchema,
    TUserStateSchema extends ZodTypeAny | undefined = TDUserStateSchema,
    TOrgStateSchema extends ZodTypeAny | undefined = TDOrgStateSchema,
    TSequencerStateSchema extends ZodTypeAny | undefined = TDSequencerStateSchema,
    TParentInputSchema extends ZodTypeAny | undefined = undefined,
    TResourceDefs extends Record<string, DeclaredResourceEntry> | undefined = TDResourceDefs,
    TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
    TUses extends readonly UsesEntry[] = TDUses,
    TRequestState extends object = InferStateFromSchema<TRequestStateSchema>,
    TSessionState extends object = Prettify<InferStateFromSchema<TSessionStateSchema> & InferCapabilitySessionState<TUses>>,
    TUserState extends object = InferStateFromSchema<TUserStateSchema>,
    TOrgState extends object = InferStateFromSchema<TOrgStateSchema>,
    TSequencerState extends object = Prettify<InferStateFromSchema<TSequencerStateSchema> & InferCapabilitySequencerState<TUses>>,
    TParentInput = TParentInputSchema extends ZodTypeAny ? z.infer<TParentInputSchema> : unknown,
    TResources extends Record<string, AnyResourceRef> = Prettify<InferBlockResources<undefined, TResourceDefs> & InferCapabilityResources<TUses>>,
    TMergedTargetSchemas extends Record<string, ZodTypeAny> | undefined = MergeTargetSchemas<TTargetSchemas, TUses>,
    TCapabilities extends Record<string, Record<string, (...args: any[]) => any>> = InferCapabilities<TUses>,
    TStateSchema extends ZodTypeAny | undefined = undefined,
    TParentStateSchema extends ZodTypeAny | undefined = undefined,
    TSelfState extends object = Prettify<InferStateFromSchema<TStateSchema> & InferCapabilityOwnState<TUses>>,
    TParentState extends object = InferStateFromSchema<TParentStateSchema>,
    TFlowConfigSchema extends ZodTypeAny | undefined = undefined,
    TFlowConfig extends object = InferFlowConfigFromSchema<TFlowConfigSchema>,
  >(
    config: Omit<
      HandlerConfig<
        TInputSchema, TOutputSchema, TInput, TOutput,
        TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema, TParentInputSchema,
        TResourceDefs, TTargetSchemas, TUses,
        TRequestState, TSessionState, TUserState, TOrgState, TSequencerState, TParentInput,
        TResources, TMergedTargetSchemas, TCapabilities, TStateSchema, TParentStateSchema, TSelfState, TParentState,
        TFlowConfigSchema, TFlowConfig
      >,
      keyof typeof defaults
    > & Partial<Pick<
      HandlerConfig<
        TInputSchema, TOutputSchema, TInput, TOutput,
        TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema, TParentInputSchema,
        TResourceDefs, TTargetSchemas, TUses,
        TRequestState, TSessionState, TUserState, TOrgState, TSequencerState, TParentInput,
        TResources, TMergedTargetSchemas, TCapabilities, TStateSchema, TParentStateSchema, TSelfState, TParentState,
        TFlowConfigSchema, TFlowConfig
      >,
      keyof typeof defaults & keyof HandlerConfig
    >>,
  ): BlockDefinition<TInputSchema, TOutputSchema, TInput, TOutput> {
    // Spread defaults first so per-call config overrides. Cast through unknown
    // because the merged shape's static type can't be expressed without
    // re-deriving every generic — runtime semantics are a simple object spread.
    const merged = { ...defaults, ...config } as unknown as HandlerConfig<
      TInputSchema, TOutputSchema, TInput, TOutput,
      TRequestStateSchema, TSessionStateSchema, TUserStateSchema, TOrgStateSchema, TSequencerStateSchema, TParentInputSchema,
      TResourceDefs, TTargetSchemas, TUses,
      TRequestState, TSessionState, TUserState, TOrgState, TSequencerState, TParentInput,
      TResources, TMergedTargetSchemas, TCapabilities, TStateSchema, TParentStateSchema, TSelfState, TParentState,
      TFlowConfigSchema, TFlowConfig
    >;
    return handler(merged);
  };
};
