/**
 * Idempotent seeding of `initialSkills` into a skills collection.
 *
 * Seeding is lazy: a library binding's first render (or the activator's seed
 * step) calls `ensureSeeded` once per process (the seeder caches per-collection-ref). The
 * `_meta` resource tracks `seededNames` so a user-deleted skill never
 * reappears, and a newly added `initialSkills` entry seeds on the next
 * lazy run.
 *
 * Mid-seed failures: each skill is written atomically (manifest then
 * supporting files); `seededNames` is only updated after a skill's full
 * folder lands. If a folder write fails midway, the seeder logs and
 * continues with the next skill — partial folders are visible but the
 * name is NOT recorded, so the next ensureSeeded retries from scratch
 * (delete + re-create the manifest first).
 */

import type { ResourceCollectionRef, InitialSkill, SkillsCollectionMeta } from "@flow-state-dev/core/types";
import { META_KEY } from "./collection";
import { writeSkillFolder } from "./internal/write-skill-folder";
import { validateSkillName } from "./skill-md";

/** Per-(collection-ref, processInstance) sentinel — seed at most once. */
const sentinel = new WeakMap<object, Promise<void>>();

/**
 * Ensure all `initialSkills` whose names are not in `_meta.seededNames`
 * have been written to the collection. Safe to call repeatedly — the work
 * is memoized per `collection` ref via a WeakMap.
 *
 * @param collection - The skills collection (any scope).
 * @param initialSkills - The bundled defaults.
 */
export async function ensureSeeded(
  collection: ResourceCollectionRef,
  initialSkills: InitialSkill[] | undefined,
): Promise<void> {
  if (!initialSkills || initialSkills.length === 0) return;
  // Memoize per collection ref so concurrent calls share one seed pass.
  const cached = sentinel.get(collection);
  if (cached) return cached;
  const promise = doSeed(collection, initialSkills);
  sentinel.set(collection, promise);
  try {
    await promise;
  } catch (err) {
    // On failure, drop the cache so a retry can run.
    sentinel.delete(collection);
    throw err;
  }
}

async function doSeed(
  collection: ResourceCollectionRef,
  initialSkills: InitialSkill[],
): Promise<void> {
  const meta = await loadMeta(collection);
  const alreadySeeded = new Set(meta.seededNames);

  const additions: string[] = [];

  for (const skill of initialSkills) {
    try {
      validateSkillName(skill.name);
    } catch (err) {
      console.warn(`[skills] skipped initial skill: ${(err as Error).message}`);
      continue;
    }
    if (alreadySeeded.has(skill.name)) continue;

    try {
      await seedOne(collection, skill);
      if (!alreadySeeded.has(skill.name)) additions.push(skill.name);
    } catch (err) {
      console.warn(
        `[skills] failed to seed "${skill.name}": ${(err as Error).message}; will retry on next hydrate`,
      );
    }
  }

  if (additions.length > 0) {
    const next: SkillsCollectionMeta = {
      seededNames: [...meta.seededNames, ...additions],
    };
    await writeMeta(collection, next);
  }
}

/**
 * Write a single skill's full folder. Idempotent: if a partial folder
 * exists from a prior failed seed, existing entries are overwritten.
 *
 * **Additive** — `prune` is deliberately off. A file inside a skill's folder
 * that the source never had is the holder's own edit, and removing it on an
 * ordinary seeding pass is precisely the propagation copy-in refuses. Only
 * `refreshSeededSkills` prunes, where that loss is the point. The write itself
 * is shared with refresh so the key rules and the `_seededAt` stamp cannot
 * drift apart between the two.
 */
async function seedOne(
  collection: ResourceCollectionRef,
  skill: InitialSkill,
): Promise<void> {
  await writeSkillFolder(collection, skill);
}

async function loadMeta(
  collection: ResourceCollectionRef,
): Promise<SkillsCollectionMeta> {
  const ref = await collection.getOptional(META_KEY);
  if (!ref) return { seededNames: [] };
  const state = ref.state as Record<string, unknown>;
  const seeded = state.seededNames;
  if (Array.isArray(seeded)) {
    return { seededNames: seeded.filter((s): s is string => typeof s === "string") };
  }
  return { seededNames: [] };
}

async function writeMeta(
  collection: ResourceCollectionRef,
  meta: SkillsCollectionMeta,
): Promise<void> {
  await collection.create(
    META_KEY,
    { seededNames: meta.seededNames },
    { replace: true },
  );
}

/** Test-only: clear the seeding sentinel cache. Not exported from the
 *  package barrel. */
export function _resetSeedingCache(collection?: ResourceCollectionRef): void {
  if (collection) sentinel.delete(collection);
  // No way to clear the entire WeakMap; tests pass the specific ref.
}
