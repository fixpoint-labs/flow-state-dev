/**
 * Capability merge utilities.
 *
 * flattenCapabilities() — transitive resolution with cycle detection and diamond dedup.
 * resolveActivePresets() — determine which presets are active given overrides.
 * mergeCapabilitySurface() — merge a capability's required + preset surfaces into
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
  CapabilityConfigDef,
  CapabilityRef,
  ConfiguredCapability,
  DefinedCapability,
  PresetContextEntry,
  PresetDef,
} from "./types";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";
import type { HookFillsConfig } from "../hooks/define-hook";

// ---------------------------------------------------------------------------
// Base capability recovery (for diamond-dependency dedup)
// ---------------------------------------------------------------------------

/**
 * Recover the base defineCapability() reference from a potentially configured
 * capability — one that had `.with()` called on it. `.with()` produces a clone
 * exactly one hop from the base, however often it is chained, so a single
 * `Object.getPrototypeOf` recovers it. A ref is configured iff it carries an
 * own `__presetOverrides` or `__config`.
 */
export function getBaseCapability(ref: CapabilityRef): DefinedCapability {
  if ("__presetOverrides" in ref || "__config" in ref) {
    return Object.getPrototypeOf(ref) as DefinedCapability;
  }
  return ref as DefinedCapability;
}

/** Whether a ref carries an own config value from `.with()` (vs. being used bare). */
function hasConfig(ref: CapabilityRef): boolean {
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
  existing: CapabilityRef,
  incoming: CapabilityRef,
  base: DefinedCapability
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
    `Conflicting config for capability "${base.name}": the same capability is ` +
    `used more than once with different configuration. Pass identical config, ` +
    `or configure it in a single place.`
  );
}

// ---------------------------------------------------------------------------
// Flatten capabilities (transitive, deduplicated, dependency-ordered)
// ---------------------------------------------------------------------------

/** Dynamic uses entry — a function that resolves capabilities at runtime. */
export type DynamicUsesResolver = (ctx: any) => readonly CapabilityRef[];

/** Result of flattening capabilities — static refs + collected dynamic resolvers. */
export interface FlattenResult {
  /** Deduplicated, dependency-ordered static capability refs. */
  staticRefs: CapabilityRef[];
  /** Dynamic uses entries collected from all traversed capabilities. */
  dynamicResolvers: DynamicUsesResolver[];
}

/**
 * Flatten a list of CapabilityRef entries into a deduplicated, transitively
 * resolved list. Detects cycles. Returns capabilities in dependency order
 * (dependencies before dependents).
 *
 * Dynamic entries (functions) encountered during traversal — either at the
 * top level or nested inside a capability's `uses` — are collected separately.
 * They contribute context, tools and control tools at runtime, not resources at
 * build time.
 */
export function flattenCapabilities(
  refs: readonly CapabilityRef[]
): CapabilityRef[];
export function flattenCapabilities(
  refs: readonly CapabilityRef[],
  options: { collectDynamic: true }
): FlattenResult;
export function flattenCapabilities(
  refs: readonly CapabilityRef[],
  options?: { collectDynamic: boolean }
): CapabilityRef[] | FlattenResult {
  const seen = new Map<string, CapabilityRef>();
  const visiting = new Set<string>();
  const result: CapabilityRef[] = [];
  const dynamicResolvers: DynamicUsesResolver[] = [];

  function visit(ref: CapabilityRef): void {
    const base = getBaseCapability(ref);
    const name = base.name;

    if (visiting.has(name)) {
      throw new Error(
        `Capability cycle detected: "${name}" depends on itself (transitively)`
      );
    }

    if (seen.has(name)) {
      const existing = seen.get(name)!;
      // Same base capability reference → allowed (diamond dependency)
      if (getBaseCapability(existing) === base) {
        assertConfigCompatible(existing, ref, base);
        return;
      }
      // Different capability, same name → error
      throw new Error(
        `Capability name collision: "${name}" is declared by two different ` +
        `defineCapability() calls`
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
 * Resolve which presets are active for a capability, given any overrides
 * applied via .with(). Returns the final list of preset definitions
 * (with function-form overrides applied) ready for surface merging.
 */
export function resolveActivePresets(
  cap: CapabilityRef
): Array<{ name: string; preset: PresetDef }> {
  const base = getBaseCapability(cap);
  const rawPresets = base.__presetDefs as (Record<string, any> & { default?: string[] }) | undefined;
  if (!rawPresets) return [];

  const overrides: Record<string, boolean | ((preset: PresetDef) => Partial<PresetDef>)> =
    "__presetOverrides" in cap
      ? ((cap as ConfiguredCapability).__presetOverrides as any) ?? {}
      : {};

  const presetEntries = Object.entries(rawPresets).filter(
    ([k]) => k !== "default"
  ) as [string, PresetDef][];

  // Validate that override keys reference real presets
  for (const overrideKey of Object.keys(overrides)) {
    if (!presetEntries.some(([k]) => k === overrideKey)) {
      throw new Error(
        `Unknown preset "${overrideKey}" on capability "${base.name}"`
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

/** Accumulator for merged capability surfaces. */
export type MergedCapabilitySurface = {
  resources: Record<string, DeclaredResourceEntry> | undefined;
  sessionStateSchema: ZodTypeAny | undefined;
  requestStateSchema: ZodTypeAny | undefined;
  userStateSchema: ZodTypeAny | undefined;
  orgStateSchema: ZodTypeAny | undefined;
  sequencerStateSchema: ZodTypeAny | undefined;
  // FIX-914 PR2.
  /** Own-state contribution, merged across capabilities. */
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
  // Generator-only singletons. Last-wins among capabilities; block-level
  // setting wins over capability (handled in the generator block factory).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: ResolvableModel<any, any> | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providerOptions: ResolvableProviderOptions<any, any> | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  caching: ResolvableCachingConfig<any, any> | undefined;
};

export function createEmptyMergedSurface(): MergedCapabilitySurface {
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
    model: undefined,
    providerOptions: undefined,
    caching: undefined,
  };
}

// ---------------------------------------------------------------------------
// Surface merging
// ---------------------------------------------------------------------------

/**
 * The preset keys only a generator takes: a capability's prompt and model
 * surface. `mergeSurfaceInto` refuses each on any other block kind, and the
 * split that lands a fill-carrying capability on two blocks turns off every
 * preset carrying one on the copy for the declaring block.
 */
export const GENERATOR_ONLY_PRESET_KEYS = [
  "context",
  "tools",
  "controlTools",
  "history",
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
  capName: string,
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
      `Resource conflict in capability "${capName}" (${sourceLabel}): ` +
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
 * session/request/user/org/sequencer scope schemas, where a later capability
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
  capName: string,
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
      `Target conflict in capability "${capName}" (${sourceLabel}): ` +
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
 * Merge own-state (`stateSchema`) contributions across capabilities in the
 * accumulator. A same-name field from two capabilities must be the same
 * schema reference or this throws — see `mergeOwnStateShapes`.
 */
function mergeOwnStateSchema(
  target: ZodTypeAny | undefined,
  source: ZodTypeAny,
  capName: string,
  sourceLabel: string
): ZodTypeAny {
  if (target === undefined) return source;
  return mergeOwnStateShapes(target, source, `capability "${capName}" ${sourceLabel}`);
}

/**
 * Merge the capability-contributed own-state schema (from `mergeCapabilities`)
 * with a block's own declared `stateSchema`. A same-name field declared by
 * both must be the same schema reference or this throws — see
 * `mergeOwnStateShapes`. Mirrors `mergeWithBlockResources`'s capability-then-
 * block shape (and its reference-equality collision rule).
 */
export function mergeCapabilityOwnStateWithBlock(
  capStateSchema: ZodTypeAny | undefined,
  blockStateSchema: ZodTypeAny | undefined,
  blockName: string
): ZodTypeAny | undefined {
  if (capStateSchema === undefined) return blockStateSchema;
  if (blockStateSchema === undefined) return capStateSchema;
  return mergeOwnStateShapes(
    capStateSchema,
    blockStateSchema,
    `block "${blockName}" own stateSchema + capability`
  );
}

/**
 * Merge a single surface (required or preset) into the accumulator.
 * Validates block-kind compatibility and throws clear errors.
 *
 * @param blockName The consuming block, named when two capabilities'
 *   `sequencerStateSchema` disagree on a field's kind.
 */
export function mergeSurfaceInto(
  acc: MergedCapabilitySurface,
  surface: Partial<PresetDef>,
  blockKind: BlockKind,
  capName: string,
  presetName: string,
  sourceKind: "preset" | "config" = "preset",
  blockName = "sequencer"
): void {
  // How this surface is named in error messages: config surfaces report
  // "config" rather than a preset name (FIX-915); presets keep their name.
  const source = sourceKind === "config" ? "config" : `preset "${presetName}"`;

  // Hooks are read per preset by `capabilityHookFills`, as the flow is built.
  // A config resolver's surface has no preset to name, so a fill there would
  // be dropped in silence: refuse it.
  if (sourceKind === "config" && surface.hooks !== undefined) {
    throw new Error(
      `Capability "${capName}" config returns hooks. Put a capability's fills in a preset ` +
      `(presets: { <name>: { hooks } }), so .with({ <name>: false }) can turn them off.`
    );
  }

  // The generator's surface is valid on a generator only.
  if (blockKind !== "generator") {
    for (const key of GENERATOR_ONLY_PRESET_KEYS) {
      if (surface[key] !== undefined) {
        throw new Error(
          `Capability "${capName}" ${source} declares ${key}, ` +
          `but the consuming block is a ${blockKind}. ${key} is only valid on generator blocks.`
        );
      }
    }
  }

  // Resources — valid on all block kinds. Flat map; resource scope is
  // intrinsic via `defineResource({ scope })` (FIX-435).
  if (surface.resources) {
    acc.resources = mergeResourcesInto(
      acc.resources, surface.resources, capName, source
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
        `Capability "${capName}" ${source} declares sequencerStateSchema, ` +
        `but the consuming block is a ${blockKind}. sequencerStateSchema is only valid on sequencer blocks.`
      );
    }
    // Kind-checked: last-wins here would hand the earlier capability a field
    // of the wrong kind.
    acc.sequencerStateSchema = acc.sequencerStateSchema === undefined
      ? surface.sequencerStateSchema
      : mergeSequencerStateRequirements(
          acc.sequencerStateSchema,
          surface.sequencerStateSchema,
          blockName,
          `capability "${capName}"`
        );
  }

  // Own state — valid on all block kinds (FIX-914 PR2: any block can hold
  // its own state, so any block's capability can contribute to it).
  if (surface.stateSchema) {
    acc.stateSchema = mergeOwnStateSchema(acc.stateSchema, surface.stateSchema, capName, source);
  }

  // Targets — valid on all block kinds
  if (surface.targetStateSchemas) {
    acc.targetStateSchemas = mergeTargetsInto(
      acc.targetStateSchemas, surface.targetStateSchemas, capName, source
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
  // Singletons: last-wins among capabilities; the generator block factory
  // then prefers a block-level setting.
  if (surface.model !== undefined) acc.model = surface.model;
  if (surface.providerOptions !== undefined) acc.providerOptions = surface.providerOptions;
  if (surface.caching !== undefined) acc.caching = surface.caching;
}

// ---------------------------------------------------------------------------
// Hook fills a capability's active presets carry
// ---------------------------------------------------------------------------

/** One active preset's fills, from a capability a block lists in `uses`. */
export type CapabilityHookFills = {
  /** The capability's name, for a refusal. */
  readonly capability: string;
  /** The preset carrying them, for a refusal. */
  readonly preset: string;
  /** Hook name to the blocks that fill it, in order. */
  readonly hooks: HookFillsConfig;
};

/**
 * The fills a block's capabilities carry, in `uses` order and, within one
 * capability, in preset order. `caps` is the block's resolved list (flattened,
 * deduplicated, filtered by `itemVisibility`), so a capability reached twice
 * fills once. The fill resolver reads these after the block's own `hooks`
 * config (epic ER-2); the block walks their blocks as children.
 *
 * @internal
 */
export function capabilityHookFills(caps: readonly CapabilityRef[]): CapabilityHookFills[] {
  const found: CapabilityHookFills[] = [];
  for (const cap of caps) {
    const base = getBaseCapability(cap);
    for (const { name, preset } of resolveActivePresets(cap)) {
      if (!presetFills(preset)) continue;
      for (const [point, list] of Object.entries(preset.hooks!)) {
        if (!Array.isArray(list)) {
          throw new Error(`Capability "${base.name}" preset "${name}": hooks.${point} must be a list of blocks.`);
        }
      }
      found.push({ capability: base.name, preset: name, hooks: preset.hooks! });
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Resolve open config into a block surface
// ---------------------------------------------------------------------------

/**
 * Run a capability's config resolver (from `defineCapability({ config })`) into
 * a partial block surface, if it declares one. Returns undefined for a
 * capability with no config declaration.
 *
 * The config value is `schema.parse(rawConfig)` when a schema is declared, or
 * the raw config value passed to `.with()` when schemaless. A capability meant to
 * be usable without config must declare a schema that accepts `undefined` at the top
 * level (e.g. `z.object({...}).default({})`); a schema that rejects `undefined`,
 * or a schemaless config, makes config mandatory and throws when omitted.
 * Resolver throws are wrapped with the capability name.
 */
export function resolveConfigSurface(
  cap: CapabilityRef,
  ctx: { presets: ReadonlySet<string>; blockKind: BlockKind }
): Partial<PresetDef> | undefined {
  const base = getBaseCapability(cap);
  const configDef = base.__configDef;
  if (!configDef) return undefined;

  const configured = hasConfig(cap);
  const rawConfig = configured ? cap.__config : undefined;

  let configValue: unknown;
  if (configDef.schema) {
    const parsed = configDef.schema.safeParse(rawConfig);
    if (!parsed.success) {
      if (!configured) {
        throw new Error(
          `Capability "${base.name}" requires configuration: call .with() ` +
          `on it (its config schema does not accept an absent value).`
        );
      }
      throw new Error(
        `Invalid config for capability "${base.name}": ${parsed.error.message}`
      );
    }
    configValue = parsed.data;
  } else {
    // Schemaless config — configuring via .with() is mandatory (there is no default to fall
    // back to), so an absent value is a build-time error rather than passing
    // raw undefined to a resolver typed as receiving a value.
    if (!configured) {
      throw new Error(
        `Capability "${base.name}" declares schemaless config and must be configured ` +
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
      `Config resolver for capability "${base.name}" threw: ${message}`
    );
  }
}

// ---------------------------------------------------------------------------
// Merge all capabilities into a surface accumulator
// ---------------------------------------------------------------------------

/**
 * Merge all flattened capabilities (required + active presets + open config)
 * into a MergedCapabilitySurface. The caller is responsible for flattening
 * first.
 *
 * @param blockName The consuming block, for the sequencer-state conflict error.
 */
export function mergeCapabilities(
  caps: readonly CapabilityRef[],
  blockKind: BlockKind,
  blockName?: string
): MergedCapabilitySurface {
  const acc = createEmptyMergedSurface();

  for (const cap of caps) {
    const base = getBaseCapability(cap);

    // 1. Merge required surface
    mergeSurfaceInto(acc, base, blockKind, base.name, "<required>", "preset", blockName);

    // 2. Merge active preset surfaces
    const activePresets = resolveActivePresets(cap);
    for (const { name: presetName, preset } of activePresets) {
      mergeSurfaceInto(acc, preset, blockKind, base.name, presetName, "preset", blockName);
    }

    // 3. Merge the open-config surface (after presets, so an explicit config
    //    value can win over this capability's own preset defaults; the resolver
    //    sees which presets are active and owns override-vs-add semantics).
    const configSurface = resolveConfigSurface(cap, {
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
  merged: MergedCapabilitySurface
): DeclaredResources | undefined {
  if (merged.resources === undefined || Object.keys(merged.resources).length === 0) {
    return undefined;
  }
  return { ...merged.resources };
}

/**
 * Merge the capability surface's resources with the block's own declared
 * resources. Block-level wins on dedup (same reference = ok).
 */
export function mergeWithBlockResources(
  capResources: DeclaredResources | undefined,
  blockResources: DeclaredResources | undefined
): DeclaredResources | undefined {
  if (capResources === undefined) return blockResources;
  if (blockResources === undefined) return capResources;

  const merged: DeclaredResources = { ...capResources };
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
