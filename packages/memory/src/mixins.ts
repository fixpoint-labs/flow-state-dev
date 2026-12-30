/**
 * Memory mixins — defineMixin() surfaces for the memory subsystems.
 *
 * Each memory tier (working, episodic, semantic) is packaged as an independent
 * mixin. Blocks declare `uses: [workingMemoryMixin]` to auto-install
 * resources and gain typed helpers via `ctx.fns.workingMemory.*`.
 *
 * Factory functions allow custom config. Default instances use standard defaults.
 * The composed `memory` mixin is created by `memory.system()` — see
 * memory-system.ts for the composition layer.
 */

import { defineMixin } from '@flow-state-dev/core'

import { workingMemoryResource } from './working-memory'
import {
  resolveWorkingMemoryConfig,
  add,
  evict,
  pin,
  unpin,
  refresh,
  advance,
  items,
  formatForContext,
} from './working-memory-helpers'
import type { WorkingMemoryHelperConfig, AddEntryInput } from './working-memory-helpers'

import { createEpisodicMemoryResource } from './episodic-memory'
import type { MemoryResourceOptions } from './resource-options'
import { encode, recent, markConsolidated } from './episodic-memory-helpers'
import type { EncodeEpisodeInput } from './episodic-memory-helpers'

import { createSemanticMemoryResource } from './semantic-memory'
import type { SemanticFact } from './semantic-memory'
import type { EdgeSlotConfig } from '@flow-state-dev/core/graph'
import { addFact, updateFact, reinforce, removeFact, allFacts, query } from './semantic-memory-helpers'

import { createDigestMemoryResource } from './digest-memory'

// ---------------------------------------------------------------------------
// Working Memory Mixin
// ---------------------------------------------------------------------------

/**
 * Create a working memory mixin with custom config.
 *
 * Declares `workingMemory` session resource and exposes typed helpers
 * via `ctx.fns.workingMemory`. No presets — works on all block kinds.
 *
 * For generator context injection, use `workingMemoryContextFormatter`
 * in the generator's `context` array alongside this mixin.
 */
export function createWorkingMemoryMixin(config?: WorkingMemoryHelperConfig) {
  const resolved = resolveWorkingMemoryConfig(config)

  return defineMixin({
    name: 'workingMemory' as const,
    resources: { workingMemory: workingMemoryResource },
    fns: (ctx) => {
      const ref = ctx.resources.workingMemory
      return {
        /** Add an entry. Lowest-salience non-pinned entry is evicted if at capacity. */
        add: (entry: AddEntryInput) => add(ref, entry, resolved),
        /** Remove an entry by ID. Overrides pin status. */
        evict: (id: string) => evict(ref, id),
        /** Pin an entry to protect from auto-eviction. */
        pin: (id: string) => pin(ref, id, resolved),
        /** Unpin an entry. */
        unpin: (id: string) => unpin(ref, id),
        /** Refresh an entry — reset access turn, recompute salience. */
        refresh: (id: string) => refresh(ref, id, resolved),
        /** Advance turn counter by 1, recomputing salience for all entries. */
        tick: () => advance(ref, resolved),
        /** Get current entries sorted by salience (highest first). */
        items: () => items(ref),
        /** Format current entries for LLM context (bullet list). */
        format: () => formatForContext(ref),
      }
    },
  })
}

/** Working memory mixin with default config (capacity 7, power-law decay). */
export const workingMemoryMixin = createWorkingMemoryMixin()

// ---------------------------------------------------------------------------
// Episodic Memory Mixin
// ---------------------------------------------------------------------------

/** Config for episodic memory mixin. */
export interface EpisodicMemoryMixinConfig extends MemoryResourceOptions {
  /** Resource scope. Default: 'user'. */
  scope?: 'user' | 'org'
  /** Max episodes to retain. Default: 200. */
  maxEpisodes?: number
}

/**
 * Create an episodic memory mixin.
 *
 * Declares `episodicMemory` resource in the configured scope and exposes
 * typed helpers via `ctx.fns.episodicMemory`.
 */
export function createEpisodicMemoryMixin(config?: EpisodicMemoryMixinConfig) {
  const scope = config?.scope ?? 'user'
  const maxEpisodes = config?.maxEpisodes ?? 200

  const resource = createEpisodicMemoryResource(scope, { flowIsolation: config?.flowIsolation })

  return defineMixin({
    name: 'episodicMemory' as const,
    resources: { episodicMemory: resource },
    fns: (ctx) => {
      const ref = ctx.resources.episodicMemory
      return {
        /** Encode a new episode. Auto-evicts oldest when over capacity. */
        encode: (episode: EncodeEpisodeInput) => encode(ref, episode, maxEpisodes),
        /** Get recent episodes sorted by turn (most recent first). */
        recent: (limit?: number) => recent(ref, limit),
        /** Mark episodes as consolidated (promoted to semantic memory). */
        markConsolidated: (episodeIds: string[]) => markConsolidated(ref, episodeIds),
      }
    },
  })
}

/** Episodic memory mixin with default config (user-scoped, 200 max episodes). */
export const episodicMemoryMixin = createEpisodicMemoryMixin()

// ---------------------------------------------------------------------------
// Semantic Memory Mixin
// ---------------------------------------------------------------------------

/** Config for semantic memory mixin. */
export interface SemanticMemoryMixinConfig extends MemoryResourceOptions {
  /** Resource scope. Default: 'user'. */
  scope?: 'user' | 'org'
  // FIX-745.
  /**
   * Edge-slot config for the relations tier. When set, the semantic
   * resource is created with a typed-edge graph (`edges` field + `.edges` API).
   * Omit to disable relations (no edge field, no behaviour change).
   */
  edges?: EdgeSlotConfig
}

/** Input type for adding a new semantic fact via mixin helpers. */
export type AddSemanticFactInput = Omit<
  SemanticFact,
  'id' | 'extractedAt' | 'lastReinforced' | 'reinforcementCount' | 'subject'
> & { subject?: string }

/**
 * Create a semantic memory mixin.
 *
 * Declares `semanticMemory` resource in the configured scope and exposes
 * typed helpers via `ctx.fns.semanticMemory`.
 */
export function createSemanticMemoryMixin(config?: SemanticMemoryMixinConfig) {
  const scope = config?.scope ?? 'user'

  const resource = createSemanticMemoryResource(scope, config?.edges, { flowIsolation: config?.flowIsolation })

  return defineMixin({
    name: 'semanticMemory' as const,
    resources: { semanticMemory: resource },
    fns: (ctx) => {
      const ref = ctx.resources.semanticMemory
      return {
        /** Add a new semantic fact. */
        addFact: (fact: AddSemanticFactInput) => addFact(ref, fact),
        /** Update an existing fact's content. */
        updateFact: (factId: string, newContent: string, sourceEpisodeIds: string[], newConfidence?: number) =>
          updateFact(ref, factId, newContent, sourceEpisodeIds, newConfidence),
        /** Reinforce a fact — bump confidence and provenance. */
        reinforce: (factId: string, sourceEpisodeIds: string[], confidenceBoost?: number) =>
          reinforce(ref, factId, sourceEpisodeIds, confidenceBoost),
        /** Remove a fact by ID. */
        removeFact: (factId: string) => removeFact(ref, factId),
        /** Get all facts, sorted by reinforcement count. */
        allFacts: (subject?: string) => allFacts(ref, subject),
        /** Query facts by keyword relevance. */
        query: (q: string, limit?: number, subject?: string) => query(ref, q, limit, subject),
      }
    },
  })
}

/** Semantic memory mixin with default config (user-scoped). */
export const semanticMemoryMixin = createSemanticMemoryMixin()

// ---------------------------------------------------------------------------
// Digest Memory Mixin
// ---------------------------------------------------------------------------

/**
 * Config for digest memory mixin. `system()` derives `flowIsolation` from
 * the episodic and semantic tiers; a caller composing tiers by hand sets it to
 * `true` whenever either source is isolated.
 */
export interface DigestMemoryMixinConfig extends MemoryResourceOptions {
  /** Resource scope. Default: 'user'. Should mirror semantic memory's scope. */
  scope?: 'user' | 'org'
}

/**
 * Create a digest memory mixin.
 *
 * Declares `digestMemory` resource in the configured scope and exposes
 * read helpers via `ctx.fns.digestMemory`. Regeneration is *not* exposed
 * here — it is a sequencer (one LLM call), not a sync helper. The
 * memory.system() factory exposes regeneration as `mem.regenerateDigest`.
 */
export function createDigestMemoryMixin(config?: DigestMemoryMixinConfig) {
  const scope = config?.scope ?? 'user'
  const resource = createDigestMemoryResource(scope, { flowIsolation: config?.flowIsolation })

  return defineMixin({
    name: 'digestMemory' as const,
    resources: { digestMemory: resource },
    fns: (ctx) => {
      const ref = ctx.resources.digestMemory
      return {
        /** Get the current digest, or undefined if never generated. */
        get: () => ref.state.digest,
        /** Get just the digest narrative content, or undefined. */
        content: () => ref.state.digest?.content,
      }
    },
  })
}

/** Digest memory mixin with default config (user-scoped). */
export const digestMemoryMixin = createDigestMemoryMixin()
