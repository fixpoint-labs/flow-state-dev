/**
 * Mixin merge utilities.
 *
 * flattenMixins() — transitive resolution with cycle detection and diamond dedup.
 * resolveActivePresets() — determine which presets are active given overrides.
 * mergeMixinSurface() — merge a mixin's required + preset surfaces into
 *   an accumulator that becomes the block's effective config.
 */
import type { ZodObject, ZodRawShape, ZodTypeAny } from "zod";
import { isZodObject } from "../helpers/zod-introspect";
import { deepEqual } from "@flow-state-dev/contracts/helpers/deep-equal";
import type { BlockKind, DeclaredResourceEntry, DeclaredResources } from "../types/block";
import type {
  GeneratorTool,
  ResolvableCachingConfig,
  ResolvableModel,
  ResolvableProviderOptions,
} from "../blocks/generator";
import type { BlockContext } from "../types/block";
import { mergeSequencerStateRequirements } from "../blocks/internal/sequencer-state";
import type {
  MixinConfigDef,
  MixinRef,
  ConfiguredMixin,
  DefinedMixin,
  PresetContextEntry,
  PresetDef,
} from "./types";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";
import type { HookFillsConfig } from "../hooks/define-hook";

// ---------------------------------------------------------------------------
// Base mixin recovery (for diamond-dependency dedup)
// ---------------------------------------------------------------------------

/**
 * Recover the base defineMixin() reference from a potentially configured
 * mixin — one that had `.with()` called on it. `.with()` produces a clone
 * exactly one hop from the base, however often it is chained, so a single
 * `Object.getPrototypeOf` recovers it. A ref is configured iff it carries an
 * own `__presetOverrides` or `__config`.
 */
export function getBaseMixin(ref: MixinRef): DefinedMixin {
  if ("__presetOverrides" in ref || "__config" in ref) {
    return Object.getPrototypeOf(ref) as DefinedMixin;
  }
  return ref as DefinedMixin;
}

/** Whether a ref carries an own config value from `.with()` (vs. being used bare). */
function hasConfig(ref: MixinRef): boolean {
  return "__config" in ref;
}

/**
 * Two diamond paths reaching the same base would silently bake one config
 * closure and drop the other. Unlike presets (first-wins), config carries
 * values, so paths that would resolve differently are a build-time error;
 * paths that resolve identically dedup.
 *
 * Compatibility is decided on the value each ref would feed its resolver, which
 * is what `resolveConfigSurface` computes:
 * - With a schema, that is `schema.parse(configured ? value : undefined)`. So a
 *   bare ref and `.with({})` on a `.default({})` schema dedup (both parse to
 *   the defaults), and an omitted defaulted field is not a conflict. If exactly
 *   one path parses (e.g. the schema rejects `undefined`, making the bare path
 *   invalid), they resolve differently → conflict.
 * - Schemaless, the resolver receives the raw value and a bare ref is a
 *   mandatory-config error, so bare-vs-configured is a conflict and two
 *   configured refs compare by raw value.
 */
function assertConfigCompatible(
  existing: MixinRef,
  incoming: MixinRef,
  base: DefinedMixin
): void {
  if (existing === incoming) return;
  const hasA = hasConfig(existing);
  const hasB = hasConfig(incoming);
  const schema = base.__configDef?.schema;

  if (schema) {
    const a = schema.safeParse(hasA ? existing.__config : undefined);
    const b = schema.safeParse(hasB ? incoming.__config : undefined);
    if (a.success && b.success) {
      if (deepEqual(a.data, b.data)) return;
    } else if (!a.success && !b.success) {
      // Both invalid — a shared parse error surfaces at resolution.
      return;
    }
    // else: exactly one parses → they resolve differently → conflict below.
  } else {
    if (!hasA && !hasB) return; // both bare — a shared mandatory-config error
    if (hasA === hasB && deepEqual(existing.__config, incoming.__config)) return;
    // bare vs configured, or two differing values → conflict below.
  }

  throw new Error(
    `Conflicting config for mixin "${base.name}": the same mixin is ` +
    `used more than once with different configuration. Pass identical config, ` +
    `or configure it in a single place.`
  );
}

// ---------------------------------------------------------------------------
// Flatten mixins (transitive, deduplicated, dependency-ordered)
// ---------------------------------------------------------------------------

/** Dynamic uses entry — a function that resolves mixins at runtime. */
export type DynamicUsesResolver = (ctx: any) => readonly MixinRef[];

/** Result of flattening mixins — static refs + collected dynamic resolvers. */
export interface FlattenResult {
  /** Deduplicated, dependency-ordered static mixin refs. */
  staticRefs: MixinRef[];
  /** Dynamic uses entries collected from all traversed mixins. */
  dynamicResolvers: DynamicUsesResolver[];
}

/**
 * Flatten a list of MixinRef entries into a deduplicated, transitively
 * resolved list. Detects cycles. Returns mixins in dependency order
 * (dependencies before dependents).
 *
 * Dynamic entries (functions) encountered during traversal — either at the
 * top level or nested inside a mixin's `uses` — are collected separately.
 * They contribute context, tools and control tools at runtime, not resources at
 * build time.
 */
export function flattenMixins(
  refs: readonly MixinRef[]
): MixinRef[];
export function flattenMixins(
  refs: readonly MixinRef[],
  options: { collectDynamic: true }
): FlattenResult;
export function flattenMixins(
  refs: readonly MixinRef[],
  options?: { collectDynamic: boolean }
): MixinRef[] | FlattenResult {
  const seen = new Map<string, MixinRef>();
  const visiting = new Set<string>();
  const result: MixinRef[] = [];
  const dynamicResolvers: DynamicUsesResolver[] = [];

  function visit(ref: MixinRef): void {
    const base = getBaseMixin(ref);
    const name = base.name;

    if (visiting.has(name)) {
      throw new Error(
        `Mixin cycle detected: "${name}" depends on itself (transitively)`
      );
    }

    if (seen.has(name)) {
      const existing = seen.get(name)!;
      // Same base mixin reference → allowed (diamond dependency)
      if (getBaseMixin(existing) === base) {
        assertConfigCompatible(existing, ref, base);
        return;
      }
      // Different mixin, same name → error
      throw new Error(
        `Mixin name collision: "${name}" is declared by two different ` +
        `defineMixin() calls`
      );
    }

    visiting.add(name);

    // Visit transitive dependencies first (depth-first).
    // Dynamic uses (functions) are collected for runtime resolution.
    if (base.uses) {
      for (const dep of base.uses) {
        if (typeof dep === "function") {
          dynamicResolvers.push(dep);
        } else {
          visit(dep);
        }
      }
    }

    visiting.delete(name);
    seen.set(name, ref);
    result.push(ref);
  }

  for (const ref of refs) {
    visit(ref);
  }

  if (options?.collectDynamic) {
    return { staticRefs: result, dynamicResolvers };
  }
  return result;
}

// ---------------------------------------------------------------------------
// Resolve active presets
// ---------------------------------------------------------------------------

/**
 * Resolve which presets are active for a mixin, given any overrides
 * applied via .with(). Returns the final list of preset definitions
 * (with function-form overrides applied) ready for surface merging.
 */
export function resolveActivePresets(
  mixin: MixinRef
): Array<{ name: string; preset: PresetDef }> {
  const base = getBaseMixin(mixin);
  const rawPresets = base.__presetDefs as (Record<string, any> & { default?: string[] }) | undefined;
  if (!rawPresets) return [];

  const overrides: Record<string, boolean | ((preset: PresetDef) => Partial<PresetDef>)> =
    "__presetOverrides" in mixin
      ? ((mixin as ConfiguredMixin).__presetOverrides as any) ?? {}
      : {};

  const presetEntries = Object.entries(rawPresets).filter(
    ([k]) => k !== "default"
  ) as [string, PresetDef][];

  // Validate that override keys reference real presets
  for (const overrideKey of Object.keys(overrides)) {
    if (!presetEntries.some(([k]) => k === overrideKey)) {
      throw new Error(
        `Unknown preset "${overrideKey}" on mixin "${base.name}"`
      );
    }
  }

  const defaults: string[] =
    rawPresets.default ?? presetEntries.map(([k]) => k);

  const active: Array<{ name: string; preset: PresetDef }> = [];

  for (const [name, baseDef] of presetEntries) {
    const override = overrides[name];
    const isDefault = defaults.includes(name);
    const isActive =
      override === undefined
        ? isDefault
        : override === false
          ? false
          : true;

    if (!isActive) continue;

    let preset = baseDef;
    if (typeof override === "function") {
      const transformed = override(preset);
      preset = { ...preset, ...transformed };
    }

    active.push({ name, preset });
  }

  return active;
}

// ---------------------------------------------------------------------------
// Merged surface accumulator
// ---------------------------------------------------------------------------

/** Accumulator for merged mixin surfaces. */
export type MergedMixinSurface = {
  resources: Record<string, DeclaredResourceEntry> | undefined;
  sessionStateSchema: ZodTypeAny | undefined;
  requestStateSchema: ZodTypeAny | undefined;
  userStateSchema: ZodTypeAny | undefined;
  orgStateSchema: ZodTypeAny | undefined;
  sequencerStateSchema: ZodTypeAny | undefined;
  // FIX-914 PR2.
  /** Own-state contribution, merged across mixins. */
  stateSchema: ZodTypeAny | undefined;
  targetStateSchemas: Record<string, ZodTypeAny> | undefined;
  contextEntries: Array<PresetContextEntry>;
  toolEntries: Array<GeneratorTool[] | ((ctx: BlockContext) => GeneratorTool[] | Promise<GeneratorTool[]>)>;
  // FIX-1393.
  /** Fence-exempt control tools — see `PresetDef.controlTools`. */
  controlToolEntries: Array<GeneratorTool[] | ((ctx: BlockContext) => GeneratorTool[] | Promise<GeneratorTool[]>)>;
  // FIX-1613.
  /** History query entries — see `PresetDef.history`. In merge order. */
  historyEntries: Array<NonNullable<PresetDef["history"]>>;
  // FIX-2686.
  /** Tools a mixin turns off — see `PresetDef.disabledTools`. */
  disabledToolEntries: Array<NonNullable<PresetDef["disabledTools"]>>;
  // Generator-only singletons. Last-wins among mixins; block-level
  // setting wins over mixin (handled in the generator block factory).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: ResolvableModel<any, any> | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerOptions: ResolvableProviderOptions<any, any> | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  caching: ResolvableCachingConfig<any, any> | undefined;
};

export function createEmptyMergedSurface(): MergedMixinSurface {
  return {
    resources: undefined,
    sessionStateSchema: undefined,
    requestStateSchema: undefined,
    userStateSchema: undefined,
    orgStateSchema: undefined,
    sequencerStateSchema: undefined,
    stateSchema: undefined,
    targetStateSchemas: undefined,
    contextEntries: [],
    toolEntries: [],
    controlToolEntries: [],
    historyEntries: [],
    disabledToolEntries: [],
    model: undefined,
    providerOptions: undefined,
    caching: undefined,
  };
}

// ---------------------------------------------------------------------------
// Surface merging
// ---------------------------------------------------------------------------

/**
 * The preset keys only a generator takes: a mixin's prompt and model
 * surface. `mergeSurfaceInto` refuses each on any other block kind, and the
 * split that lands a fill-carrying mixin on two blocks turns off every
 * preset carrying one on the copy for the declaring block.
 */
export const GENERATOR_ONLY_PRESET_KEYS = [
  "context",
  "tools",
  "controlTools",
  "history",
  "disabledTools",
  "model",
  "providerOptions",
  "caching",
] as const satisfies readonly (keyof PresetDef)[];

/** The preset keys any block kind takes. */
const ANY_BLOCK_PRESET_KEYS = [
  "resources",
  "sessionStateSchema",
  "requestStateSchema",
  "userStateSchema",
  "orgStateSchema",
  "stateSchema",
  "targetStateSchemas",
  "hooks",
] as const satisfies readonly (keyof PresetDef)[];

/** The preset keys only a sequencer takes. */
const SEQUENCER_ONLY_PRESET_KEYS = ["sequencerStateSchema"] as const satisfies readonly (keyof PresetDef)[];

/**
 * Compile-time proof that every `PresetDef` key is classified: a key added
 * upstream lands in none of the three lists, `Exclude` stops being `never`,
 * and this alias fails to compile.
 */
type _EveryPresetKeyHasABlockKind = AssertNever<
  Exclude<
    keyof PresetDef,
    | (typeof GENERATOR_ONLY_PRESET_KEYS)[number]
    | (typeof ANY_BLOCK_PRESET_KEYS)[number]
    | (typeof SEQUENCER_ONLY_PRESET_KEYS)[number]
  >
>;
type AssertNever<T extends never> = T;

/**
 * Whether a preset carries fills: `hooks` set, with at least one point.
 * The one test the resolver, the split, the dynamic `uses` refusal and
 * Workforce's worker refusal share.
 */
export function presetFills(preset: Partial<PresetDef>): boolean {
  return preset.hooks !== undefined && Object.keys(preset.hooks).length > 0;
}

/**
 * Merge resource declarations from a surface into the accumulator.
 * Same reference → dedupe. Different reference, same accessor name → error.
 */
function mergeResourcesInto(
  target: Record<string, DeclaredResourceEntry> | undefined,
  source: Record<string, DeclaredResourceEntry>,
  mixinName: string,
  sourceLabel: string
): Record<string, DeclaredResourceEntry> {
  const merged = target ? { ...target } : {};
  for (const [name, resource] of Object.entries(source)) {
    const existing = merged[name];
    if (existing === undefined) {
      merged[name] = resource;
      continue;
    }
    if (existing === resource) continue;
    throw new Error(
      `Resource conflict in mixin "${mixinName}" (${sourceLabel}): ` +
      `accessor "${name}" is declared with different defineResource() references`
    );
  }
  return merged;
}

// see FIX-914 PR2.
/**
 * Merge Zod state schemas using z.object().extend() semantics.
 * Both schemas must be ZodObject instances for extend to work.
 *
 * NOTE: this silently last-wins on a duplicate field — the right policy for
 * session/request/user/org/sequencer scope schemas, where a later mixin
 * refining a field is intended. Own-state (`stateSchema`) deliberately does
 * NOT route through here: it uses `mergeOwnStateShapes` instead, which throws
 * on a duplicate field unless both sides are the same schema reference. Do not "simplify" own-state by pointing it at `extendSchema`
 * — the loud-collision behavior is the point.
 */
function extendSchema(
  existing: ZodTypeAny | undefined,
  incoming: ZodTypeAny
): ZodTypeAny {
  if (existing === undefined) return incoming;
  // Use extend for ZodObject types (preserves .pick/.omit/.partial)
  if (isZodObject(existing) && isZodObject(incoming)) {
    return (existing as ZodObject<ZodRawShape>).extend(
      (incoming as ZodObject<ZodRawShape>).shape
    );
  }
  // If not both ZodObject, just return incoming (last-wins)
  return incoming;
}

/**
 * Merge target state schemas. Same name + same reference → dedupe.
 * Same name + different reference → error.
 */
function mergeTargetsInto(
  target: Record<string, ZodTypeAny> | undefined,
  source: Record<string, ZodTypeAny>,
  mixinName: string,
  sourceLabel: string
): Record<string, ZodTypeAny> {
  const merged = target ? { ...target } : {};
  for (const [name, schema] of Object.entries(source)) {
    const existing = merged[name];
    if (existing === undefined) {
      merged[name] = schema;
      continue;
    }
    if (existing === schema) continue;
    throw new Error(
      `Target conflict in mixin "${mixinName}" (${sourceLabel}): ` +
      `"${name}" is declared with different schema references`
    );
  }
  return merged;
}

/**
 * Merge two own-state schemas field-by-field. A field declared by both sides
 * must be the SAME schema reference, or this throws — the same reference-
 * equality collision detection the sibling `mergeTargetsInto` /
 * `mergeResourcesInto` already use for their axes, and stricter than the
 * kind-only check `sequencerStateSchema` gets: two sources contributing the
 * same `ctx.self` field fail loud instead of one silently overwriting the other.
 *
 * Reference-equality (rather than a structural comparison) is deliberate — a
 * shallow structural check admits nested-object / parse-mode divergence that
 * `.extend()` then resolves last-wins, so the runtime schema and the
 * intersected `ctx.self` type disagree. Requiring identity is sound with no
 * such blind spots: two contributors that both want a field share the schema
 * definition (import one constant) or use distinct field names. Disjoint
 * fields merge cleanly via `.extend()`.
 *
 * Known limitation: `.extend()` keeps the base (`existing`) object's
 * unknown-key policy, so a non-default `.strict()` / `.passthrough()` /
 * `.catchall()` on the OTHER side isn't preserved through a merge. Own-state
 * is a plain field bag (`ctx.self.state.<field>`), so declare it with the
 * default object policy; a non-default policy on a merged own-state schema is
 * unsupported. A lone own-state schema (no second contributor) never reaches
 * this path and keeps its policy untouched.
 */
function mergeOwnStateShapes(
  existing: ZodTypeAny,
  incoming: ZodTypeAny,
  context: string
): ZodTypeAny {
  // Own state is addressed as `ctx.self.state.<field>`, so both sides must be
  // objects to merge field-by-field.
  if (!isZodObject(existing) || !isZodObject(incoming)) {
    throw new Error(
      `Own-state conflict (${context}): own-state schemas must both be z.object() to merge.`
    );
  }
  const existingShape = (existing as ZodObject<ZodRawShape>).shape;
  const incomingShape = (incoming as ZodObject<ZodRawShape>).shape;
  for (const key of Object.keys(incomingShape)) {
    if (key in existingShape && existingShape[key] !== incomingShape[key]) {
      throw new Error(
        `Own-state conflict (${context}): field "${key}" is declared by two sources with ` +
        `different schema references. Two contributors to the same ctx.self field must share ` +
        `the schema definition (reference one constant) or use distinct field names.`
      );
    }
  }
  return (existing as ZodObject<ZodRawShape>).extend(incomingShape);
}

/**
 * Merge own-state (`stateSchema`) contributions across mixins in the
 * accumulator. A same-name field from two mixins must be the same
 * schema reference or this throws — see `mergeOwnStateShapes`.
 */
function mergeOwnStateSchema(
  target: ZodTypeAny | undefined,
  source: ZodTypeAny,
  mixinName: string,
  sourceLabel: string
): ZodTypeAny {
  if (target === undefined) return source;
  return mergeOwnStateShapes(target, source, `mixin "${mixinName}" ${sourceLabel}`);
}

/**
 * Merge the mixin-contributed own-state schema (from `mergeMixins`)
 * with a block's own declared `stateSchema`. A same-name field declared by
 * both must be the same schema reference or this throws — see
 * `mergeOwnStateShapes`. Mirrors `mergeWithBlockResources`'s mixin-then-
 * block shape (and its reference-equality collision rule).
 */
export function mergeMixinOwnStateWithBlock(
  mixinStateSchema: ZodTypeAny | undefined,
  blockStateSchema: ZodTypeAny | undefined,
  blockName: string
): ZodTypeAny | undefined {
  if (mixinStateSchema === undefined) return blockStateSchema;
  if (blockStateSchema === undefined) return mixinStateSchema;
  return mergeOwnStateShapes(
    mixinStateSchema,
    blockStateSchema,
    `block "${blockName}" own stateSchema + mixin`
  );
}

/**
 * Merge a single surface (required or preset) into the accumulator.
 * Validates block-kind compatibility and throws clear errors.
 *
 * @param blockName The consuming block, named when two mixins'
 *   `sequencerStateSchema` disagree on a field's kind.
 */
export function mergeSurfaceInto(
  acc: MergedMixinSurface,
  surface: Partial<PresetDef>,
  blockKind: BlockKind,
  mixinName: string,
  presetName: string,
  sourceKind: "preset" | "config" = "preset",
  blockName = "sequencer"
): void {
  // How this surface is named in error messages: config surfaces report
  // "config" rather than a preset name (FIX-915); presets keep their name.
  const source = sourceKind === "config" ? "config" : `preset "${presetName}"`;

  // Hooks are read per preset by `mixinHookFills`, as the flow is built.
  // A config resolver's surface has no preset to name, so a fill there would
  // be dropped in silence: refuse it.
  if (sourceKind === "config" && surface.hooks !== undefined) {
    throw new Error(
      `Mixin "${mixinName}" config returns hooks. Put a mixin's fills in a preset ` +
      `(presets: { <name>: { hooks } }), so .with({ <name>: false }) can turn them off.`
    );
  }

  // The generator's surface is valid on a generator only.
  if (blockKind !== "generator") {
    for (const key of GENERATOR_ONLY_PRESET_KEYS) {
      if (surface[key] !== undefined) {
        throw new Error(
          `Mixin "${mixinName}" ${source} declares ${key}, ` +
          `but the consuming block is a ${blockKind}. ${key} is only valid on generator blocks.`
        );
      }
    }
  }

  // Resources — valid on all block kinds. Flat map; resource scope is
  // intrinsic via `defineResource({ scope })` (FIX-435).
  if (surface.resources) {
    acc.resources = mergeResourcesInto(
      acc.resources, surface.resources, mixinName, source
    );
  }

  // Scope state schemas — valid on all block kinds
  if (surface.sessionStateSchema) {
    acc.sessionStateSchema = extendSchema(acc.sessionStateSchema, surface.sessionStateSchema);
  }
  if (surface.requestStateSchema) {
    acc.requestStateSchema = extendSchema(acc.requestStateSchema, surface.requestStateSchema);
  }
  if (surface.userStateSchema) {
    acc.userStateSchema = extendSchema(acc.userStateSchema, surface.userStateSchema);
  }
  if (surface.orgStateSchema) {
    acc.orgStateSchema = extendSchema(acc.orgStateSchema, surface.orgStateSchema);
  }

  // Sequencer state — sequencer only
  if (surface.sequencerStateSchema) {
    if (blockKind !== "sequencer") {
      throw new Error(
        `Mixin "${mixinName}" ${source} declares sequencerStateSchema, ` +
        `but the consuming block is a ${blockKind}. sequencerStateSchema is only valid on sequencer blocks.`
      );
    }
    // Kind-checked: last-wins here would hand the earlier mixin a field
    // of the wrong kind.
    acc.sequencerStateSchema = acc.sequencerStateSchema === undefined
      ? surface.sequencerStateSchema
      : mergeSequencerStateRequirements(
          acc.sequencerStateSchema,
          surface.sequencerStateSchema,
          blockName,
          `mixin "${mixinName}"`
        );
  }

  // Own state — valid on all block kinds (FIX-914 PR2: any block can hold
  // its own state, so any block's mixin can contribute to it).
  if (surface.stateSchema) {
    acc.stateSchema = mergeOwnStateSchema(acc.stateSchema, surface.stateSchema, mixinName, source);
  }

  // Targets — valid on all block kinds
  if (surface.targetStateSchemas) {
    acc.targetStateSchemas = mergeTargetsInto(
      acc.targetStateSchemas, surface.targetStateSchemas, mixinName, source
    );
  }

  // The generator's surface. Each key is guarded once, above.
  if (surface.context !== undefined) {
    const entries = Array.isArray(surface.context)
      ? surface.context
      : [surface.context];
    acc.contextEntries.push(...entries);
  }
  // Fenced catalog tools, and fence-exempt control tools (FIX-1393).
  if (surface.tools !== undefined) acc.toolEntries.push(surface.tools);
  if (surface.controlTools !== undefined) acc.controlToolEntries.push(surface.controlTools);
  // History query (FIX-1613).
  if (surface.history !== undefined) acc.historyEntries.push(surface.history);
  if (surface.disabledTools !== undefined) acc.disabledToolEntries.push(surface.disabledTools);
  // Singletons: last-wins among mixins; the generator block factory
  // then prefers a block-level setting.
  if (surface.model !== undefined) acc.model = surface.model;
  if (surface.providerOptions !== undefined) acc.providerOptions = surface.providerOptions;
  if (surface.caching !== undefined) acc.caching = surface.caching;
}

// ---------------------------------------------------------------------------
// Hook fills a mixin's active presets carry
// ---------------------------------------------------------------------------

/** One active preset's fills, from a mixin a block lists in `uses`. */
export type MixinHookFills = {
  /** The mixin's name, for a refusal. */
  readonly mixin: string;
  /** The preset carrying them, for a refusal. */
  readonly preset: string;
  /** Hook name to the blocks that fill it, in order. */
  readonly hooks: HookFillsConfig;
};

/**
 * The fills a block's mixins carry, in `uses` order and, within one
 * mixin, in preset order. `caps` is the block's resolved list (flattened,
 * deduplicated, filtered by `itemVisibility`), so a mixin reached twice
 * fills once. The fill resolver reads these after the block's own `hooks`
 * config (epic ER-2); the block walks their blocks as children.
 *
 * @internal
 */
export function mixinHookFills(mixins: readonly MixinRef[]): MixinHookFills[] {
  const found: MixinHookFills[] = [];
  for (const mixin of mixins) {
    const base = getBaseMixin(mixin);
    for (const { name, preset } of resolveActivePresets(mixin)) {
      if (!presetFills(preset)) continue;
      for (const [point, list] of Object.entries(preset.hooks!)) {
        if (!Array.isArray(list)) {
          throw new Error(`Mixin "${base.name}" preset "${name}": hooks.${point} must be a list of blocks.`);
        }
      }
      found.push({ mixin: base.name, preset: name, hooks: preset.hooks! });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Resolve open config into a block surface
// ---------------------------------------------------------------------------

/**
 * Run a mixin's config resolver (from `defineMixin({ config })`) into
 * a partial block surface, if it declares one. Returns undefined for a
 * mixin with no config declaration.
 *
 * The config value is `schema.parse(rawConfig)` when a schema is declared, or
 * the raw config value passed to `.with()` when schemaless. A mixin meant to
 * be usable without config must declare a schema that accepts `undefined` at the top
 * level (e.g. `z.object({...}).default({})`); a schema that rejects `undefined`,
 * or a schemaless config, makes config mandatory and throws when omitted.
 * Resolver throws are wrapped with the mixin name.
 */
export function resolveConfigSurface(
  mixin: MixinRef,
  ctx: { presets: ReadonlySet<string>; blockKind: BlockKind }
): Partial<PresetDef> | undefined {
  const base = getBaseMixin(mixin);
  const configDef = base.__configDef;
  if (!configDef) return undefined;

  const configured = hasConfig(mixin);
  const rawConfig = configured ? mixin.__config : undefined;

  let configValue: unknown;
  if (configDef.schema) {
    const parsed = configDef.schema.safeParse(rawConfig);
    if (!parsed.success) {
      if (!configured) {
        throw new Error(
          `Mixin "${base.name}" requires configuration: call .with() ` +
          `on it (its config schema does not accept an absent value).`
        );
      }
      throw new Error(
        `Invalid config for mixin "${base.name}": ${parsed.error.message}`
      );
    }
    configValue = parsed.data;
  } else {
    // Schemaless config — configuring via .with() is mandatory (there is no default to fall
    // back to), so an absent value is a build-time error rather than passing
    // raw undefined to a resolver typed as receiving a value.
    if (!configured) {
      throw new Error(
        `Mixin "${base.name}" declares schemaless config and must be configured ` +
        `with .with().`
      );
    }
    configValue = rawConfig;
  }

  try {
    return configDef.resolve(configValue, {
      presets: ctx.presets,
      blockKind: ctx.blockKind,
    });
  } catch (err) {
    const message = errorText(err);
    throw new Error(
      `Config resolver for mixin "${base.name}" threw: ${message}`
    );
  }
}

// ---------------------------------------------------------------------------
// Merge all mixins into a surface accumulator
// ---------------------------------------------------------------------------

/**
 * Merge all flattened mixins (required + active presets + open config)
 * into a MergedMixinSurface. The caller is responsible for flattening
 * first.
 *
 * @param blockName The consuming block, for the sequencer-state conflict error.
 */
export function mergeMixins(
  mixins: readonly MixinRef[],
  blockKind: BlockKind,
  blockName?: string
): MergedMixinSurface {
  const acc = createEmptyMergedSurface();

  for (const mixin of mixins) {
    const base = getBaseMixin(mixin);

    // 1. Merge required surface
    mergeSurfaceInto(acc, base, blockKind, base.name, "<required>", "preset", blockName);

    // 2. Merge active preset surfaces
    const activePresets = resolveActivePresets(mixin);
    for (const { name: presetName, preset } of activePresets) {
      mergeSurfaceInto(acc, preset, blockKind, base.name, presetName, "preset", blockName);
    }

    // 3. Merge the open-config surface (after presets, so an explicit config
    //    value can win over this mixin's own preset defaults; the resolver
    //    sees which presets are active and owns override-vs-add semantics).
    const configSurface = resolveConfigSurface(mixin, {
      presets: new Set(activePresets.map((p) => p.name)),
      blockKind,
    });
    if (configSurface) {
      mergeSurfaceInto(acc, configSurface, blockKind, base.name, "<config>", "config", blockName);
    }
  }

  return acc;
}

// ---------------------------------------------------------------------------
// Org merged surface into block config fields
// ---------------------------------------------------------------------------

/**
 * Extract a DeclaredResources object from the merged surface,
 * suitable for passing to buildBlock().
 */
export function extractMergedResources(
  merged: MergedMixinSurface
): DeclaredResources | undefined {
  if (merged.resources === undefined || Object.keys(merged.resources).length === 0) {
    return undefined;
  }
  return { ...merged.resources };
}

/**
 * Merge the mixin surface's resources with the block's own declared
 * resources. Block-level wins on dedup (same reference = ok).
 */
export function mergeWithBlockResources(
  mixinResources: DeclaredResources | undefined,
  blockResources: DeclaredResources | undefined
): DeclaredResources | undefined {
  if (mixinResources === undefined) return blockResources;
  if (blockResources === undefined) return mixinResources;

  const merged: DeclaredResources = { ...mixinResources };
  for (const [name, resource] of Object.entries(blockResources)) {
    const existing = merged[name];
    if (existing === undefined || existing === resource) {
      merged[name] = resource;
      continue;
    }
    throw new Error(
      `Resource conflict: accessor "${name}" is declared with different ` +
      `defineResource() references. Use the same reference across blocks.`
    );
  }
  return merged;
}
