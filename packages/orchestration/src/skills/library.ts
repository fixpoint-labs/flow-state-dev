/**
 * `createSkillsLibrary()`: a shared catalog of skills (the resource collection plus its bundled
 * defaults, installed once) that each generator binds to with
 * `.with({ active, allowed, activeState, dynamicActivation })`. The binding carries the skills,
 * so a skill given to one generator never appears in another's context, and a runtime activation
 * is request-scoped by default.
 *
 * - `with({ active })`: statically preload these skills' bodies; a typo'd name fails at build.
 * - `with({ allowed, dynamicActivation: true })`: install the load tool so the agent can pull an
 *   `allowed` skill mid-turn. Storage defaults to the generator's own block state (installed by
 *   the binding); `activeState: { scope, field }` stores it at a named scope instead.
 *
 * The library seeds bundled `initialSkills` on a binding's first render. Inline-only.
 */

import { z } from "zod";
import { defineCapability, type DefinedCapability } from "@flow-state-dev/core";
import type {
  DeclaredResourceEntry,
  ResourceScope,
  InitialSkill,
  ToolCatalog,
} from "@flow-state-dev/core/types";
import type { CapabilityConfigResolveCtx } from "@flow-state-dev/core/capability";
import type {
  GeneratorTool,
  ItemVisibility,
  PresetDef,
} from "@flow-state-dev/core";
import { activeSkillStateSchema } from "./active-skill-state";
import {
  explicitActivationScopeSchema,
  type ActivationLocation,
  type ExplicitActivationScope,
} from "./activation-store";
import { buildSkillBindingReader } from "./binding-reader";
import {
  defineSkillsCollection,
  type DefineSkillsCollectionOptions,
} from "./collection";
import type { SkillsPartitionFn } from "./partition";
import {
  isInitialSkillsResolver,
  type InitialSkillsSource,
} from "./initial-skills";
import { buildLoadCatalogContext, createLoadSkillTool } from "./load-tool";
import { parseSkillMd, validateSkillName } from "./skill-md";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface SkillsLibraryOptions {
  /** Resource registry key for the skills collection. Default `"skills"`. */
  collection?: string;
  /** Tool catalog. Skills reference these by string key via `allowed-tools`. */
  catalog?: ToolCatalog;
  /**
   * Whether a bound skill's whole `catalog` registers on the generator. Default `true`. Declared
   * `allowed-tools` are validated either way; set `false` when the caller owns registration (e.g. a
   * worker's own `tools:` fence).
   */
  registerCatalogTools?: boolean;
  /**
   * Bundled defaults, seeded on a binding's first render. A function makes the catalog
   * per-execution (see {@link InitialSkillsSource}); binding a skill by name then throws, since
   * there is no build-time catalog to validate against.
   */
  initialSkills?: InitialSkillsSource;
  /** Scope the skills collection lives at. Default `"org"` (shared across users). */
  scope?: ResourceScope;
  /**
   * Collection sizing / mount-prefix overrides, plus `flowIsolation` to give every registered copy
   * of the declaring flow its own catalog.
   */
  collectionConfig?: Pick<
    DefineSkillsCollectionOptions,
    "maxInstances" | "prefix" | "flowIsolation"
  >;
  /**
   * Keep one catalog per partition: a function of the running context returning a server-derived
   * value. A run it returns `undefined` for reads and writes no partition's skills.
   * `flowIsolation` separates flow copies; this separates parties within one.
   */
  partitionBy?: SkillsPartitionFn;
  /**
   * Restrict bindings to blocks with a matching `itemVisibility`, e.g. so only the main agent in a
   * multi-agent pattern carries skills.
   */
  itemVisibility?: ItemVisibility | readonly ItemVisibility[];
}

/** The per-generator binding configuration (`skills.with({ ... })`). */
export interface SkillsBindingConfig {
  /** Statically preloaded skill names, injected from the start. Unknown names fail loud. */
  active?: string[];
  /**
   * Skill names the load tool may pull from; omit for the whole catalog. It grants none of their
   * declared `allowed-tools` (that renders as an intent note); with `activeState` it turns on
   * catalog registration.
   */
  allowed?: string[];
  /**
   * Where dynamic activations live. Omit for the generator's own block state (request-scoped,
   * private). Set `{ scope, field }` to share or persist them, or when an upstream matcher writes
   * it.
   */
  activeState?: {
    scope: ExplicitActivationScope;
    field: string;
  };
}

// ---------------------------------------------------------------------------
// Build-time skill index (from bundled defaults)
// ---------------------------------------------------------------------------

interface IndexedSkill {
  allowedTools?: string[];
  /** `disable-model-invocation` — the skill can't be exposed to the model. */
  disableModelInvocation?: boolean;
}

function indexInitialSkills(
  initialSkills: InitialSkill[] | undefined,
): Map<string, IndexedSkill> {
  const index = new Map<string, IndexedSkill>();
  for (const skill of initialSkills ?? []) {
    try {
      // The seeder skips an invalid or reserved name, so the index must too, or an `active` binding to
      // it would pass validation and render nothing.
      validateSkillName(skill.name);
      const parsed = parseSkillMd(skill.skillMd, { expectedName: skill.name });
      index.set(skill.name, {
        allowedTools: parsed.state.allowedTools,
        disableModelInvocation: parsed.state.disableModelInvocation,
      });
    } catch {
      // Skipped, so a binding to it fails loud as an unknown skill.
    }
  }
  return index;
}

// ---------------------------------------------------------------------------
// Config schema
// ---------------------------------------------------------------------------

const bindingConfigSchema = z
  .object({
    active: z.array(z.string()).optional(),
    allowed: z.array(z.string()).optional(),
    activeState: z
      .object({
        scope: explicitActivationScopeSchema,
        field: z.string().min(1),
      })
      .strict()
      .optional(),
  })
  // `.strict()` so a typo'd key fails loud instead of being silently stripped.
  .strict()
  // `.default({})` so a preset-only binding resolves.
  .default({});

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Create a shared skills library. Install it once (`uses: [skills]`), then bind
 * per generator via `skills.with({ ... })`.
 */
export function createSkillsLibrary(
  options: SkillsLibraryOptions = {},
): DefinedCapability {
  const collectionKey = options.collection ?? "skills";
  const catalog: ToolCatalog = options.catalog ?? {};
  const registerCatalogTools = options.registerCatalogTools ?? true;
  const scope: ResourceScope = options.scope ?? "org";
  const initialSkills = options.initialSkills;
  // A resolver has no build-time catalog to index; `assertKnownSkill` refuses first, naming it.
  const perExecutionCatalog = isInitialSkillsResolver(initialSkills);
  const index = indexInitialSkills(perExecutionCatalog ? undefined : initialSkills);

  const collectionPrefix = options.collectionConfig?.prefix ?? collectionKey;
  const mountPath = collectionPrefix;

  const skillsCollection = defineSkillsCollection({
    prefix: collectionPrefix,
    maxInstances: options.collectionConfig?.maxInstances,
    scope,
    ...(options.collectionConfig?.flowIsolation !== undefined
      ? { flowIsolation: options.collectionConfig.flowIsolation }
      : {}),
    ...(options.partitionBy !== undefined ? { partitionBy: options.partitionBy } : {}),
  });

  const resources: Record<string, DeclaredResourceEntry> = {
    [collectionKey]: skillsCollection,
  };

  // Assert a name is a known skill. With no bundled catalog that's an author error, not a reason to
  // skip validation and widen the tool surface.
  const assertKnownSkill = (name: string, where: "active" | "allowed"): void => {
    // Refused loudly under a resolver: there is no catalog to check against, and an absent guard
    // would be silent exactly where the catalog is least predictable.
    if (perExecutionCatalog) {
      throw new Error(
        `skills.with({ ${where}: [...] }) binds "${name}" by name, but ` +
          `createSkillsLibrary() was given \`initialSkills\` as a per-execution resolver, ` +
          `so there is no build-time catalog to validate the name against. Bindings under a ` +
          `resolver cannot name skills statically — activate them at runtime instead ` +
          `(an upstream matcher, the load tool, or code writing the binding's \`activeState\`).`,
      );
    }
    if (index.size === 0) {
      throw new Error(
        `skills.with({ ${where}: [...] }) binds "${name}" by name, but no bundled ` +
          `skills are available to validate against. Pass valid \`initialSkills\` to ` +
          `createSkillsLibrary() (an empty index also means every bundled skill failed to parse).`,
      );
    }
    if (!index.has(name)) {
      throw new Error(
        `skills.with({ ${where}: [...] }): unknown skill "${name}". ` +
          `Known skills: ${[...index.keys()].join(", ") || "(none)"}.`,
      );
    }
  };

  // Validate a bound skill's declared `allowed-tools` against the catalog. Author feedback only:
  // registration is the whole catalog, because the reader renders the live manifest an admin may
  // edit after seeding.
  const validateDeclaredTools = (name: string): void => {
    const declared = index.get(name)?.allowedTools;
    if (!declared) return;
    for (const key of declared) {
      if (!(key in catalog)) {
        throw new Error(
          `skills: skill "${name}" declares tool "${key}", which is not in the catalog`,
        );
      }
    }
  };

  const fullCatalog = (): GeneratorTool[] => Object.values(catalog) as GeneratorTool[];

  const resolve = (
    cfg: z.output<typeof bindingConfigSchema>,
    resolveCtx: CapabilityConfigResolveCtx,
  ): Partial<PresetDef> => {
    const active = cfg.active ?? [];
    for (const name of active) {
      assertKnownSkill(name, "active");
      validateDeclaredTools(name);
    }

    const location: ActivationLocation = cfg.activeState
      ? {
          kind: "explicit",
          scope: cfg.activeState.scope,
          field: cfg.activeState.field,
        }
      : { kind: "block" };

    const contributions: Partial<PresetDef> = {};
    // `tools` is the app-catalog grant a block's `tools:` fences; `controlTools` are framework
    // controls (the loader) the fence never touches.
    const tools: GeneratorTool[] = [];
    const controlTools: GeneratorTool[] = [];
    const contextEntries: PresetDef["context"] = [];

    // Reader — always contributed (renders static `active` + dynamic activeState).
    contextEntries.push(
      buildSkillBindingReader({
        collectionKey,
        mountPath,
        active,
        location,
        ...(initialSkills ? { initialSkills } : {}),
      }),
    );

    // Validate `allowed` names up front so a typo fails loud regardless of
    // which activation path (load tool / upstream matcher / code) feeds it.
    if (cfg.allowed) {
      for (const name of cfg.allowed) {
        assertKnownSkill(name, "allowed");
        validateDeclaredTools(name);
      }
    }

    const dynamic = resolveCtx.presets.has("dynamicActivation");
    const contributesRuntimeTools = dynamic || Boolean(cfg.activeState && cfg.allowed);

    // Whole-catalog dynamic mode: validate every bundled skill's declared tools. An unscoped explicit
    // activeState alone contributes no tools, or every catalog tool would be callable before any
    // skill is selected.
    if (dynamic && !cfg.allowed) {
      for (const [name, entry] of index) {
        if (entry.disableModelInvocation) continue;
        validateDeclaredTools(name);
      }
    }

    // Whenever a skill body can render, register the whole catalog as a safe superset, so a live
    // edit to `allowed-tools` never names an unregistered tool. `registerCatalogTools: false` skips
    // only this registration.
    if (registerCatalogTools && (active.length > 0 || contributesRuntimeTools)) {
      tools.push(...fullCatalog());
    }

    // `dynamicActivation` preset → install the load tool + catalog listing.
    if (dynamic) {
      // The loader is a control, not a catalog grant, and never exported, so a `tools:` fence can't
      // name it back in. Its description says where skill names come from, so it needs to know.
      const catalogInContext = resolveCtx.presets.has("catalogContext");
      controlTools.push(
        createLoadSkillTool({
          collectionKey,
          location,
          catalogInContext,
          ...(cfg.allowed ? { allowed: cfg.allowed } : {}),
          ...(initialSkills ? { initialSkills } : {}),
        }),
      );
      // The ambient catalog listing, behind a preset that ships on so an upgraded app's model still
      // knows its skills; an app with a long catalog turns it off once discovery is installed. Only
      // beside the load tool, which it names.
      if (catalogInContext) {
        contextEntries.push(
          buildLoadCatalogContext({
            collectionKey,
            ...(cfg.allowed ? { allowed: cfg.allowed } : {}),
            ...(initialSkills ? { initialSkills } : {}),
          }),
        );
      }
    }

    // Block-state default: contribute the generator's own `activeSkills` field (the load tool writes
    // it via `ctx.parent`; the reader reads `ctx.self`). A consumer that still declares it dedups via
    // the shared `activeSkillsArraySchema`. An explicit `activeState` is declared where it is
    // written, not here.
    if (location.kind === "block" && dynamic) {
      contributions.stateSchema = activeSkillStateSchema;
    }

    // De-dupe so a tool from both `active` and `allowed` is contributed once.
    if (tools.length > 0) contributions.tools = [...new Set(tools)];
    if (controlTools.length > 0) contributions.controlTools = [...new Set(controlTools)];

    // Group the reader + catalog under a single `<skills>` tag.
    contributions.context = [{ skills: contextEntries } as never];
    return contributions;
  };

  return defineCapability({
    name: "skills",
    itemVisibility: options.itemVisibility,
    resources,
    presets: {
      // Flag-only preset; the resolver reads `ctx.presets` to install the tool.
      dynamicActivation: {},
      /**
       * The ambient catalog listing in the prompt. Flag-only, **on by default**; turn it off
       * (`library.with({ catalogContext: false })`) once the discovery door is installed.
       */
      catalogContext: {},
      default: ["catalogContext"],
    },
    config: {
      schema: bindingConfigSchema,
      resolve,
    },
  });
}
