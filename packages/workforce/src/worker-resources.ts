/**
 * The worker resource allowlist: a `WORKER.md`'s `resources:` key, from the words
 * an author writes to the narrowed resource map one worker is minted with. One
 * module, because this is a permission boundary and a grant should become access
 * in one place.
 *
 * A worker file selects from what the app declared and never defines: every
 * document granted here is the app's own definition, or that definition with its
 * write flags off, and a ref that matches none is refused.
 */

import type { DeclaredResources } from "@flow-state-dev/core";
import type { DeclaredResourceEntry } from "@flow-state-dev/core/types";
import { describe } from "./describe-value";
import { emptyMap } from "./empty-map";

/** The key a worker's file names its documents under. */
export const WORKER_RESOURCES_KEY = "resources";

/** Read-only: what a bare ref already means. */
export const WORKER_RESOURCE_MODE_READ = "ro";

export const WORKER_RESOURCE_MODE_WRITE = "rw";

/** The two modes, in the order a refusal lists them. */
const WORKER_RESOURCE_MODES = [WORKER_RESOURCE_MODE_READ, WORKER_RESOURCE_MODE_WRITE] as const;

export type WorkerResourceMode = (typeof WORKER_RESOURCE_MODES)[number];

/** One entry of a worker's `resources:`, after parsing: which document, and what it may do to it. */
export interface WorkerResourceGrant {
  /** The document's ref, exactly as the file named it. */
  ref: string;
  /** What the entry granted. A bare ref parses as {@link WORKER_RESOURCE_MODE_READ}. */
  mode: WorkerResourceMode;
}

/** The modes as a refusal reads them: `` `ro` `` or `` `rw` ``. */
const MODE_LIST = WORKER_RESOURCE_MODES.map((mode) => `\`${mode}\``).join(" or ");

/** The one sentence describing the entry shapes, shared by every shape refusal. */
const SHAPE_SENTENCE =
  `An entry is a ref on its own (read-only), or \`<ref>: ${WORKER_RESOURCE_MODE_WRITE}\` to grant ` +
  `writes — \`<ref>: ${WORKER_RESOURCE_MODE_READ}\` spells the default out.`;

/** Refuses a `resources:` that is not a list, such as indented `ref: mode` lines with no `- `. */
const malformedWorkerResourcesMessage = (value: unknown): string =>
  `declares \`${WORKER_RESOURCES_KEY}:\` as ${describe(value)}, which names no documents. ` +
  `${WORKER_RESOURCES_KEY}: is a LIST — one entry per document, each line starting with \`- \`. ` +
  `${SHAPE_SENTENCE}`;

const malformedWorkerResourceEntryMessage = (value: unknown): string =>
  `declares \`${WORKER_RESOURCES_KEY}:\` entry ${describe(value)}, which names no document. ` +
  SHAPE_SENTENCE;

const badWorkerResourceModeMessage = (ref: string, mode: unknown): string =>
  `grants "${ref}" mode ${describe(mode)}, which is not a mode. Write ${MODE_LIST}, ` +
  `or the ref on its own for read-only.`;

/** Fatal: a grant that resolved to nothing would leave the worker reaching less than its author believes. */
const unmatchedWorkerResourceMessage = (ref: string): string =>
  `grants "${ref}", which is not a document this app declared. A grant selects from the ` +
  `documents passed to hireWorkforce as \`documents\`; it cannot declare one.`;

/**
 * A ref that is a declared document this worker's flow was not installed with. An
 * app may give a flow only some of its documents, and a worker file must not
 * widen the worker past its flow.
 */
const workerResourceNotOnFlowMessage = (ref: string, flow: string): string =>
  `grants "${ref}", which this app declared but did not install on the \`${flow}\` worker flow. ` +
  `A grant narrows what a worker's flow already holds; it cannot add a document the flow was not ` +
  `given. Install it on the worker flow, or drop the grant.`;

/** Names every mode the entries asked for, so an author sees an `ro` and `rw` conflict. */
const duplicateWorkerResourceMessage = (ref: string, modes: readonly string[]): string =>
  `grants "${ref}" ${modes.length} times, as ${modes.map((m) => `\`${m}\``).join(" and ")}. ` +
  `Two grants for one document have no precedence rule — keep one.`;

/**
 * A grant whose ref is an accessor the worker flow's own blocks declare. `defineFlow`
 * would refuse the conflicting definitions; refused here first, by name.
 */
const workerResourceCollidesWithFlowMessage = (ref: string, flow: string): string =>
  `grants "${ref}", and the \`${flow}\` worker flow's own blocks already declare a resource under that ` +
  `name. The worker's grant is installed at flow level, where it would REPLACE the flow's — a worker ` +
  `file cannot repoint its worker flow's wiring. Rename the document, or the flow's accessor.`;

/** An `rw` grant on a document whose own frontmatter sets `writable: false`. */
const workerResourceRwOnUnwritableMessage = (ref: string): string =>
  `grants "${ref}" \`${WORKER_RESOURCE_MODE_WRITE}\`, and that document declares itself ` +
  `\`writable: false\`. A grant selects from what a document allows; it cannot widen it. ` +
  `Drop the mode to take it read-only, or change the document.`;

/** A worker that declares `resources:` when the hire step was given no documents. */
const workerResourcesWithoutCatalogMessage = (): string =>
  `declares \`${WORKER_RESOURCES_KEY}:\`, and its installation was given no documents to resolve it ` +
  `against. Pass the app's documents — \`createWorkerInstallation({ documents: ` +
  `resourcesFromDocs(documents) })\` — so a ref can be matched against what the app declared.`;

/** A document the worker did not name that its minted flow reaches anyway; see {@link verifyWorkerNarrowing}. */
const workerResourceSurvivedNarrowingMessage = (ref: string, flow: string): string =>
  `was not granted \`${ref}\`, but the flow it is minted with reaches that document anyway: ` +
  `a block on the "${flow}" worker flow declares it, and a block declaration merges back in after a ` +
  `worker's map replaces the flow-level one. Remove that declaration from the block and keep the ` +
  `document at flow level, or grant \`${ref}\` to this worker deliberately.`;

/**
 * A worker flow holding something other than the app's document under that
 * document's ref. Refused, because narrowing it would take away or seal a store
 * that is not a document.
 */
const catalogRefHoldsSomethingElseMessage = (ref: string, flow: string): string =>
  `cannot be resolved: the "${flow}" worker flow declares \`${ref}\` at flow level, but what it declares ` +
  `there is not the document the app passed under that ref. A worker's grants narrow documents and ` +
  `nothing else, and these two cannot be told apart. Rename one of them.`;

/** What {@link parseWorkerResources} found: the grants, or the problems. */
export interface ParsedWorkerResources {
  /** One entry per document named, in file order. Absent when `problems` is non-empty. */
  grants?: WorkerResourceGrant[];
  /** Every problem with the declaration, collected for the hire step to throw. */
  problems: string[];
}

/**
 * Read a worker's `resources:` declaration into grants, in file order. Call it only
 * when the key is present: absent leaves the worker unrestricted, while
 * `resources: []` parses to zero grants and restricts it to nothing.
 */
export function parseWorkerResources(declared: unknown): ParsedWorkerResources {
  if (!Array.isArray(declared)) {
    return { problems: [malformedWorkerResourcesMessage(declared)] };
  }

  const problems: string[] = [];
  const grants: WorkerResourceGrant[] = [];
  // Ref to every mode declared for it, so a ref named three times is reported once.
  const modesByRef = new Map<string, string[]>();

  for (const entry of declared) {
    const read = readEntry(entry);
    if (read.problem !== undefined) {
      problems.push(read.problem);
      continue;
    }
    const { ref, mode } = read;
    // The declared spelling, so a duplicate refusal shows what the file said.
    const spelling = typeof mode === "string" ? mode : describe(mode);
    const seen = modesByRef.get(ref);
    if (seen === undefined) modesByRef.set(ref, [spelling]);
    else seen.push(spelling);

    if (typeof mode !== "string" || !isMode(mode)) {
      problems.push(badWorkerResourceModeMessage(ref, mode));
      continue;
    }
    grants.push({ ref, mode });
  }

  for (const [ref, modes] of modesByRef) {
    if (modes.length > 1) problems.push(duplicateWorkerResourceMessage(ref, modes));
  }

  if (problems.length > 0) return { problems };
  return { grants, problems };
}

/** One entry, read into a ref and the mode it asked for, or why it is not an entry. */
function readEntry(
  entry: unknown,
): { ref: string; mode: unknown; problem?: undefined } | { problem: string; ref?: undefined; mode?: undefined } {
  if (typeof entry === "string") {
    if (entry.trim().length === 0) return { problem: malformedWorkerResourceEntryMessage(entry) };
    return { ref: entry, mode: WORKER_RESOURCE_MODE_READ };
  }

  // `- <ref>: <mode>` parses as a one-key mapping. More than one key is an
  // indentation mistake.
  if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
    const keys = Object.keys(entry as Record<string, unknown>);
    if (keys.length !== 1) return { problem: malformedWorkerResourceEntryMessage(entry) };
    const ref = keys[0]!;
    if (ref.trim().length === 0) return { problem: malformedWorkerResourceEntryMessage(entry) };
    // Any value passes as the mode: the caller reports a bad one, naming both valid modes.
    return { ref, mode: (entry as Record<string, unknown>)[ref] };
  }

  return { problem: malformedWorkerResourceEntryMessage(entry) };
}

function isMode(value: string): value is WorkerResourceMode {
  return (WORKER_RESOURCE_MODES as readonly string[]).includes(value);
}

export interface ResolveWorkerResourcesInput {
  grants: readonly WorkerResourceGrant[];
  /** The app's declared documents, keyed by ref: the map `resourcesFromDocs` returns. `undefined` is refused. */
  catalog: DeclaredResources | undefined;
  /** The worker flow's merged resource map: its flow-level entries plus what its blocks declare. */
  workerFlowResources: DeclaredResources;
  /** The accessor keys the worker flow declared at flow level, the subset a worker's map replaces. */
  flowLevelKeys: ReadonlySet<string>;
  /** The worker flow's name, for the collision refusal. */
  kind: string;
}

/** What {@link resolveWorkerResources} produced: the worker's map, or the problems. */
export interface ResolvedWorkerResources {
  /** The map to mint this worker with. Absent when `problems` is non-empty. */
  resources?: DeclaredResources;
  /** Every problem with the grants. Collected, never thrown. */
  problems: string[];
}

/**
 * Turn a worker's grants into the flow-level resource map it is minted with.
 *
 * Built by subtraction: a minted worker's `resources` option replaces the
 * definition's flow-level map, so a map of only the granted documents would delete
 * the app's boards and stores. The map starts as the flow's entries that are not
 * documents, and the grants are added. The catalog says which are documents; that
 * is never guessed from an entry's shape.
 *
 * `ro` turns off both write flags: `writable` gates code, and `llmWritable` gates
 * the model's built-in write tool.
 */
export function resolveWorkerResources(input: ResolveWorkerResourcesInput): ResolvedWorkerResources {
  const { grants, catalog, workerFlowResources, flowLevelKeys, kind: flow } = input;

  if (catalog === undefined) {
    return { problems: [workerResourcesWithoutCatalogMessage()] };
  }

  // What the flow's blocks declare that the flow does not also declare at flow
  // level. A block declaration the flow shadows is not on the merged map, and is no
  // hazard: the grant installs the document the flow already had there.
  const blockAccessors = new Set(
    Object.keys(workerFlowResources).filter((key) => !flowLevelKeys.has(key)),
  );

  const problems: string[] = [];

  // The flow's map must agree with the catalog on what a document's ref holds,
  // since both the subtraction and the grants below read the ref as the document.
  for (const key of flowLevelKeys) {
    if (!Object.hasOwn(catalog, key)) continue;
    if (!Object.hasOwn(workerFlowResources, key)) continue;
    if (workerFlowResources[key] === catalog[key]) continue;
    problems.push(catalogRefHoldsSomethingElseMessage(key, flow));
  }

  for (const { ref, mode } of grants) {
    if (!Object.hasOwn(catalog, ref)) {
      problems.push(unmatchedWorkerResourceMessage(ref));
      continue;
    }
    if (blockAccessors.has(ref)) {
      problems.push(workerResourceCollidesWithFlowMessage(ref, flow));
      continue;
    }
    // After the collision check: a block accessor is never a flow-level key, and
    // its own refusal is the more useful one.
    if (!flowLevelKeys.has(ref)) {
      problems.push(workerResourceNotOnFlowMessage(ref, flow));
      continue;
    }
    if (mode === WORKER_RESOURCE_MODE_WRITE && isUnwritable(workerFlowResources[ref])) {
      problems.push(workerResourceRwOnUnwritableMessage(ref));
    }
  }

  if (problems.length > 0) return { problems };

  const resources: DeclaredResources = emptyMap();
  const documents = documentKeys(catalog, workerFlowResources);
  for (const key of flowLevelKeys) {
    if (documents.has(key)) continue;
    if (!Object.hasOwn(workerFlowResources, key)) continue;
    resources[key] = workerFlowResources[key]!;
  }
  // From the definition the flow was installed with, not the catalog's copy.
  for (const { ref, mode } of grants) {
    const declared = workerFlowResources[ref]!;
    resources[ref] = mode === WORKER_RESOURCE_MODE_READ ? readOnly(declared) : declared;
  }

  return { resources, problems };
}

/**
 * Every accessor on a worker flow's map that holds one of the app's documents, by
 * name or by definition identity: an app may expose one definition under a second
 * key, and matching names alone would leave a denied worker a writable handle.
 */
function documentKeys(
  catalog: DeclaredResources,
  workerFlowResources: DeclaredResources,
): ReadonlySet<string> {
  const definitions = new Set<unknown>(Object.values(catalog));
  const keys = new Set<string>();
  for (const key of Object.keys(workerFlowResources)) {
    if (Object.hasOwn(catalog, key) || definitions.has(workerFlowResources[key])) keys.add(key);
  }
  for (const key of Object.keys(catalog)) keys.add(key);
  return keys;
}

/** What {@link verifyWorkerNarrowing} checks: the worker as it was built. */
export interface VerifyWorkerNarrowingInput {
  /** The merged map of the minted instance: what a block will hold. */
  minted: DeclaredResources | undefined;
  /** The grants that map was built from, by ref. */
  grants: readonly WorkerResourceGrant[];
  /** The app's declared documents, keyed by ref. */
  catalog: DeclaredResources;
  /** The worker flow's name, for the refusal. */
  kind: string;
}

/**
 * Every document the worker was denied but the minted flow reaches anyway. Read off
 * the built instance because the worker flow's map cannot show it: a document a
 * block also declares is shadowed by the flow-level entry, and comes back when the
 * worker's map removes that entry.
 */
export function verifyWorkerNarrowing(input: VerifyWorkerNarrowingInput): string[] {
  const { minted, grants, catalog, kind: flow } = input;
  if (minted === undefined) return [];

  const granted = new Set(grants.map(({ ref }) => ref));
  const definitions = new Set<unknown>(Object.values(catalog));
  const problems: string[] = [];

  // Identity, not name: a block resource may share a document's ref without being
  // it. A block's own copy of a document is not detected.
  for (const key of Object.keys(minted)) {
    if (!definitions.has(minted[key])) continue;
    // Only the denial can be undone. A granted `ro` document is a different
    // definition from the block's, so `defineFlow` already refuses that mint.
    if (!granted.has(key)) problems.push(workerResourceSurvivedNarrowingMessage(key, flow));
  }

  return problems;
}

/** A declared entry that says it cannot be written, whatever a grant asks for. */
function isUnwritable(entry: DeclaredResourceEntry | undefined): boolean {
  return (entry as { writable?: unknown } | undefined)?.writable === false;
}

/** The same definition with both write flags off. */
function readOnly(entry: DeclaredResourceEntry): DeclaredResourceEntry {
  return { ...(entry as object), writable: false, llmWritable: false } as DeclaredResourceEntry;
}
