/**
 * The worker reference wall: which references a worker can reach, derived from
 * where it and they sit in the tree, and narrowed by a `WORKER.md`'s
 * `references:` key. Both inputs, the worker's id and each reference's ref, are
 * minted by the loader from the path on disk, never from what a worker wrote.
 *
 * Kept apart from `./worker-resources`: `resources:` has modes and no derived
 * wall, and `references:` has a derived wall and no modes. There is no
 * install-side override; a document that should reach more workers moves up the
 * tree.
 */

import type { DeclaredResources } from "@flow-state-dev/core";
import { describe } from "./describe-value";
import { isReferenceDefinition } from "./references-from-docs";
import { emptyMap } from "./empty-map";
import { validateSegment, type SegmentLabel } from "./loader/segments";

/** The key a worker's file names its references under. */
export const WORKER_REFERENCES_KEY = "references";

/** The `teams/` first segment, as both a ref and a worker address use it. */
const TEAMS_LEVEL = "teams";

/** The `workers/` level inside `org/` or a team. Mirrors `loader`'s `WORKERS_LEVEL`. */
const WORKERS_LEVEL = "workers";

// ---------------------------------------------------------------------------
// Where a thing sits
// ---------------------------------------------------------------------------

/**
 * A place in the workforce tree. `undefined` means "not at that level": the org
 * level is `{}` and a team's own folder is `{ team: "engineering" }`.
 */
export interface TreePlace {
  /** The team folder, or `undefined` at the org level. */
  team?: string;
  /** The worker folder, or `undefined` when this is not inside one. */
  worker?: string;
}

/**
 * Read a reference's ref back into the place its file sits: the inverse of
 * `mintResourceRef`. The four shapes:
 *
 * - `<name>`: the org level
 * - `teams/<teamId>/<name>`: a team's
 * - `workers/<worker>/<name>`: an org worker's
 * - `teams/<teamId>/workers/<worker>/<name>`: a team worker's
 *
 * Any other shape returns `undefined`, which the wall reads as unreachable.
 */
export function placeOfReference(ref: string): TreePlace | undefined {
  const parts = ref.split("/");
  if (parts.some((part) => part.length === 0)) return undefined;

  // The number of segments decides which are structural, never their spelling:
  // `teams` and `workers` are also legal document names, so
  // `org/references/teams.md` mints the ref `teams`, an org document.
  if (parts.length === 1) return { team: undefined, worker: undefined };

  let team: string | undefined;
  let rest = parts;
  if (parts[0] === TEAMS_LEVEL) {
    if (parts.length < 3) return undefined;
    team = parts[1];
    rest = parts.slice(2);
  }

  if (rest.length === 1) return { team, worker: undefined };
  if (rest.length === 3 && rest[0] === WORKERS_LEVEL) return { team, worker: rest[1] };
  return undefined;
}

/**
 * Where the reference behind one of a worker flow's accessor keys sits, from the
 * definition's own minted `ref`. Never from the key: an app may alias a team's
 * document under a single-segment key, which would read as an org document and
 * reach every worker. `undefined` (unreachable) when there is no minted ref.
 */
function placeOfEntry(entry: unknown): TreePlace | undefined {
  const minted = (entry as { ref?: unknown } | undefined)?.ref;
  if (typeof minted !== "string" || minted.length === 0) return undefined;
  return placeOfReference(minted);
}

/** A declared worker's id, read back into the folder names it was minted from. */
export interface DeclaredWorkerId {
  /** The team folder, or `undefined` for an org worker (`org/workers/<name>/`). */
  team?: string;
  /** The worker's own folder name. */
  name: string;
}

/**
 * Read a declared worker's id back into the folders it was minted from:
 *
 * - `"<name>"`: an org worker, declared at `org/workers/<name>/`;
 * - `"<teamId>.<name>"`: a team worker, at `teams/<teamId>/workers/<name>/`.
 *
 * @param workerId The worker's declared id.
 * @returns The folders, or `undefined` for an id the loader cannot mint
 *   (`Bad_Name`, an empty half, a `/`, a second dot).
 *
 * @example
 * parseDeclaredWorkerId("shift-coordinator"); // { name: "shift-coordinator" }
 * parseDeclaredWorkerId("eng.lead");       // { team: "eng", name: "lead" }
 */
export function parseDeclaredWorkerId(workerId: string): DeclaredWorkerId | undefined {
  const dot = workerId.indexOf(".");
  const parsed: DeclaredWorkerId =
    dot === -1 ? { name: workerId } : { team: workerId.slice(0, dot), name: workerId.slice(dot + 1) };
  if (parsed.team !== undefined && !isSegment(parsed.team, "Team")) return undefined;
  // The segment rule refuses a second dot.
  if (!isSegment(parsed.name, "Worker")) return undefined;
  return parsed;
}

function isSegment(segment: string, label: SegmentLabel): boolean {
  try {
    validateSegment(segment, label);
    return true;
  } catch {
    return false;
  }
}

/** The place a worker's folder sits, or `undefined` for an id the loader cannot mint. */
export function placeOfWorker(workerId: string): TreePlace | undefined {
  const parsed = parseDeclaredWorkerId(workerId);
  if (parsed === undefined) return undefined;
  return { team: parsed.team, worker: parsed.name };
}

/**
 * Whether a worker can reach a reference: is the reference's folder at or above
 * the worker's place? Yes for the org level, the worker's own team's folder and
 * the worker's own folder. No for another team's folder, a sibling worker's on
 * the same team, and an org worker's folder for anyone but that worker.
 */
export function referenceReachableByWorker(worker: TreePlace, reference: TreePlace): boolean {
  if (reference.team === undefined) {
    if (reference.worker === undefined) return true;
    return worker.team === undefined && reference.worker === worker.worker;
  }
  if (reference.team !== worker.team) return false;
  if (reference.worker === undefined) return true;
  return reference.worker === worker.worker;
}

// ---------------------------------------------------------------------------
// The refusals
// ---------------------------------------------------------------------------

const SHAPE_SENTENCE =
  `An entry is a reference's ref on its own. There is no mode — nothing writes a reference.`;

const malformedWorkerReferencesMessage = (value: unknown): string =>
  `declares \`${WORKER_REFERENCES_KEY}:\` as ${describe(value)}, which names no references. ` +
  `${WORKER_REFERENCES_KEY}: is a LIST — one entry per reference, each line starting with \`- \`. ` +
  SHAPE_SENTENCE;

const malformedWorkerReferenceEntryMessage = (value: unknown): string =>
  `declares \`${WORKER_REFERENCES_KEY}:\` entry ${describe(value)}, which names no reference. ` +
  SHAPE_SENTENCE;

const duplicateWorkerReferenceMessage = (ref: string, times: number): string =>
  `names "${ref}" ${times} times. Keep one.`;

/**
 * One message for "does not exist" and for "exists, but not above this worker",
 * so a worker file cannot probe the tree for which teams have a document.
 */
const unreachableWorkerReferenceMessage = (ref: string, workerId: string): string =>
  `names "${ref}", which is not a reference "${workerId}" can reach. A \`${WORKER_REFERENCES_KEY}:\` ` +
  `list NARROWS what a worker's place in the tree already gives it — the org's references, its ` +
  `own team's, and its own folder's — and cannot add one from outside. Move the file up the ` +
  `tree to widen who reads it, or drop the entry.`;

/** Fatal, not a warning: without the catalog the wall would be off. */
const referencesNotDeclaredMessage = (refs: readonly string[]): string =>
  `runs on a flow holding ${refs.length} reference(s) its installation was not given: ` +
  `${refs.map((ref) => `"${ref}"`).join(", ")}. A reference's reach is derived from where its ` +
  `file sits, and that can only be worked out against the app's own catalog — so without it ` +
  `every worker would reach every team's references and nothing would say so. Pass the same map ` +
  `you declared on the flow: \`createWorkerInstallation({ references: referencesFromDocs(refs) })\`.`;

/** Fatal once the worker flow holds references: a worker with no place has no derivable reach. */
const workerHasNoPlaceMessage = (workerId: string): string =>
  `has the id "${workerId}", which names no place in the tree, and this worker flow holds references. ` +
  `A worker id is "<teamId>.<name>", or "<name>" for an org worker — the loader mints it from ` +
  `the worker's folder, and a reference is reachable because of where it sits relative to that ` +
  `folder. Give the worker an id of one of those shapes.`;

/** A denied reference that the minted flow reaches anyway; see {@link verifyWorkerReferenceWall}. */
const referenceCrossedWallMessage = (ref: string, workerId: string, flow: string): string =>
  `cannot reach "${ref}" from its place in the tree, but the flow it is minted with reaches ` +
  `it anyway: a block on the "${flow}" worker flow declares it, and a block declaration merges back ` +
  `in after a worker's map replaces the flow-level one. Remove that declaration from the block ` +
  `and keep the reference at flow level, or move the file where "${workerId}" can see it.`;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** What {@link parseWorkerReferences} found: the refs, or the problems. */
interface ParsedWorkerReferences {
  /** One ref per entry, in file order. Absent when `problems` is non-empty. */
  refs?: string[];
  /** Every problem with the declaration, collected for the hire step to throw. */
  problems: string[];
}

/**
 * Read a worker's `references:` declaration into refs. Call it only when the key
 * is present: absent leaves the worker unnarrowed, while `references: []` parses
 * to zero refs and narrows it to nothing.
 */
function parseWorkerReferences(declared: unknown): ParsedWorkerReferences {
  if (!Array.isArray(declared)) {
    return { problems: [malformedWorkerReferencesMessage(declared)] };
  }

  const problems: string[] = [];
  const refs: string[] = [];
  const counts = new Map<string, number>();

  for (const entry of declared) {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      problems.push(malformedWorkerReferenceEntryMessage(entry));
      continue;
    }
    counts.set(entry, (counts.get(entry) ?? 0) + 1);
    refs.push(entry);
  }

  for (const [ref, times] of counts) {
    if (times > 1) problems.push(duplicateWorkerReferenceMessage(ref, times));
  }

  if (problems.length > 0) return { problems };
  return { refs, problems };
}

// ---------------------------------------------------------------------------
// Applying the wall
// ---------------------------------------------------------------------------

/** Everything {@link applyReferenceWall} needs to build one worker's map. */
export interface ApplyReferenceWallInput {
  /** The worker's id, as the roster minted it. Its place in the tree comes from here. */
  workerId: string;
  /** The worker's `references:` value, uninterpreted. */
  declared: unknown;
  /** Whether the key is present at all. `declared` cannot carry this: `references:` with nothing after it parses to `null`. */
  hasDeclared: boolean;
  /** The app's references, keyed by ref: the map `referencesFromDocs` returns. */
  catalog: DeclaredResources | undefined;
  /** The worker flow's merged resource map: its flow-level entries plus what its blocks declare. */
  workerFlowResources: DeclaredResources;
  /** The accessor keys the worker flow declared at flow level, the subset a worker's map replaces. */
  flowLevelKeys: ReadonlySet<string>;
  /**
   * The map this worker would otherwise be minted with: `resolveWorkerResources`'
   * output when it declares `resources:`, else `undefined`.
   */
  base: DeclaredResources | undefined;
}

/** What {@link applyReferenceWall} produced. */
export interface AppliedReferenceWall {
  /** The map to mint this worker with, or `undefined` to mint it with no map at all. */
  resources?: DeclaredResources;
  /** The references this worker may reach, for the post-mint check. */
  reachable: ReadonlySet<string>;
  /** Every problem. Collected, never thrown. */
  problems: string[];
}

/**
 * Narrow a worker's map to the references its place in the tree allows, and then
 * to the ones it named.
 *
 * Built by subtraction: a minted worker's `resources` option replaces the
 * definition's flow-level map, so a map of only the reachable references would
 * delete every other resource the worker flow declared. When the flow holds no
 * references and the worker declares none, `base` comes back untouched.
 */
export function applyReferenceWall(input: ApplyReferenceWallInput): AppliedReferenceWall {
  const { workerId, declared, hasDeclared, catalog, workerFlowResources, flowLevelKeys, base } = input;

  const references = referenceKeys(catalog, workerFlowResources);

  // An app that declares references on its flow but omits some from the catalog
  // would have no wall around them, so the omission is refused. They are
  // recognised by identity (`isReferenceDefinition`).
  const unwalled = Object.keys(workerFlowResources).filter(
    (key) => isReferenceDefinition(workerFlowResources[key]) && !references.has(key),
  );
  if (unwalled.length > 0) {
    return { reachable: new Set<string>(), problems: [referencesNotDeclaredMessage(unwalled)] };
  }

  if (references.size === 0 && !hasDeclared) {
    return { resources: base, reachable: new Set<string>(), problems: [] };
  }

  const problems: string[] = [];

  const worker = placeOfWorker(workerId);
  if (worker === undefined) {
    return { reachable: new Set<string>(), problems: [workerHasNoPlaceMessage(workerId)] };
  }

  // The wall, derived before anything the worker wrote is read.
  const reachable = new Set<string>();
  for (const key of references) {
    const place = placeOfEntry(workerFlowResources[key] ?? catalog?.[key]);
    if (place !== undefined && referenceReachableByWorker(worker, place)) reachable.add(key);
  }

  // The narrowing selects from `reachable`; a ref outside it is refused, not granted.
  let allowed: ReadonlySet<string> = reachable;
  if (hasDeclared) {
    const parsed = parseWorkerReferences(declared);
    if (parsed.problems.length > 0) {
      return { reachable, problems: parsed.problems };
    }
    const named = new Set<string>();
    for (const ref of parsed.refs ?? []) {
      if (!reachable.has(ref)) {
        problems.push(unreachableWorkerReferenceMessage(ref, workerId));
        continue;
      }
      named.add(ref);
    }
    allowed = named;
  }

  if (problems.length > 0) return { reachable, problems };

  // The subtraction, from `base` or else the worker flow's own flow-level entries.
  const resources: DeclaredResources = emptyMap();
  if (base !== undefined) {
    for (const [key, entry] of Object.entries(base)) {
      if (references.has(key) && !allowed.has(key)) continue;
      resources[key] = entry;
    }
  } else {
    for (const key of flowLevelKeys) {
      if (!Object.hasOwn(workerFlowResources, key)) continue;
      if (references.has(key) && !allowed.has(key)) continue;
      resources[key] = workerFlowResources[key]!;
    }
  }

  return { resources, reachable: allowed, problems };
}

/**
 * Every accessor on a worker flow's map that holds one of the app's references,
 * by name or by definition identity: an app may expose one definition under a
 * second key, and matching names alone would leave that alias outside the wall.
 */
function referenceKeys(
  catalog: DeclaredResources | undefined,
  workerFlowResources: DeclaredResources,
): ReadonlySet<string> {
  const keys = new Set<string>();
  if (catalog === undefined) return keys;
  const definitions = new Set<unknown>(Object.values(catalog));
  for (const key of Object.keys(workerFlowResources)) {
    if (Object.hasOwn(catalog, key) || definitions.has(workerFlowResources[key])) keys.add(key);
  }
  for (const key of Object.keys(catalog)) {
    if (Object.hasOwn(workerFlowResources, key)) keys.add(key);
  }
  return keys;
}

/** What {@link verifyWorkerReferenceWall} checks: the worker as it was built. */
export interface VerifyWorkerReferenceWallInput {
  /** The merged map of the minted instance: what a block will hold. */
  minted: DeclaredResources | undefined;
  /** The references this worker is allowed, from {@link applyReferenceWall}. */
  allowed: ReadonlySet<string>;
  /** The app's references, keyed by ref. */
  catalog: DeclaredResources | undefined;
  /** The worker's id, for the refusal. */
  workerId: string;
  /** The worker flow's name, for the refusal. */
  kind: string;
}

/**
 * Every reference the wall denied that the minted worker reaches anyway. Read off
 * the built instance because the worker flow's map cannot show it: a reference a
 * block also declares is shadowed by the flow-level entry, and comes back when
 * the wall removes that entry.
 */
export function verifyWorkerReferenceWall(input: VerifyWorkerReferenceWallInput): string[] {
  const { minted, allowed, catalog, workerId, kind: flow } = input;
  if (minted === undefined || catalog === undefined) return [];

  const definitions = new Set<unknown>(Object.values(catalog));
  // Derived again rather than read from `applyReferenceWall`, so a mistake there is caught.
  const worker = placeOfWorker(workerId);
  const problems: string[] = [];

  for (const key of Object.keys(minted)) {
    // Identity, not name: a block resource may share a reference's ref without being it.
    if (!definitions.has(minted[key])) continue;

    const place = placeOfEntry(minted[key]);
    const withinWall =
      worker !== undefined && place !== undefined && referenceReachableByWorker(worker, place);

    // Outside the worker's place in the tree, or narrowed away and come back.
    if (!withinWall || !allowed.has(key)) {
      problems.push(referenceCrossedWallMessage(key, workerId, flow));
    }
  }

  return problems;
}
