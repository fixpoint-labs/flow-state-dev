// FIX-435.
/**
 * Internal: tier-config resolution.
 *
 * Resolves the user-facing tier configs (`working` / `episodic` / `semantic`
 * / `digest`, each accepting `true` for defaults) into the concrete shapes
 * the tier capabilities and lifecycle blocks consume. Shared between
 * `createMemoryCapability` (tier-capability construction) and `system()`
 * (lifecycle-block construction) so the defaulting logic lives in one place
 * and cannot drift between the two entry points.
 *
 * Resolution produces plain config objects — never `defineResource()`
 * references — so sharing it has no bearing on the
 * same-reference discipline (which governs resources, not configs).
 * Internal-only — not re-exported from the package index.
 */

import { resolveWorkingMemoryConfig } from '../working-memory-helpers'
import type { WorkingMemoryHelperConfig } from '../working-memory-helpers'
import {
  DEFAULT_EPISODIC_CONFIG,
  DEFAULT_CONSOLIDATION_CONFIG,
  DEFAULT_PRUNE_CONFIG,
  DEFAULT_DIGEST_CONFIG,
} from '../memory-system'
import type {
  WorkingMemorySystemConfig,
  EpisodicMemoryConfig,
  SemanticMemoryConfig,
  DigestSystemConfig,
  RelationsConfig,
} from '../memory-system'

/** Concrete episodic config after defaulting. */
export interface ResolvedEpisodicConfig {
  scope: 'user' | 'org'
  /** The tier's own `flowIsolation`; undefined takes the flow's default. */
  flowIsolation?: boolean
  significanceThreshold: number
  maxEpisodes: number
}

// FIX-745.
/**
 * Concrete relations (typed-edge graph) config after defaulting.
 * Present on `ResolvedSemanticConfig.relations` only when the relations tier is
 * enabled — absence means edges are disabled entirely.
 */
export interface ResolvedRelationsConfig {
  /** Curated relation vocabulary. When set, out-of-vocab edge types are dropped. */
  vocabulary?: string[]
  /** Max stored edges (forwarded to the framework edge slot). */
  maxEdges?: number
  /** Mint a node for an unknown edge endpoint instead of dropping the edge. Default false. */
  createImplicitEntities: boolean
}

/** Concrete semantic config after defaulting. */
export interface ResolvedSemanticConfig {
  scope: 'user' | 'org'
  /** The tier's own `flowIsolation`; undefined takes the flow's default. */
  flowIsolation?: boolean
  consolidation: {
    episodicThreshold: number
    onEviction: boolean
    minInterval: number
  }
  pruneThreshold: number
  /** Resolved relations config — undefined when the relations tier is disabled. */
  relations?: ResolvedRelationsConfig
}

/** Concrete digest config after defaulting. Scope is inherited from semantic. */
export interface ResolvedDigestConfig {
  scope: 'user' | 'org'
  /** Derived from the episodic and semantic tiers — see `digestFlowIsolation`. */
  flowIsolation?: boolean
  maxTokens: number
  topN: { facts: number; episodes: number }
}

/** The four resolved tier configs. Undefined tiers are omitted. */
export interface ResolvedMemoryConfigs {
  resolvedWorking: WorkingMemoryHelperConfig
  episodicConfig?: ResolvedEpisodicConfig
  semanticConfig?: ResolvedSemanticConfig
  digestConfig?: ResolvedDigestConfig
}

/** Subset of tier options both entry points share. */
export interface MemoryTierOptions {
  working: WorkingMemorySystemConfig | true
  episodic?: EpisodicMemoryConfig | true
  semantic?: SemanticMemoryConfig | true
  digest?: DigestSystemConfig | true
}

// FIX-745.
/**
 * Resolve the relations tier config. `undefined`/`false` disables
 * relations (returns `undefined` — no edge field, no behaviour). `true`
 * resolves to defaults; an object overrides selected fields.
 * `createImplicitEntities` defaults to false.
 */
function resolveRelationsConfig(
  relations: boolean | RelationsConfig | undefined,
): ResolvedRelationsConfig | undefined {
  if (!relations) return undefined
  const r: RelationsConfig = relations === true ? {} : relations
  return {
    ...(r.vocabulary ? { vocabulary: r.vocabulary } : {}),
    ...(r.maxEdges != null ? { maxEdges: r.maxEdges } : {}),
    createImplicitEntities: r.createImplicitEntities ?? false,
  }
}

/**
 * The digest's `flowIsolation`. A digest summarizes semantic facts and recent
 * episodes, so a digest shared across flows would show one flow's episodes to
 * another. It is isolated when either source is, shared only when both are,
 * and takes the flow's default otherwise.
 *
 * The digest sits at semantic's scope, so that default is semantic's. When
 * episodic sits at the other scope and sets nothing, its isolation comes from
 * the other flow flag, which the digest can't follow; it is isolated then.
 */
function digestFlowIsolation(
  episodic: { scope: 'user' | 'org'; flowIsolation?: boolean },
  semantic: { scope: 'user' | 'org'; flowIsolation?: boolean },
): boolean | undefined {
  if (episodic.flowIsolation === true || semantic.flowIsolation === true) return true
  if (episodic.flowIsolation === false && semantic.flowIsolation === false) return false
  if (episodic.flowIsolation === undefined && episodic.scope !== semantic.scope) return true
  return undefined
}

/**
 * Resolve the tier configs, applying defaults for `true` and omitted fields.
 *
 * Does NOT validate tier dependencies (semantic→episodic, digest→semantic) —
 * callers validate those up front so the error surfaces before any
 * construction. `digestConfig` is only produced when both `digest` and a
 * resolved `semanticConfig` are present (digest scope is inherited from
 * semantic).
 */
export function resolveMemoryConfigs(config: MemoryTierOptions): ResolvedMemoryConfigs {
  const resolvedWorking = resolveWorkingMemoryConfig(config.working === true ? undefined : config.working)

  const episodic = config.episodic === true ? {} : config.episodic
  const episodicConfig: ResolvedEpisodicConfig | undefined = episodic
    ? {
        scope: episodic.scope ?? DEFAULT_EPISODIC_CONFIG.scope,
        significanceThreshold: episodic.significanceThreshold ?? DEFAULT_EPISODIC_CONFIG.significanceThreshold,
        maxEpisodes: episodic.maxEpisodes ?? DEFAULT_EPISODIC_CONFIG.maxEpisodes,
        ...(episodic.flowIsolation !== undefined ? { flowIsolation: episodic.flowIsolation } : {}),
      }
    : undefined

  const semantic = config.semantic === true ? {} : config.semantic
  const semanticConfig: ResolvedSemanticConfig | undefined = semantic
    ? {
        scope: semantic.scope ?? episodicConfig?.scope ?? DEFAULT_EPISODIC_CONFIG.scope,
        consolidation: {
          episodicThreshold: semantic.consolidation?.episodicThreshold ?? DEFAULT_CONSOLIDATION_CONFIG.episodicThreshold,
          onEviction: semantic.consolidation?.onEviction ?? DEFAULT_CONSOLIDATION_CONFIG.onEviction,
          minInterval: semantic.consolidation?.minInterval ?? DEFAULT_CONSOLIDATION_CONFIG.minInterval,
        },
        pruneThreshold: semantic.pruneThreshold ?? DEFAULT_PRUNE_CONFIG.pruneThreshold,
        relations: resolveRelationsConfig(semantic.relations),
        ...(semantic.flowIsolation !== undefined ? { flowIsolation: semantic.flowIsolation } : {}),
      }
    : undefined

  const digestIsolation = episodicConfig && semanticConfig
    ? digestFlowIsolation(episodicConfig, semanticConfig)
    : undefined
  const digest = config.digest === true ? {} : config.digest
  const digestConfig: ResolvedDigestConfig | undefined = digest && semanticConfig
    ? {
        scope: semanticConfig.scope,
        ...(digestIsolation !== undefined ? { flowIsolation: digestIsolation } : {}),
        maxTokens: digest.maxTokens ?? DEFAULT_DIGEST_CONFIG.maxTokens,
        topN: {
          facts: digest.topN?.facts ?? DEFAULT_DIGEST_CONFIG.topN.facts,
          episodes: digest.topN?.episodes ?? DEFAULT_DIGEST_CONFIG.topN.episodes,
        },
      }
    : undefined

  return { resolvedWorking, episodicConfig, semanticConfig, digestConfig }
}
