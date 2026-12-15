// FIX-435.
/**
 * Composed memory capability factory.
 *
 * `createMemoryCapability(options)` builds the same `defineCapability` that
 * `system()` composes internally — four memory tiers, the recall tool, and
 * the orthogonal section presets — but without the write-side lifecycle
 * pipeline (capture, consolidation, prune, hygiene janitor). It is one of two
 * parallel entry points: reach for this factory when a flow only consumes
 * memory (context injection, recall, helpers); reach for `system()` when the
 * flow also captures into memory.
 *
 * The factory returns the capability with `sessionResources`, `userResources`,
 * `tiers`, and `recallToolBlock` attached on the same object (the
 * `createBashCapability` precedent of `DefinedCapability & { extension }`), so
 * the same `defineResource()` references travel with the capability and can be
 * registered at the flow level without divergence.
 */

import { defineCapability } from '@flow-state-dev/core'
import { answerCompleted } from '@flow-state-dev/core/internal'
import type { BlockDefinition, DefinedCapability, CapabilityRef } from '@flow-state-dev/core'
import type { Edge, NodeRef, TraversalOpts } from '@flow-state-dev/core/graph'
import { canonicalizeSubject, edgesOf } from './internal/helpers'

import {
  memorySystemResource,
  type WorkingMemorySystemConfig,
  type EpisodicMemoryConfig,
  type SemanticMemoryConfig,
  type DigestSystemConfig,
  type MemoryToolConfig,
  type HygieneConfig,
} from './memory-system'
import { workingMemoryResource } from './working-memory'
import { createEpisodicMemoryResource } from './episodic-memory'
import { createSemanticMemoryResource } from './semantic-memory'
import { createDigestMemoryResource } from './digest-memory'
import {
  createWorkingMemoryCapability,
  createEpisodicMemoryCapability,
  createSemanticMemoryCapability,
  createDigestMemoryCapability,
} from './capabilities'
import {
  createDigestEntry,
  createWorkingEntry,
  createSemanticEntry,
  createEpisodicEntry,
} from './formatter'
import { createRecallTool } from './tools/recall-tool'
import { createConnectTool } from './tools/connect-tool'
import { createLlmFilterStrategy } from './tools/strategies/llm-filter-strategy'
import { buildRecall } from './internal/recall'
import { resolveHygieneConfig } from './internal/hygiene-config'
import { resolveMemoryConfigs } from './internal/config'
import type { ResolvedMemoryConfigs } from './internal/config'
import type { ResolvedHygieneConfig } from './janitor-blocks'

/**
 * Options for `createMemoryCapability`. The subset of `MemorySystemConfig`
 * that drives capability construction; lifecycle-side options (`source`,
 * `name`, `inputSchema`) are intentionally excluded — they belong to `system()`.
 */
export interface CreateMemoryCapabilityOptions {
  /** Default model id (or fallback chain) for the recall tool's filter call. Required. */
  model: string | string[]
  /** Working memory config. `true` for defaults. Required. */
  working: WorkingMemorySystemConfig | true
  /** Episodic memory config. `true` for defaults. Omit to disable. */
  episodic?: EpisodicMemoryConfig | true
  /** Semantic memory config. `true` for defaults. Omit to disable. Requires episodic. */
  semantic?: SemanticMemoryConfig | true
  /** Digest tier config. `true` for defaults. Omit to disable. Requires semantic. */
  digest?: DigestSystemConfig | true
  /** Recall-tool config. Omit to use defaults (the `createLlmFilterStrategy` strategy). */
  tool?: MemoryToolConfig
  // FIX-411.
  /**
   * Memory hygiene configuration. Only the `confidenceDecay` slice
   * affects this capability — it drives recall ranking. Janitor scheduling is
   * a lifecycle concern owned by `system()`.
   */
  hygiene?: HygieneConfig | true | false
}

/** The resource maps a caller spreads into `defineFlow`'s `resources`. */
export interface MemoryCapabilityResources {
  sessionResources: {
    workingMemory: typeof workingMemoryResource
    memorySystem: typeof memorySystemResource
  }
  userResources: {
    episodicMemory?: ReturnType<typeof createEpisodicMemoryResource>
    semanticMemory?: ReturnType<typeof createSemanticMemoryResource>
    digestMemory?: ReturnType<typeof createDigestMemoryResource>
  }
}

/**
 * The composed memory capability returned by `createMemoryCapability`.
 *
 * Extends `DefinedCapability` with the typed resource maps, the per-tier
 * capabilities, and the recall tool block. Install via `uses: [memCap]` on a
 * generator; register `{ ...memCap.sessionResources, ...memCap.userResources }`
 * on the flow.
 *
 * For type-safe resource access, use `sessionResources` / `userResources` —
 * `tiers.*.resources` is typed broadly (`DeclaredResourceEntry`) and is only
 * for installing a single tier in isolation via `uses: [memCap.tiers.working]`.
 */
export interface MemoryCapability extends DefinedCapability {
  readonly sessionResources: MemoryCapabilityResources['sessionResources']
  readonly userResources: MemoryCapabilityResources['userResources']
  readonly tiers: {
    working: CapabilityRef
    episodic?: CapabilityRef
    semantic?: CapabilityRef
    digest?: CapabilityRef
  }
  readonly recallToolBlock: ReturnType<typeof createRecallTool>
  // FIX-745.
  /**
   * The `memory/connect` relation-graph tool — present only when the relations
   * tier is enabled. `undefined` when relations are off.
   */
  readonly connectToolBlock?: ReturnType<typeof createConnectTool>
}

/**
 * The composed capability plus the intermediate values its construction
 * produced. Returned by `buildMemoryCapability` so `system()` can reuse the
 * resolved configs, hygiene, and recall helper in a single pass rather than
 * re-resolving them. Internal to the package — `createMemoryCapability` is the
 * public entry and returns only `capability`.
 */
export interface BuiltMemoryCapability {
  capability: MemoryCapability
  /** Resolved tier configs — the same the lifecycle blocks in `system()` need. */
  resolved: ResolvedMemoryConfigs
  /** Resolved hygiene config (`false` when disabled). */
  hygiene: false | ResolvedHygieneConfig
  /** The standalone cross-store recall helper wired into `fns.recall`. */
  recall: ReturnType<typeof buildRecall>
}

/**
 * Build the composed memory capability and return it alongside the resolved
 * configs, hygiene, and recall helper produced along the way.
 *
 * Validates tier dependencies (semantic requires episodic, digest requires
 * semantic) and the required `model` up front, then constructs the tier
 * capabilities, the recall tool, and the `defineCapability` with five
 * orthogonal section presets (`digest`, `working`, `semantic`, `episodic`,
 * `recall`; defaults `['digest', 'working', 'recall']`).
 *
 * Internal — exported for `system()` so it can reuse the intermediate values
 * without re-resolving. Not re-exported from the package index; external
 * callers use `createMemoryCapability`.
 */
export function buildMemoryCapability(
  options: CreateMemoryCapabilityOptions,
  /**
   * Builds the block the `capture` preset puts on `answerCompleted`, from the
   * resolved configs, hygiene and resources this function makes first.
   * `system()` passes one; `createMemoryCapability` does not, so its
   * capability has no `capture` preset and places on any block. Called
   * exactly once, synchronously, before the capability is defined.
   */
  buildCapture?: (parts: {
    resolved: ResolvedMemoryConfigs
    hygiene: false | ResolvedHygieneConfig
    userResources: MemoryCapabilityResources['userResources']
  }) => BlockDefinition<any, any>,
): BuiltMemoryCapability {
  // Validate: semantic requires episodic
  if (options.semantic && !options.episodic) {
    throw new Error('Semantic memory requires episodic memory to be configured')
  }

  // Validate: digest requires semantic
  if (options.digest && !options.semantic) {
    throw new Error('Digest requires semantic memory to be configured')
  }

  // Relations nest under `semantic`, so "relations require semantic" is already
  // enforced structurally, and "relations require episodic" is covered by the
  // semantic-requires-episodic guard above (relations can't be set without
  // semantic). No separate relations guard is needed.

  // Validate: model is required for the recall tool's filter strategy.
  // TypeScript enforces this at compile time; this guard catches untyped callers.
  if (options.model == null || (Array.isArray(options.model) && options.model.length === 0)) {
    throw new Error('createMemoryCapability requires a `model` for the recall tool')
  }

  const resolved = resolveMemoryConfigs(options)
  const { resolvedWorking, episodicConfig, semanticConfig, digestConfig } = resolved

  // Resolve hygiene — only the confidence-decay slice is consumed here (recall
  // ranking). Janitor scheduling is acted on by `system()`, not the capability.
  const hygiene = resolveHygieneConfig(options.hygiene)

  // Create tier capabilities FIRST — these own the resource references.
  const wmCapability = createWorkingMemoryCapability(resolvedWorking)

  const epCapability = episodicConfig
    ? createEpisodicMemoryCapability({
        scope: episodicConfig.scope,
        flowIsolation: episodicConfig.flowIsolation,
        maxEpisodes: episodicConfig.maxEpisodes,
      })
    : undefined

  const semCapability = semanticConfig
    ? createSemanticMemoryCapability({
        scope: semanticConfig.scope,
        flowIsolation: semanticConfig.flowIsolation,
        // Relations tier (FIX-745): when resolved, create the resource with a
        // typed-edge slot. We forward ONLY `maxEdges` to the core slot.
        // Vocabulary enforcement is owned by memory's `applyEdges`, which
        // pre-filters out-of-vocab edge types with a drop+warn before they ever
        // reach `edges.add` — forwarding `vocabulary` here too would arm the
        // core slot's throw-on-out-of-vocab path, a second, conflicting failure
        // mode. `createImplicitEntities` is a write-path concern read from
        // `semanticConfig.relations`. The core slot's `vocabulary` feature is
        // intact for other consumers; memory simply doesn't use it.
        ...(semanticConfig.relations
          ? {
              edges: {
                ...(semanticConfig.relations.maxEdges != null ? { maxEdges: semanticConfig.relations.maxEdges } : {}),
              },
            }
          : {}),
      })
    : undefined

  const digestCapability = digestConfig
    ? createDigestMemoryCapability({ scope: digestConfig.scope, flowIsolation: digestConfig.flowIsolation })
    : undefined

  // Extract typed resource references from the tier capabilities. Cast
  // required: capability types store resources as DeclaredResourceEntry
  // (broad), but callers want the specific resource types.
  const episodicResource = epCapability
    ? epCapability.resources!.episodicMemory as ReturnType<typeof createEpisodicMemoryResource>
    : undefined

  const semanticResource = semCapability
    ? semCapability.resources!.semanticMemory as ReturnType<typeof createSemanticMemoryResource>
    : undefined

  const digestResource = digestCapability
    ? digestCapability.resources!.digestMemory as ReturnType<typeof createDigestMemoryResource>
    : undefined

  // Build the recall tool (FIX-409). The strategy uses a single model id (no
  // fallback chain); pick the primary entry when `model` is an array. Callers
  // override explicitly via `tool.model`.
  const toolConfig = options.tool ?? {}
  const fallbackPrimary = Array.isArray(options.model) ? options.model[0] : options.model
  const recallStrategy = toolConfig.strategy ?? createLlmFilterStrategy({
    model: toolConfig.model ?? fallbackPrimary,
  })
  const recallToolBlock = createRecallTool({
    strategy: recallStrategy,
    defaults: toolConfig.defaults,
  })

  // Relations tier (FIX-745, read-side): build the connect tool only when
  // relations is enabled. Gating here (rather than always building + toggling
  // off) keeps the disabled path free of the tool block entirely.
  const relationsEnabled = !!semanticConfig?.relations
  const connectToolBlock = relationsEnabled ? createConnectTool() : undefined

  const recall = buildRecall(resolved, hygiene)

  const userResources: MemoryCapabilityResources['userResources'] = {
    ...(episodicResource ? { episodicMemory: episodicResource } : {}),
    ...(semanticResource ? { semanticMemory: semanticResource } : {}),
    ...(digestResource ? { digestMemory: digestResource } : {}),
  }

  // The write half, built on the same resources before the capability that
  // carries it as its `capture` preset.
  const captureBlock = buildCapture?.({ resolved, hygiene, userResources })

  // Compose the unified memory capability
  const capUses: CapabilityRef[] = [wmCapability]
  if (epCapability) capUses.push(epCapability)
  if (semCapability) capUses.push(semCapability)
  if (digestCapability) capUses.push(digestCapability)

  const composedCapability = defineCapability({
    name: 'memory' as const,
    uses: capUses,
    resources: { memorySystem: memorySystemResource },
    fns: (ctx: any) => {
      // Edge API is present only when the relations tier installed an edge slot
      // on the semantic resource. All relation helpers degrade to empty/null
      // when it is absent (relations disabled), so callers can invoke them
      // unconditionally.
      const edges = edgesOf(ctx)
      return {
        /** Cross-store recall — queries all configured stores, deduplicates, ranks by relevance. */
        recall: (cue?: string) => recall(ctx, cue),
        // FIX-745.
        /**
         * Direct neighbour edges around `entity` — exactly 1 hop (relations
         * tier). Returns `[]` when relations are disabled. Entity is
         * canonicalized (trim + lowercase) to match stored edge endpoints. For a
         * multi-hop neighbourhood use `egoGraph(entity, { depth })`; `depth` is
         * intentionally not accepted here.
         */
        connections: (entity: string, opts?: Omit<TraversalOpts, 'depth'>): Edge[] =>
          edges ? edges.neighbors(canonicalizeSubject(entity) as NodeRef, opts) : [],
        /**
         * Shortest-path edges between two entities, or `null` if unreachable /
         * relations disabled. Endpoints are canonicalized.
         */
        relate: (from: string, to: string, opts?: TraversalOpts): Edge[] | null =>
          edges
            ? edges.shortestPath(canonicalizeSubject(from) as NodeRef, canonicalizeSubject(to) as NodeRef, opts)
            : null,
        /**
         * Full ego graph (`{ nodes, edges }`) around `entity`. Returns an empty
         * graph when relations are disabled. Entity is canonicalized.
         */
        egoGraph: (entity: string, opts?: TraversalOpts): { nodes: NodeRef[]; edges: Edge[] } =>
          edges ? edges.egoGraph(canonicalizeSubject(entity) as NodeRef, opts) : { nodes: [], edges: [] },
      }
    },
    presets: {
      /**
       * Inject the rolling digest into the prompt under
       * `<memory><digest>…</digest></memory>`. Default-on. No-op when no
       * digest tier is configured — the entry's function returns `undefined`
       * and the framework drops the section.
       */
      digest: digestConfig
        ? { context: { memory: createDigestEntry() } }
        : {},
      /**
       * Inject working-memory entries under
       * `<memory><working>…</working></memory>`. Default-on. Working memory
       * is the base tier, so this is always wired when memory is enabled.
       */
      working: {
        context: { memory: createWorkingEntry() },
      },
      /**
       * Inject the top-N semantic facts under
       * `<memory><semantic>…</semantic></memory>`. Default-off. Uses a fixed
       * default top-N; reach for `createMemoryContextFormatter` directly for a
       * custom limit. No-op when no semantic tier is configured.
       */
      semantic: semanticConfig
        ? { context: { memory: createSemanticEntry() } }
        : {},
      /**
       * Inject the most-recent episodes under
       * `<memory><episodic>…</episodic></memory>`. Default-off. Uses a fixed
       * default count; reach for `createMemoryContextFormatter` directly for a
       * custom limit. No-op when no episodic tier is configured.
       */
      episodic: episodicConfig
        ? { context: { memory: createEpisodicEntry() } }
        : {},
      /**
       * Install the `memory/recall` tool so the model can search semantic
       * facts and past episodes on demand. Default-on. No-op when neither
       * episodic nor semantic is configured (recall has nothing to search).
       */
      recall: {
        context: { memory: {
          additional: "There are additional memories available then what are included within this context. Use the memory_recall tool to access them when you are being asked for information that is not already included in this context, or in which there might be more useful information available. Before saying you don’t know, check memory for any relevant context first."
        }},
        tools: () => [recallToolBlock],
      },
      // FIX-745.
      /**
       * Install the `memory/connect` tool so the model can traverse relation
       * edges between entities. Default-on when the relations tier is
       * enabled; an empty no-op preset otherwise so toggling it on a
       * relations-disabled memory is harmless.
       */
      connect: connectToolBlock
        ? { tools: () => [connectToolBlock] }
        : {},
      /**
       * Record each answer into memory: the capture pipeline fills
       * `answerCompleted`, whose hook block the block running the answer places.
       * Default-on, on `system()`'s capability only. `.with({ capture: false })`
       * turns the write half off. A block listing memory with capture on that
       * places no `answerCompleted` hook block is refused as the flow is built.
       */
      // Typed out of the preset keys: present on `system()`'s capability only.
      ...((captureBlock ? { capture: { hooks: { [answerCompleted.name]: [captureBlock] } } } : {}) as Record<never, never>),
      // Connect joins the default-on set only when relations is enabled;
      // capture whenever the capability carries it.
      default: [
        'digest',
        'working',
        'recall',
        ...(relationsEnabled ? ['connect'] : []),
        ...(captureBlock ? ['capture'] : []),
      ],
    },
  })

  const sessionResources: MemoryCapabilityResources['sessionResources'] = {
    workingMemory: workingMemoryResource,
    memorySystem: memorySystemResource,
  }

  const tiers: MemoryCapability['tiers'] = {
    working: wmCapability,
    ...(epCapability ? { episodic: epCapability } : {}),
    ...(semCapability ? { semantic: semCapability } : {}),
    ...(digestCapability ? { digest: digestCapability } : {}),
  }

  const capability = Object.assign(composedCapability, {
    sessionResources,
    userResources,
    tiers,
    recallToolBlock,
    ...(connectToolBlock ? { connectToolBlock } : {}),
  }) as MemoryCapability

  return { capability, resolved, hygiene, recall }
}

/**
 * Build the composed memory capability for the configured tiers.
 *
 * One of two parallel entry points (see `system()`). Returns a
 * `DefinedCapability` extended with `sessionResources`, `userResources`,
 * `tiers`, and `recallToolBlock` — install it on a generator with
 * `uses: [mem]` and register `{ ...mem.sessionResources, ...mem.userResources }`
 * on the flow.
 */
export function createMemoryCapability(
  options: CreateMemoryCapabilityOptions,
): MemoryCapability {
  return buildMemoryCapability(options).capability
}
