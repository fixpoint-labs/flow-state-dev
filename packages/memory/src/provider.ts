/**
 * Read-side shapes of a memory system: what `recall` ranks and what its
 * context formatter returns.
 */

import type { MemoryItem } from './tools/types'

export type { MemoryItem }

/** Source store of a ranked recall result. */
export type RankedMemorySource = 'working' | 'episodic' | 'semantic'

/** A ranked memory item from cross-store recall. */
export type RankedMemoryItem = {
  content: string
  source: RankedMemorySource
  relevance: number
  category: string
  id: string
  /** Subject of the fact (semantic items only). */
  subject?: string
}

/** Sections returned by a memory context formatter. Each is omitted when empty. */
export type MemoryContextSections = {
  digest?: string
  working?: string
  semantic?: string
  episodic?: string
}
