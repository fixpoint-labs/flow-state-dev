/**
 * Mixin type definitions for defineMixin().
 *
 * A mixin is a packaging layer over existing declare-in-config primitives.
 * It bundles resource declarations, state schema fragments, target declarations,
 * helper function factories, and optional presets under a single name. Blocks
 * declare mixins via `uses`, and the framework merges all declarations
 * transitively into the block's effective config.
 */
import type { ZodTypeAny } from "zod";
import type {
  BlockContext,
  BlockKind,
  DeclaredResourceEntry,
  InferResourcesFromDefinitions,
  InferTargetStatesFromSchemas,
} from "../types/block";
import type {
  ContextObject,
  GeneratorTool,
  ResolvableCachingConfig,
  ResolvableModel,
  ResolvableProviderOptions,
} from "../blocks/generator";
import type { ItemVisibility } from "../items/types";
import type { ItemQuery } from "../types/scope";
import type { MaybePromise } from "../schema/common";
import type { HookFillsConfig } from "../hooks/define-hook";

// ---------------------------------------------------------------------------
// Preset definition
// ---------------------------------------------------------------------------

/**
 * A preset definition is a partial block config. Static fields (resources,
 * state schemas, targets) are declared directly. Dynamic fields (generator
 * context entries, generator tools) use the same shapes the corresponding
 * GeneratorConfig fields use.
 *
 * A preset can declare any field a block config supports. Block-kind
 * compatibility is enforced by the type system at the `uses` site and by
 * a runtime backstop in the block factories.
 */
/**
 * The `ctx` a preset callback receives: the consuming block's `BlockContext`,
 * which is what the runtime passes it (`collectOwnPresets`). Session state is
 * typed from the mixin's `sessionStateSchema`; a mixin that declares
 * none reads it as `any`, since the block supplies the shape.
 *
 * Being a `BlockContext`, it passes to any helper that takes one, and a key
 * `BlockContext` does not declare is a compile error rather than `any`.
 */
export type MixinPresetCtx<TSessionState = any> = BlockContext<
  Record<string, unknown>,
  // `any` passes through on purpose (`[any] extends [object]` holds): it is the
  // no-schema case above. The type test pins it.
  [TSessionState] extends [object] ? TSessionState : Record<string, unknown>
>;

// FIX-2686.
/**
 * What a generator's `disabledTools` turns off: the tools named, or, with
 * `except`, every tool but those named, one added later included.
 */
export type DisabledTools = readonly string[] | { readonly except: readonly string[] };

/**
 * A preset definition — a partial block config. TSessionState flows from
 * the mixin's sessionStateSchema so preset callbacks get typed ctx.
 */
export type PresetDef<TSessionState = any> = {
  // Resources (any block kind) — flat map; scope is intrinsic to each
  // resource via `defineResource({ scope })` (FIX-435).
  resources?: Record<string, DeclaredResourceEntry>;

  // State schemas (any block kind for the corresponding scope)
  sessionStateSchema?: ZodTypeAny;
  requestStateSchema?: ZodTypeAny;
  userStateSchema?: ZodTypeAny;
  orgStateSchema?: ZodTypeAny;

  // Sequencer-only
  sequencerStateSchema?: ZodTypeAny;

  // FIX-914 PR2.
  /**
   * Own-state — this block's `ctx.self` container. Valid on
   * any block kind, since any block can hold its own request-scoped state.
   * Merged with the block's own `stateSchema` (and any sibling mixin's
   * own-state contribution) with explicit duplicate-field collision
   * detection — see `mergeMixinOwnStateWithBlock` in `mixin/merge.ts`.
   */
  stateSchema?: ZodTypeAny;

  // Targets (any block kind)
  targetStateSchemas?: Record<string, ZodTypeAny>;

  // Generator-specific — ctx type inferred from mixin's sessionStateSchema
  context?:
    | PresetContextEntry<TSessionState>
    | PresetContextEntry<TSessionState>[];
  tools?:
    | GeneratorTool[]
    | ((ctx: MixinPresetCtx<TSessionState>) => GeneratorTool[] | Promise<GeneratorTool[]>);

  // FIX-1393.
  /**
   * Tools that are NOT subject to a consuming block's `tools:` fence.
   *
   * A block's declared `tools:` is the complete and exclusive set of **catalog**
   * tools the model may call. Anything a mixin contributes through `tools`
   * above is a catalog grant and is fenced out unless the block named it.
   *
   * `controlTools` is the other kind: a framework **control** the block reached
   * for by composing this mixin at all. The composition is the
   * declaration, so there is nothing for the fence to check — and no way for
   * the block to re-declare it, since a control is usually built inside the
   * mixin and never exported for a `tools:` list to name.
   *
   * Use it only for tools whose presence is already implied by the block's own
   * configuration — the skills loader its config switched on, the delegation
   * board a skill it holds asked for. A mixin that grants access to something
   * the block did not ask for (memory `recall`, MCP, resource tools) belongs in
   * `tools`, where the fence can see it.
   *
   * A mixin may declare both: `createSkillsLibrary` registers the app
   * catalog through `tools` and its own loader through `controlTools`.
   */
  controlTools?:
    | GeneratorTool[]
    | ((ctx: MixinPresetCtx<TSessionState>) => GeneratorTool[] | Promise<GeneratorTool[]>);

  // FIX-1613.
  /**
   * A query added to every `ctx.session.items.history()` read of the generator
   * that installs the mixin, whether through the `history`
   * option's default or a history function of its own. The read's own keys win
   * over it; among mixins, later keys win. Generator only.
   *
   * A history summary uses it to read only the turns after its mark
   * (`{ afterRequestId }`). A function is resolved on every run.
   */
  history?: ItemQuery | ((ctx: BlockContext) => MaybePromise<ItemQuery>);

  // FIX-2686.
  /**
   * Tools to turn off on the generator that installs the mixin, for a run:
   * names, or `{ except }` to keep only those named. It covers every tool the
   * generator would offer, not only the mixin's own, and can only take tools
   * away: a tool stays on when the generator's own `disabledTools` and every
   * mixin's leave it on. Read once, when the run starts. Generator only.
   */
  disabledTools?: (ctx: MixinPresetCtx<TSessionState>) => MaybePromise<DisabledTools>;

  /**
   * Fills for the hook blocks a consuming block places: hook name to the
   * blocks that fill it, in order. Valid on any block kind. A fill reaches
   * only a block whose own `uses` lists the mixin and that places a hook
   * block of the point (or its own `blockCompleted` / `blockErrored`); any
   * other placement is refused as the flow is built, naming the mixin,
   * the preset and the point. Resolved at build time only: a preset carrying
   * `hooks` reached through a dynamic `uses` entry is refused.
   */
  hooks?: HookFillsConfig;

  // Generator-only singletons. Block-kind validated at merge time — declaring
  // any of these on a mixin used by a handler/sequencer/router throws a
  // clear error. Among mixins, last-wins; among mixin + block, the
  // block's own setting wins.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model?: ResolvableModel<any, MixinPresetCtx<TSessionState>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerOptions?: ResolvableProviderOptions<any, MixinPresetCtx<TSessionState>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  caching?: ResolvableCachingConfig<any, MixinPresetCtx<TSessionState>>;
};

/**
 * Context entry within a preset. Mixins may contribute static strings,
 * static object-form context (keys become XML tag names — see `ContextObject`
 * in `@flow-state-dev/core`), or a function that receives `(input, ctx)` and
 * resolves to one of those shapes (or `null`/`undefined` to contribute nothing).
 */
export type PresetContextEntry<TSessionState = any> =
  | string
  | ContextObject<any, MixinPresetCtx<TSessionState>>
  | ((
      input: any,
      ctx: MixinPresetCtx<TSessionState>,
    ) => MaybePromise<
      | string
      | ContextObject<any, MixinPresetCtx<TSessionState>>
      | null
      | undefined
    >);

// ---------------------------------------------------------------------------
// Open config (typed config input + resolver)
// ---------------------------------------------------------------------------

/**
 * Context handed to a mixin's config resolver at block-build time. Lets
 * the resolver see which of the mixin's own presets are active for this
 * block, so it can own override-vs-add semantics per setting, and the kind of
 * block it is contributing to.
 */
export interface MixinConfigResolveCtx {
  /** Names of this mixin's presets active for the block being built. */
  presets: ReadonlySet<string>;
  /** The consuming block's kind. */
  blockKind: BlockKind;
}

/**
 * Open, typed configuration a mixin accepts via `.with(value)`. The
 * author supplies a `resolve` function that maps a validated config value onto
 * the same partial block surface a preset contributes, merged through the same
 * pipeline. Distinct from presets (predefined on/off bundles): config carries
 * values, and the mixin owns what they mean.
 *
 * `TConfigOut` is the resolver's input — the parsed schema output
 * (`z.output`) when `schema` is set, or the explicit type when schemaless.
 */
export interface MixinConfigDef<TConfigOut = any, TSessionState = any> {
  /**
   * Optional Zod schema. Validates the config value passed to `.with()` and
   * types both that argument (`z.input`) and the resolver's `config`
   * parameter (`z.output`). A mixin meant to be usable without config
   * must declare a schema that accepts `undefined` at the top level — e.g.
   * `z.object({ ... }).default({})`; optional *fields* alone do not make the
   * object optional. Omit `schema` for a schemaless config typed only by the
   * resolver's `config` parameter; schemaless config must be passed via `.with()`.
   */
  schema?: ZodTypeAny;
  /**
   * Maps validated config → a partial block surface, merged like a preset. Runs
   * at block-build time, before the merged surface is block-kind validated, so
   * it must be pure (value → surface) with no side effects.
   */
  resolve: (
    config: TConfigOut,
    ctx: MixinConfigResolveCtx
  ) => Partial<PresetDef<TSessionState>>;
}

// ---------------------------------------------------------------------------
// Mixin config (input to defineMixin)
// ---------------------------------------------------------------------------

/**
 * Configuration for defineMixin(). Declares the surface a mixin
 * contributes to any block that lists it in `uses`.
 */
/** Infer state type from a ZodTypeAny, falling back to `any`. */
export type InferSessionState<T> = T extends ZodTypeAny ? import("zod").infer<T> : any;

/** The consuming block's context, with handles inferred from the mixin's own declarations. */
type MixinFnsContext<TResources> = string extends keyof TResources
  ? BlockContext
  : TResources extends Record<string, DeclaredResourceEntry>
    ? BlockContext<
        Record<string, unknown>,
        Record<string, unknown>,
        Record<string, unknown>,
        Record<string, unknown>,
        InferResourcesFromDefinitions<TResources>
      >
    : BlockContext;

export interface MixinConfig<
  TName extends string = string,
  TFns extends Record<string, (...args: any[]) => any> = Record<string, (...args: any[]) => any>,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TResources extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TOwnStateSchema extends ZodTypeAny | undefined = undefined,
> {
  name: TName;

  // Required surface — always installed when the mixin is used
  // FIX-435.
  /** Flat resource map — accessor key → resource definition. */
  resources?: TResources extends Record<string, DeclaredResourceEntry>
    ? TResources
    : Record<string, DeclaredResourceEntry>;
  sessionStateSchema?: TSessionStateSchema;
  requestStateSchema?: ZodTypeAny;
  userStateSchema?: ZodTypeAny;
  orgStateSchema?: ZodTypeAny;
  sequencerStateSchema?: TSequencerStateSchema extends ZodTypeAny
    ? TSequencerStateSchema
    : ZodTypeAny;
  // FIX-914 PR2.
  /** Own-state contribution — see `PresetDef.stateSchema`. */
  stateSchema?: TOwnStateSchema extends ZodTypeAny ? TOwnStateSchema : ZodTypeAny;
  targetStateSchemas?: TTargetSchemas extends Record<string, ZodTypeAny>
    ? TTargetSchemas
    : Record<string, ZodTypeAny>;

  /**
   * Type-only escape hatch. When the inferred type from `sessionStateSchema`
   * is too loose (e.g. nested `z.record` or `z.any`), assert the exact ctx
   * shape consumers should see here. Carries no runtime value.
   *
   * Setting this without `sessionStateSchema` is a type error — schemas remain
   * the source of truth for runtime validation.
   */
  sessionStateType?: TSessionStateSchema extends ZodTypeAny ? unknown : never;
  /** Type-only escape hatch for resources. See `sessionStateType`. */
  resourcesType?: TResources extends Record<string, DeclaredResourceEntry> ? unknown : never;
  /** Type-only escape hatch for target state handles. See `sessionStateType`. */
  targetStatesType?: TTargetSchemas extends Record<string, ZodTypeAny> ? unknown : never;
  /** Type-only escape hatch for sequencer state. See `sessionStateType`. */
  sequencerStateType?: TSequencerStateSchema extends ZodTypeAny ? unknown : never;
  /** Type-only escape hatch for own state. See `sessionStateType`. */
  stateSchemaType?: TOwnStateSchema extends ZodTypeAny ? unknown : never;

  // Mixin composition — static refs and/or dynamic resolver functions.
  // Dynamic entries (functions) receive typed ctx from sessionStateSchema.
  uses?: readonly (
    | MixinRef
    | ((ctx: MixinPresetCtx<InferSessionState<TSessionStateSchema>>) => readonly MixinRef[])
  )[];

  /**
   * Restrict this mixin to blocks with a matching `itemVisibility`.
   *
   * Omitted (default): the mixin attaches to every block that declares
   * it via `uses`. Set to an `ItemVisibility` or array to filter to an
   * allowlist — the mixin only attaches when the consuming block's
   * `itemVisibility` matches (deep equal). A block with no `itemVisibility`
   * is treated as `{ client: true, history: true }` for this check.
   */
  itemVisibility?: ItemVisibility | readonly ItemVisibility[];

  // Helper function factory — produces ctx.fns.{name}
  fns?: (ctx: MixinFnsContext<TResources>) => TFns;

  // Optional surface — named bundles of block config fields.
  // `default` is a reserved key listing which presets are on by default.
  // Preset callbacks (tools, context) are typed via sessionStateSchema.
  presets?: Record<string, PresetDef<InferSessionState<TSessionStateSchema>> | string[]> & { default?: string[] };

  /**
   * Open config — a typed value the mixin accepts via `.with()`, plus a
   * resolver mapping it onto a block surface. Complements presets; the exact
   * `.with()` config argument / resolver-param types are refined by defineMixin.
   */
  config?: MixinConfigDef<any, InferSessionState<TSessionStateSchema>>;
}

// ---------------------------------------------------------------------------
// Builder carrier preservation
// ---------------------------------------------------------------------------

/**
 * Type-only escape-hatch carrier fields threaded through builder chaining. When
 * `.with()` returns a fresh configured ref, these carriers are copied forward
 * from the receiver so a `sessionStateType` override (or the config argument
 * type) survives a chained `.with().with()`.
 */
type MixinCarrierKeys =
  | "sessionStateType"
  | "resourcesType"
  | "targetStatesType"
  | "sequencerStateType"
  | "stateSchemaType"
  | "__configInType";

/** Preserve the receiver's carrier fields on a builder's return type. */
type PreserveCarriers<Self> = Pick<Self, Extract<keyof Self, MixinCarrierKeys>>;

/**
 * The config half of the `.with()` argument, read from the receiver's
 * `__configInType` carrier. Resolves to `never` when the mixin declares no
 * config, so `.with()` then takes preset keys only.
 */
export type ConfigArgOf<Self> = Self extends { __configInType?: infer I }
  ? [I] extends [never]
    ? never
    : I
  : never;

// ---------------------------------------------------------------------------
// Defined mixin (output of defineMixin)
// ---------------------------------------------------------------------------

/**
 * The branded mixin type returned by defineMixin().
 *
 * At runtime, the `presets` and `config` declarations from MixinConfig
 * move to the internal `__presetDefs` / `__configDef` carriers, and the
 * mixin gains the `.with()` builder. DefinedMixin doesn't extend
 * MixinConfig directly because of that reshaping.
 */
export interface DefinedMixin<
  TName extends string = string,
  TFns extends Record<string, (...args: any[]) => any> = Record<string, (...args: any[]) => any>,
  TPresetNames extends string = string,
  TPresets extends Record<string, PresetDef | string[]> = Record<string, PresetDef>,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TResources extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TOwnStateSchema extends ZodTypeAny | undefined = undefined,
> {
  /** Brand — set by defineMixin() to identify mixin objects. */
  readonly __brand: "Mixin";

  readonly name: TName;

  // Required surface — always installed when the mixin is used
  resources?: TResources extends Record<string, DeclaredResourceEntry>
    ? TResources
    : Record<string, DeclaredResourceEntry>;
  sessionStateSchema?: TSessionStateSchema extends ZodTypeAny
    ? TSessionStateSchema
    : ZodTypeAny;
  requestStateSchema?: ZodTypeAny;
  userStateSchema?: ZodTypeAny;
  orgStateSchema?: ZodTypeAny;
  sequencerStateSchema?: TSequencerStateSchema extends ZodTypeAny
    ? TSequencerStateSchema
    : ZodTypeAny;
  // FIX-914 PR2.
  /** Own-state contribution — see `PresetDef.stateSchema`. */
  stateSchema?: TOwnStateSchema extends ZodTypeAny ? TOwnStateSchema : ZodTypeAny;
  targetStateSchemas?: TTargetSchemas extends Record<string, ZodTypeAny>
    ? TTargetSchemas
    : Record<string, ZodTypeAny>;

  /**
   * Type-only escape hatch carriers. These fields hold no runtime value;
   * `InferMixin*` utilities read them via `infer` to override the type
   * derived from the corresponding schema. Useful when the schema infers to
   * a shape that's too loose for consumer ctx (e.g. `z.record(z.any())`).
   */
  readonly sessionStateType?: unknown;
  readonly resourcesType?: unknown;
  readonly targetStatesType?: unknown;
  readonly sequencerStateType?: unknown;
  readonly stateSchemaType?: unknown;

  /**
   * Type-only carrier for the config half of the `.with()` argument. Set by
   * defineMixin to `z.input` of the config schema (or the explicit
   * schemaless type), or `never` when the mixin declares no config. Holds
   * no runtime value.
   */
  readonly __configInType?: unknown;

  /**
   * @internal Runtime-only carrier: the config declaration, set by
   * defineMixin. Read by the merge pipeline; not a public API.
   */
  readonly __configDef?: MixinConfigDef;

  /**
   * @internal Runtime-only carrier: the config value passed to `.with()`,
   * present as an own prop on a configured ref. Read by the merge pipeline; not
   * a public API.
   */
  readonly __config?: unknown;

  // Mixin composition — static refs and/or dynamic resolver functions
  uses?: UsesSlot;

  /** Allowlist of block `itemVisibility` this mixin attaches to. See MixinConfig.itemVisibility. */
  itemVisibility?: ItemVisibility | readonly ItemVisibility[];

  // Helper function factory — produces ctx.fns.{name}
  fns?: (ctx: BlockContext) => TFns;

  /** Raw preset definitions. Set internally by defineMixin(). */
  readonly __presetDefs?: TPresets & { default?: string[] };

  /**
   * Configure the mixin — its one consumer configuration verb. Takes one
   * flat bag: preset-named keys turn presets on or off (or reshape them with a
   * function), the rest are the open config value declared via
   * `defineMixin({ config })`. `.with({ allowed, dynamicActivation: true })`
   * sets config `{ allowed }` and turns the `dynamicActivation` preset on.
   *
   * Returns a new reference one hop from the base (does not mutate the
   * original), so diamond dedup still works. A chained `.with(a).with(b)` keeps
   * whichever half `b` leaves out. A key that names neither a preset nor a
   * config field throws.
   *
   * The argument is the config input intersected with the (all-optional) preset
   * overrides. When the mixin declares no config, the config half collapses
   * away, so `.with()` accepts preset overrides alone; when it declares no
   * presets, the preset half is empty, so `.with()` accepts the config value
   * alone (including a scalar/array config, routed wholesale at runtime). On a
   * ref that already carries config (the result of an earlier `.with()`), a bag
   * of preset keys alone is accepted too: the receiver's config is kept.
   * Polymorphic over `this`, so escape-hatch carriers survive chaining.
   */
  with<Self>(
    this: Self,
    bag: WithArg<Self, TPresetNames, TPresets>
  ): ConfiguredMixin<
    TName,
    TFns,
    TPresetNames,
    TPresets,
    TSessionStateSchema,
    TResources,
    TTargetSchemas,
    TSequencerStateSchema,
    TOwnStateSchema
  > & PreserveCarriers<Self> & ConfigCarried;
}

/**
 * Type-only marker on every `.with()` result: the ref carries whatever config
 * its mixin requires. Sound because `.with()` only typechecks on an
 * unconfigured mixin whose config has required fields when the bag
 * supplies them, and a later presets-only `.with()` keeps the receiver's
 * config at runtime. Holds no runtime value.
 */
export interface ConfigCarried {
  readonly __configCarried: true;
}

/**
 * The `.with()` argument type. Cases, in order:
 * - **No config** (config half is `never`, nullish stripped): just the
 *   all-optional preset overrides.
 * - **Array or scalar config**: that value unchanged — a non-object config is
 *   routed wholesale at runtime and can't share a bag with preset keys, so the
 *   preset overrides are not intersected (which would collapse to `never`).
 * - **Object config**: the config input intersected with the preset overrides,
 *   the flat mixed bag — or, on a ref that already carries config
 *   ({@link ConfigCarried}) and whose mixin declares presets, the preset
 *   overrides alone. With no presets declared that alone would be `{}`, which
 *   would let a partial config through to replace the receiver's whole.
 */
export type WithArg<
  Self,
  TNames extends string,
  TPresets extends Record<string, PresetDef | string[]>,
> = [NonNullable<ConfigArgOf<Self>>] extends [never]
  ? PresetOverrides<TNames, TPresets>
  : NonNullable<ConfigArgOf<Self>> extends readonly unknown[]
    ? NonNullable<ConfigArgOf<Self>>
    : NonNullable<ConfigArgOf<Self>> extends object
      ? Self extends ConfigCarried
        ? [TNames] extends [never]
          ? NonNullable<ConfigArgOf<Self>>
          :
            | PresetOverrides<TNames, TPresets>
            | (NonNullable<ConfigArgOf<Self>> & PresetOverrides<TNames, TPresets>)
        : NonNullable<ConfigArgOf<Self>> & PresetOverrides<TNames, TPresets>
      : NonNullable<ConfigArgOf<Self>>;

// ---------------------------------------------------------------------------
// Preset overrides
// ---------------------------------------------------------------------------

export type PresetOverrides<
  TNames extends string,
  TPresets extends Record<string, PresetDef | string[]>,
> = {
  [K in TNames]?:
    | boolean
    | (K extends keyof TPresets
        ? TPresets[K] extends PresetDef
          ? PresetOverrideFn<TPresets[K]>
          : never
        : never);
};

/**
 * Function-form override receives the preset's declared object and returns
 * a possibly-modified version. Runs at block factory time.
 */
export type PresetOverrideFn<TPreset extends PresetDef> = (
  preset: TPreset
) => Partial<TPreset>;

// ---------------------------------------------------------------------------
// Configured mixin (.with() result)
// ---------------------------------------------------------------------------

export interface ConfiguredMixin<
  TName extends string = string,
  TFns extends Record<string, (...args: any[]) => any> = Record<string, (...args: any[]) => any>,
  TPresetNames extends string = string,
  TPresets extends Record<string, PresetDef | string[]> = Record<string, PresetDef>,
  TSessionStateSchema extends ZodTypeAny | undefined = undefined,
  TResources extends Record<string, DeclaredResourceEntry> | undefined = undefined,
  TTargetSchemas extends Record<string, ZodTypeAny> | undefined = undefined,
  TSequencerStateSchema extends ZodTypeAny | undefined = undefined,
  TOwnStateSchema extends ZodTypeAny | undefined = undefined,
> extends DefinedMixin<
    TName,
    TFns,
    TPresetNames,
    TPresets,
    TSessionStateSchema,
    TResources,
    TTargetSchemas,
    TSequencerStateSchema,
    TOwnStateSchema
  > {
  readonly __presetOverrides: PresetOverrides<TPresetNames, TPresets>;
}

// ---------------------------------------------------------------------------
// Union type for `uses` arrays
// ---------------------------------------------------------------------------

/**
 * Accepted in block-level and mixin-level `uses` arrays.
 */
export type MixinRef = DefinedMixin<any, any, any, any, any, any, any, any, any>;

/**
 * A single entry in a `uses` array — either a static mixin reference
 * or a function that resolves mixins at runtime based on context.
 *
 * Dynamic entries contribute context, tools and control tools only.
 * Resources must be declared statically (on the mixin's required surface
 * or elsewhere) because they need to exist before block execution.
 */
export type UsesEntry = MixinRef | ((ctx: BlockContext) => readonly MixinRef[]);

/**
 * The `uses` slot on blocks and mixins. Accepts a readonly array of
 * static mixin refs and/or dynamic resolver functions.
 */
export type UsesSlot = readonly UsesEntry[];

// ---------------------------------------------------------------------------
// Type inference utilities
// ---------------------------------------------------------------------------

/**
 * Infer the ctx.fns type from a `uses` array.
 * Maps each mixin's name → fns return type, then intersects.
 */
export type InferMixinFns<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinEntry<Extract<TUses[number], MixinRef>>>> extends infer T
      ? T extends Record<string, Record<string, (...args: any[]) => any>>
        ? T
        : {}
      : {};

type InferMixinEntry<T> =
  T extends DefinedMixin<infer N, infer F, any, any, any, any, any, any, any>
    ? { [K in N]: F }
    : never;

type UnionToIntersection<U> =
  (U extends any ? (k: U) => void : never) extends
  (k: infer I) => void ? I : never;

/** Flatten an intersection type to a single object shape (display-only). */
export type Prettify<T> = { [K in keyof T]: T[K] } & {};

/**
 * Infer the merged `ctx.session.state` shape contributed by static mixins
 * in a `uses` array. Each mixin contributes the `z.infer` of its
 * `sessionStateSchema`, unless its `sessionStateType` escape hatch is set, in
 * which case that exact type is used instead. Multi-mixin arrays are
 * intersected. Empty arrays and arrays with no static refs resolve to `{}`.
 */
export type InferMixinSessionState<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinSessionStateEntry<Extract<TUses[number], MixinRef>>>>;

type InferMixinSessionStateEntry<T> =
  T extends DefinedMixin<any, any, any, any, infer S, any, any, any, any>
    ? T extends { sessionStateType?: infer O }
      ? unknown extends O
        ? InferDeclaredSessionState<S>
        : NonNullable<O>
      : InferDeclaredSessionState<S>
    : {};

/**
 * A mixin's declared session state. One that declares no schema carries
 * the open `ZodTypeAny` default, which contributes no fields: the runtime
 * merge (`mergeScopeStateSchemas`) fills none from it, so the type adds none.
 */
type InferDeclaredSessionState<S> =
  S extends ZodTypeAny ? (ZodTypeAny extends S ? {} : import("zod").infer<S>) : {};

/**
 * Infer the merged `ctx.resources` shape contributed by static mixins.
 * Each mixin contributes its `resources` map mapped to ResourceRef /
 * ResourceCollectionRef handles, unless its `resourcesType` escape hatch is
 * set. Multi-mixin arrays are intersected.
 */
export type InferMixinResources<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinResourcesEntry<Extract<TUses[number], MixinRef>>>>;

type InferMixinResourcesEntry<T> =
  T extends DefinedMixin<any, any, any, any, any, infer R, any, any, any>
    ? T extends { resourcesType?: infer O }
      ? unknown extends O
        ? R extends Record<string, DeclaredResourceEntry> ? InferResourcesFromDefinitions<R> : {}
        : NonNullable<O>
      : R extends Record<string, DeclaredResourceEntry> ? InferResourcesFromDefinitions<R> : {}
    : {};

/**
 * Infer the merged `ctx.targets` shape contributed by static mixins.
 * Each mixin contributes typed StateRef handles for each declared target,
 * unless its `targetStatesType` escape hatch is set.
 */
export type InferMixinTargets<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinTargetsEntry<Extract<TUses[number], MixinRef>>>>;

type InferMixinTargetsEntry<T> =
  T extends DefinedMixin<any, any, any, any, any, any, infer S, any, any>
    ? T extends { targetStatesType?: infer O }
      ? unknown extends O
        ? S extends Record<string, ZodTypeAny> ? InferTargetStatesFromSchemas<S> : {}
        : NonNullable<O>
      : S extends Record<string, ZodTypeAny> ? InferTargetStatesFromSchemas<S> : {}
    : {};

/**
 * Schema-level variant of {@link InferMixinTargets}. Returns the merged
 * `Record<string, ZodTypeAny>` of mixin-declared target schemas (without
 * running them through `InferTargetStatesFromSchemas`). Block factories use
 * this to intersect with the block's own `TTargetSchemas` before handing the
 * merged schema map to `BlockContext`, which performs the handle conversion
 * itself at `ctx.targets`. Empty arrays and arrays with no static refs
 * resolve to `{}`.
 */
export type InferMixinTargetSchemas<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinTargetSchemasEntry<Extract<TUses[number], MixinRef>>>>;

type InferMixinTargetSchemasEntry<T> =
  T extends DefinedMixin<any, any, any, any, any, any, infer S, any, any>
    // A mixin that declares no targets carries the open default map;
    // read that as "no targets", or every block using it gets an open
    // `ctx.targets` that no `BlockContext` helper accepts.
    ? S extends Record<string, ZodTypeAny> ? (string extends keyof S ? {} : S) : {}
    : {};

/**
 * Merge a block's own target schema map with any contributed by mixins
 * in `uses`. Block-own wins on key collision because it sits on the LEFT of
 * the intersection (conflicting primitive types collapse to `never`, which is
 * the documented edge-case behavior). Returns `undefined` when neither side
 * contributes, so `ctx.targets` stays typed as `Record<string, never>` for
 * blocks that don't declare or inherit targets. Consumed by the handler,
 * generator, and router factories.
 */
export type MergeTargetSchemas<TOwn, TUses extends readonly UsesEntry[]> =
  TOwn extends Record<string, ZodTypeAny>
    ? Prettify<TOwn & InferMixinTargetSchemas<TUses>>
    : InferMixinTargetSchemas<TUses> extends infer C
      ? [keyof C] extends [never]
        ? undefined
        : Extract<C, Record<string, ZodTypeAny>>
      : undefined;

/**
 * Infer the merged sequencer state shape contributed by static mixins.
 * Same shape as session state — `z.infer` of `sequencerStateSchema` per cap,
 * with `sequencerStateType` as an override.
 */
export type InferMixinSequencerState<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinSequencerStateEntry<Extract<TUses[number], MixinRef>>>>;

type InferMixinSequencerStateEntry<T> =
  T extends DefinedMixin<any, any, any, any, any, any, any, infer S, any>
    ? T extends { sequencerStateType?: infer O }
      ? unknown extends O
        ? S extends ZodTypeAny ? import("zod").infer<S> : {}
        : NonNullable<O>
      : S extends ZodTypeAny ? import("zod").infer<S> : {}
    : {};

// FIX-914 PR2.
/**
 * Infer the merged own-state shape (`ctx.self`) contributed by static
 * mixins. Same shape as session state — `z.infer` of
 * `stateSchema` per mixin, with `stateSchemaType` as an override.
 * Consuming block factories intersect this with their own declared
 * `stateSchema` (block-own on the LEFT — see e.g. `HandlerConfig.TSelfState`).
 */
export type InferMixinOwnState<TUses extends readonly UsesEntry[]> =
  [Extract<TUses[number], MixinRef>] extends [never]
    ? {}
    : Prettify<UnionToIntersection<InferMixinOwnStateEntry<Extract<TUses[number], MixinRef>>>>;

type InferMixinOwnStateEntry<T> =
  T extends DefinedMixin<any, any, any, any, any, any, any, any, infer S>
    ? T extends { stateSchemaType?: infer O }
      ? unknown extends O
        ? S extends ZodTypeAny ? import("zod").infer<S> : {}
        : NonNullable<O>
      : S extends ZodTypeAny ? import("zod").infer<S> : {}
    : {};
