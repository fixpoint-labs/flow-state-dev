/**
 * Handler block factory for bash tool blocks.
 *
 * Creates `bashCommand`, `bashReadFile`, and `bashWriteFile` handler blocks
 * that participate in the framework's block system (lifecycle hooks, items
 * log) rather than running as opaque AI SDK tools inside a generator.
 *
 * The blocks manage a per-session sandbox. On first access the sandbox is
 * auto-populated from the block's resource context: every
 * `ResourceCollectionRef` present on the unified `ctx.resources` registry
 * is mounted at its pattern prefix (e.g. `artifacts/**` at
 * `/workspace/artifacts/`, `skills/**` at `/workspace/skills/`). Writes
 * are routed back to the owning collection on flush based on longest
 * path-prefix match.
 *
 * Files written outside any mount's prefix, except for the conventional
 * scratch directory `./tmp/`, are dropped on flush with a console warning.
 *
 * @example
 * ```ts
 * import { createBashBlocks } from "@flow-state-dev/tools/bash";
 *
 * // Zero config — the just-bash emulator, mounting whatever collections are
 * // installed on the block.
 * const { bashCommand } = createBashBlocks();
 *
 * // The host shell is an explicit choice. Narrow the mounts explicitly too:
 * const { bashCommand } = createBashBlocks({
 *   provider: { type: "local" },
 *   collections: ["artifacts", { key: "skills", writable: false }],
 * });
 * ```
 */

import { handler, sequencer } from "@flow-state-dev/core";
import { getPatternPrefix } from "@flow-state-dev/core/types";
import type {
  BlockContext,
  ResourceCollectionRef,
  JsonObject,
} from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Sandbox, SandboxProvider, WorkspaceScope } from "./types";
import { resolveSandbox } from "./resolve-sandbox";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { bashAccessRefusal } from "./access";
import {
  collectionIdFor,
  createHostPlace,
  frameComponents,
  principalFromContext,
  readableSegment,
  scopeComponents,
  scopeFolder,
  segmentDigest,
} from "@flow-state-dev/workspace";
import type { ProjectedEntryExtra, ProjectionSession, ScopeName, ScopePrincipal } from "@flow-state-dev/workspace";
import { KEEP_MARKER, isScratch } from "./sandbox-place";
import { holdRunFolder, releaseRunFolder, sweepRunFoldersOnce } from "./run-folders";
import {
  TMP_DIR,
  createBashProjection,
  createMountedProjection,
  flushWithDiagnostics,
  refusalReason,
  seedWorkspaceMarkers,
} from "./projection-setup";
import path from "node:path";
import fs from "node:fs/promises";
import { quote as shellQuote } from "shell-quote";
import { purgeOldRuns, stopMoatRun, writeFileWithinMoatMount } from "./adapters/moat";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * A collection selection entry. A bare string is shorthand for `{ key, writable: true }`.
 */
export type BashCollectionSpec = string | { key: string; writable?: boolean };

export interface CreateBashBlocksOptions {
  /**
   * Explicit list of collections to mount. Each entry is either a key (string)
   * or `{ key, writable }`. When provided, ONLY these collections are mounted
   * and `exclude` is ignored.
   *
   * When omitted (the default), bash auto-discovers every collection present
   * on the block's runtime resource context — any `ResourceCollectionRef` on
   * `ctx.resources` is mounted at its pattern prefix.
   */
  collections?: BashCollectionSpec[];

  /**
   * Keys to skip during auto-discovery. Useful when you want "everything
   * except X". Ignored when `collections` is set explicitly.
   */
  exclude?: string[];

  /**
   * Sandbox provider. Default: `{ type: "just-bash" }`, the in-process
   * emulator. The host shell (`{ type: "local" }`) runs real commands on the
   * host and is only ever an explicit choice.
   */
  provider?: SandboxProvider;

  /**
   * Virtual workspace root visible to the LLM. Defaults to `"/workspace"`
   * for most providers; for the Vercel adapter the default is
   * `"/vercel/sandbox/workspace"` because the sandbox's `vercel-sandbox`
   * runtime user can't `mkdir` outside `/vercel/sandbox` (its home).
   * `writeFiles` extracts tarballs at `/`, so any absolute path outside
   * the user's home fails with `Cannot mkdir: Permission denied` at tar
   * extraction time.
   */
  destination?: string;

  /**
   * Extra resource state to stamp on each file written back to a collection.
   * Receives the workspace-relative path (e.g. `artifacts/notes.md`).
   *
   * The workspace sets `path`, `hash`, and `updatedAt`. A value returned
   * for one of those keys is ignored. Default: `() => ({})`.
   */
  createState?: (relativePath: string) => ProjectedEntryExtra;

  /**
   * How far the workspace's commands and its write tool reach: the level a
   * coding harness is fed. `read-only` changes nothing; `contained` changes
   * nothing outside `destination`; `full`, or unset, is as without a level.
   * A provider that can't hold the level (`BASH_ACCESS`) runs no command,
   * read or write: each call is refused with the reason. Default: unset.
   */
  access?: HarnessAccess;
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const bashCommandInputSchema = z.object({
  command: z.string().describe("The bash command to execute"),
});

const bashCommandOutputSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number(),
});

const bashReadFileInputSchema = z.object({
  path: z
    .string()
    .describe(
      "Path to the file, relative to workspace root (e.g. `artifacts/foo.md`). Don't prefix with `/workspace`.",
    ),
});

const bashReadFileOutputSchema = z.object({
  content: z.string(),
});

const bashWriteFileInputSchema = z.object({
  path: z
    .string()
    .describe(
      "Path where the file should be written, relative to workspace root (e.g. `artifacts/foo.md`). Don't prefix with `/workspace`.",
    ),
  content: z.string().describe("Content to write to the file"),
});

const bashWriteFileOutputSchema = z.object({
  /**
   * Whether the file reached its collection.
   *
   * The workspace write always lands — the workspace is the run's own. What
   * can be refused is the durable half, when another run holds the entry or
   * changed it underneath this one. Reporting that as success is how a model
   * moves on believing an artifact was saved.
   */
  success: z.boolean(),
  /** Why the durable write was refused, or `null` when it was not. */
  refused: z.string().nullable().default(null),
});

// ---------------------------------------------------------------------------
// Per-scope sandbox registry
// ---------------------------------------------------------------------------

/** A single mounted collection inside the bash workspace. */
interface Mount {
  collection: ResourceCollectionRef<JsonObject>;
  /** What the collection is durably — see `Mount.collectionId` in the projection. */
  collectionId: string;
  /** Registered accessor key on ctx.resources. Used for logging/diagnostics. */
  key: string;
  /** Pattern prefix — the collection's natural path inside the workspace. */
  prefix: string;
  /** Flush behavior. Default true. */
  writable: boolean;
}

interface SandboxEntry {
  sandbox: Sandbox;
  hydrated: boolean;
  /** Reconciles the sandbox against the mounted collections. */
  session: ProjectionSession;
  /** Mounts resolved at hydrate time, ordered longest-prefix-first. */
  mounts: Mount[];
}

/**
 * Registry value: either a resolved entry or a pending-promise wrapper. The
 * pending wrapper closes a check-then-set race in `getOrCreate`: without it,
 * two concurrent callers for the same key both see a miss, both spawn a
 * sandbox, and the second `set` clobbers the first — leaking the original
 * (unreachable via `releaseBashSandbox`). Harmless for cheap adapters,
 * orphans whole containers under the MOAT adapter.
 */
type RegistryValue = SandboxEntry | { pending: Promise<SandboxEntry> };

// Module-level registry keyed by scope+scopeId. Entries are released eagerly
// via `releaseBashSandbox`, typically wired through the bash capability's
// `cleanupBlock` into `defineFlow({ request: { onFinished } })`, and otherwise
// once no command has used them for `SANDBOX_IDLE_RELEASE_MS`.
const registry = new Map<string, RegistryValue>();

/**
 * How long a sandbox may go without a command before it is released on its
 * own. Releasing stops what the sandbox left running (a local sandbox's
 * background jobs, a MOAT container), so a flow that never wires cleanup
 * does not keep them forever.
 */
export const SANDBOX_IDLE_RELEASE_MS = 30 * 60 * 1000;

/**
 * One idle timer per registry key, re-armed on every use. `finalStop` is set
 * when the sandbox's runtime outlives a release (a persisting MOAT container):
 * the timer then stays armed past an explicit release, and stops the runtime
 * itself when it fires.
 */
const idleTimers = new Map<
  string,
  { timer: ReturnType<typeof setTimeout>; finalStop: (() => Promise<void>) | null }
>();

/**
 * Commands running right now, per registry key. A command may run longer than
 * the idle window (`execTimeoutMs` is not capped by it), so while any runs the
 * idle timer does nothing; the command re-arms the clock when it finishes.
 */
const runningCommands = new Map<string, number>();

/**
 * Idle teardowns in progress, per registry key. Once a teardown is past its
 * check it cannot be called off, so a command returning to the key waits for
 * it and then starts fresh, rather than reconnecting to a runtime being stopped.
 */
const idleTeardowns = new Map<string, Promise<void>>();

/** (Re)start the idle clock for `key`. Unref'd, so it never holds the process open. */
function armIdleRelease(key: string, finalStop: (() => Promise<void>) | null): void {
  const previous = idleTimers.get(key);
  if (previous) clearTimeout(previous.timer);
  const timer = setTimeout(() => {
    idleTimers.delete(key);
    // In use: the running command re-arms the clock when it finishes.
    if ((runningCommands.get(key) ?? 0) > 0) return;
    const teardown = (async () => {
      await releaseEntry(key);
      // A command that arrived while the entry was being released re-armed
      // the clock and is about to use the runtime: leave it running.
      if (finalStop && !idleTimers.has(key)) {
        try {
          await finalStop();
        } catch (err) {
          console.warn(`[bash] idle stop failed for ${key}:`, (err as Error).message);
        }
      }
    })();
    idleTeardowns.set(key, teardown);
    void teardown.finally(() => {
      if (idleTeardowns.get(key) === teardown) idleTeardowns.delete(key);
    });
  }, SANDBOX_IDLE_RELEASE_MS);
  timer.unref?.();
  idleTimers.set(key, { timer, finalStop });
}

function isPending(value: RegistryValue): value is { pending: Promise<SandboxEntry> } {
  return (value as { pending?: Promise<SandboxEntry> }).pending !== undefined;
}

/**
 * Identity fields available on the block execution context: the workspace
 * package's principal, so a field it adds (the request's incarnation) is never
 * dropped between `principalFromContext` and the scope key.
 */
type ScopeIdentity = ScopePrincipal;

/** Reserved workspace subdirectory for agent scratch space. Never persisted. */

/**
 * Per-session host dir backing the container's `/workspace`, mirroring
 * `local`'s layout — tenant prefix included, for the same reason: `sessionId`
 * comes off the request body, so without it two tenants naming one session
 * share a directory of files.
 */
/**
 * The MOAT run name a workspace defaults to, derived from the same identity as
 * its directory.
 *
 * One definition because it has two readers that must agree. `resolveMoatSandbox`
 * reconnects by run name ALONE, and `purgeOldRuns` is told which name to spare —
 * so a name computed one way for the sandbox and another for the purge leaves
 * the live container unprotected, eligible for oldest-first destruction while a
 * request is reconnecting to it.
 *
 * Built from a digest of the framed key, not from the path segments joined up.
 * A run name is one flat string with no separator to spare, so joining
 * components on `-` loses their boundaries: tenant `a-b` with session `c` and
 * tenant `a` with session `b-c` both spell `fsdev-a-b-c`, and reconnecting by
 * name alone hands the second principal the first's container. The digest is
 * over the same framed key the registry uses, so two identities that differ at
 * all differ here. The readable half is a convenience for whoever reads
 * `moat ls`; the digest is what makes the name mean one workspace.
 */
function defaultMoatRunName(identity: ScopeIdentity): string {
  const { key } = resolveScopeKey("session", identity);
  const digest = segmentDigest(key);
  // `readableSegment`, not the folder encoder. That one ends in a digest of the
  // session id alone, and truncating its output to fit a run name cut that
  // digest off again — a hash computed and thrown away, and the wrong hash
  // regardless: a container must be unique per (tenant, session), which only
  // the digest below carries.
  return `fsdev-${readableSegment(identity.sessionId).slice(0, 20)}-${digest}`;
}

function defaultMoatWorkspace(identity: ScopeIdentity): string {
  return workspaceFolder("session", identity);
}

/**
 * Provider-aware default for the virtual workspace root.
 *
 * Vercel Sandbox runs as the unprivileged `vercel-sandbox` user whose home
 * is `/vercel/sandbox`. The SDK's `writeFiles` extracts its tarball at `/`
 * (see `@vercel/sandbox`'s `Sandbox.writeFiles`), so any absolute path
 * outside the user's home triggers `tar: <dir>: Cannot mkdir: Permission
 * denied`. Anchor the workspace inside the home so tar's intermediate
 * `mkdir`s land somewhere the user owns. Subsequent shell commands run
 * with `cwd = /vercel/sandbox` so `cd /vercel/sandbox/workspace` works.
 *
 * Other providers default to `/workspace` to preserve the existing
 * convention.
 */
export function defaultDestinationFor(provider: SandboxProvider | undefined): string {
  if (provider?.type === "vercel") return "/vercel/sandbox/workspace";
  return "/workspace";
}

/**
 * The default MOAT run name. Exported for the test that pins two identities
 * against sharing one container; the derivation itself is internal.
 */
export function resolveMoatRunNameForTest(
  identity: Pick<ScopeIdentity, "requestId" | "sessionId"> & Partial<ScopeIdentity>,
): string {
  return defaultMoatRunName(identity as ScopeIdentity);
}

/**
 * The registry key a scope resolves to. Exported for the test that pins two
 * different principals against sharing one live sandbox.
 */
export function resolveRegistryKeyForTest(
  scope: WorkspaceScope,
  identity: Pick<ScopeIdentity, "requestId" | "sessionId"> & Partial<ScopeIdentity>,
): string {
  return resolveScopeKey(scope, identity as ScopeIdentity).key;
}

/**
 * The workspace directory a scope resolves to. Exported for the tests that pin
 * containment of caller-supplied ids; the resolution itself is internal.
 */
export function resolveWorkspaceCwdForTest(
  scope: WorkspaceScope,
  identity: Pick<ScopeIdentity, "requestId" | "sessionId"> & Partial<ScopeIdentity>,
): string {
  return workspaceFolder(scope, identity as ScopeIdentity);
}

/**
 * The scope a provider actually works in.
 *
 * Only `local` takes a `scope`; every other provider gets one sandbox per
 * session. Read in three places — the registry key, the cold-path predicate,
 * and cleanup — and they have to agree: a cleanup that resolved a different
 * scope than the lookup did would release nothing and leak the sandbox.
 */
function effectiveScope(provider: SandboxProvider): WorkspaceScope {
  return provider.type === "local" ? (provider.scope ?? "session") : "session";
}

// BP-031.
/**
 * The registry key a scope resolves to. Its folder comes from the same
 * components through `scopeFolder` (see `workspaceFolder`).
 *
 * Which identities namespace a scope is not a free choice — the framework
 * already answers it. `tenantId` "namespaces session storage … so two tenants
 * sharing a session id never share data", while "user and org scopes stay
 * shared across tenants by design" (`core`'s `ScopeIdentity`). So:
 *
 * - `run` and `session` are namespaced by tenant. Their ids arrive on the
 *   request body — the action route validates only that they are strings — so
 *   without it two tenants naming the same one share a live sandbox and a
 *   directory of files.
 * - `user` and `org` are keyed on the identity they are named for, and nothing
 *   else. Adding the tenant, or the user to an org scope, would split the very
 *   sharing those scopes exist to provide.
 *
 * The fallback to `sessionId` when `userId`/`orgId` is absent takes the tenant
 * with it, because that id is caller-supplied again.
 *
 * Components are length-framed rather than delimiter-joined. Raw ids joined on
 * `:` collide — `(org "a", user "b:c", request "d")` and `(org "a:b", user
 * "c", request "d")` both spell `run:a:b:c:d` — and the collision is on the
 * REGISTRY key, so the second principal is handed the first's live sandbox
 * before its own directory is ever created.
 *
 * Tenant ABSENCE is framed too, rather than written as a value. A sentinel
 * like `"-"` is a tenant id the engine accepts — `extractTenantId` rejects
 * only the empty string and anything containing `":"` — so a request with no
 * tenant and a request whose tenant IS `"-"` would resolve to one key and one
 * directory. Presence is its own component in the key, and the directory uses
 * a segment the folder encoder can never emit (`scopeFolder` in workspace).
 */
function resolveScopeKey(scope: WorkspaceScope, identity: ScopeIdentity): { key: string } {
  // The components come from core's own rule rather than a second copy of it
  // here — the tenant boundary was wrong once already because two derivations
  // of one identity drifted.
  return { key: frameComponents([scope, ...scopeComponents(coreScope(scope), identity)]) };
}

/** `run` is this tool's name for the request; core spells the same scope `request`. */
function coreScope(scope: WorkspaceScope): ScopeName {
  return scope === "run" ? "request" : scope;
}

/** The folder a scope's files live in: workspace's rule, so the path is written once. */
function workspaceFolder(scope: WorkspaceScope, identity: ScopeIdentity): string {
  return scopeFolder(process.cwd(), coreScope(scope), identity);
}

// ---------------------------------------------------------------------------
// Mount discovery
// ---------------------------------------------------------------------------

/** Duck-type check: is this entry on ctx.*.resources a collection ref? */
function isCollectionRef(value: unknown): value is ResourceCollectionRef<JsonObject> {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.pattern === "string" && typeof v.list === "function";
}

/**
 * Discover every `ResourceCollectionRef` installed on the block context,
 * optionally narrowed by an explicit `collections` spec or an `exclude` list.
 *
 * Ordering matters for longest-prefix-first matching at flush time: nested
 * prefixes (e.g. `a/b/**`) must be checked before their parents (`a/**`).
 * Sort descending by prefix length.
 */
function discoverMounts(
  ctx: BlockContext,
  explicit: BashCollectionSpec[] | undefined,
  exclude: string[] | undefined,
): Mount[] {
  const principal = getIdentity(ctx);
  const excludeSet = new Set(exclude ?? []);
  const specs = explicit?.map(normalizeSpec);
  const wantByKey = specs ? new Map(specs.map((s) => [s.key, s])) : undefined;

  const seen = new Set<string>();
  const mounts: Mount[] = [];

  const bag = ctx?.resources;
  if (bag && typeof bag === "object") {
    for (const [key, value] of Object.entries(bag)) {
      // Skip the registry's own helper functions (`get`, `list`).
      if (typeof value === "function") continue;
      if (wantByKey) {
        if (!wantByKey.has(key)) continue;
      } else if (excludeSet.has(key)) {
        continue;
      }
      if (seen.has(key)) continue;
      if (!isCollectionRef(value)) continue;
      const prefix = getPatternPrefix(value.pattern);
      // Collections without a meaningful prefix (e.g. pattern "*" at root)
      // would collide with orphan writes — require a prefix to mount.
      if (!prefix || prefix === TMP_DIR) continue;
      const spec = wantByKey?.get(key);
      mounts.push({
        collection: value,
        collectionId: collectionIdFor(value, principal),
        key,
        prefix,
        writable: spec?.writable ?? true,
      });
      seen.add(key);
    }
  }

  if (wantByKey) {
    // Warn on explicit keys that weren't found in ctx — usually a config mistake.
    for (const [key] of wantByKey) {
      if (!seen.has(key)) {
        console.warn(
          `[bash] collection "${key}" was requested but not found on ctx.resources — skipped`,
        );
      }
    }
  }

  // Longest-prefix-first so nested mounts match before their parent.
  mounts.sort((a, b) => b.prefix.length - a.prefix.length);
  return mounts;
}

function normalizeSpec(spec: BashCollectionSpec): { key: string; writable?: boolean } {
  return typeof spec === "string" ? { key: spec } : spec;
}

// ---------------------------------------------------------------------------
// Sandbox lifecycle helpers
// ---------------------------------------------------------------------------

async function createScopedSandbox(
  provider: SandboxProvider,
  identity: ScopeIdentity,
  destination: string,
  access: HarnessAccess | undefined,
): Promise<Sandbox> {
  let cwd: string | undefined;
  if (provider.type === "local" && !provider.cwd) {
    cwd = workspaceFolder(effectiveScope(provider), identity);
  }

  // MOAT defaults: per-session runName + workspace + persist=true.
  // Workspace mirrors `local`'s layout. Persist avoids per-tool-call
  // cold boots (~10–30s) and the apple-runtime mount race that
  // surfaces as `ls` EPERM. `frameworkManaged` lets the resolver
  // overwrite our own yaml freely.
  let frameworkManaged = false;
  if (provider.type === "moat") {
    const overrides: Partial<typeof provider> = {};
    // Derived from the same identity as the workspace below. `resolveMoatSandbox`
    // reconnects by run name alone, so a name built from the session id while
    // the directory is tenant-namespaced attaches the second principal's
    // projection to the first principal's live container.
    if (!provider.runName) overrides.runName = defaultMoatRunName(identity);
    if (!provider.workspace) {
      overrides.workspace = defaultMoatWorkspace(identity);
      frameworkManaged = true;
    }
    if (provider.persist === undefined) overrides.persist = true;
    if (Object.keys(overrides).length > 0) {
      provider = { ...provider, ...overrides };
    }
    if (provider.workspace) {
      await fs.mkdir(provider.workspace, { recursive: true });
    }
  }

  const { sandbox } = await resolveSandbox(provider, {
    destination,
    cwd,
    frameworkManaged,
    ...(access === undefined ? {} : { access }),
  });
  return sandbox;
}


/**
 * Provider types whose sandbox is *not* immediately reachable on every
 * call — they need an explicit "ensure the sandbox is up" step before
 * the first command can run. `local` and `just-bash` are always
 * reachable (host filesystem or in-process WASM); `moat`, `vercel`, and
 * `upstash` need to spin up a container or instance.
 *
 * Drives the block-factory decision: setup-needing providers compose
 * their blocks as `sequencer().tapIf(isCold, ensureSandbox).step(leaf)`
 * so the user sees status updates during the cold path. Other providers
 * return leaf handlers directly — no sequencer wrapper, no extra trace
 * node, no per-call probe.
 */
function providerNeedsSetup(provider: SandboxProvider): boolean {
  return (
    provider.type === "moat" ||
    provider.type === "vercel" ||
    provider.type === "upstash"
  );
}

// ---------------------------------------------------------------------------
// Hydrate / flush
// ---------------------------------------------------------------------------


/**
 * Hydrate: seed the scratch and mount directories, then lay every mount's
 * entries into the sandbox.
 *
 * The markers exist so `ls` is honest — `./tmp/` really is there — and so the
 * walk has a directory to look in when a collection is empty. The place
 * filters them back out of its listing, so they never reach a collection.
 */
async function hydrate(entry: SandboxEntry, destination: string): Promise<void> {
  await seedWorkspaceMarkers(entry.sandbox, destination, entry.mounts);
  await entry.session.hydrate();
}

/** Flush this entry's workspace back into its collections. */
async function flush(entry: SandboxEntry): Promise<void> {
  await flushWithDiagnostics(entry.session, entry.mounts, entry.sandbox.hostMountSource);
}


/**
 * Commit one file the write-file tool just wrote.
 *
 * Deliberately not a flush: the tool call names the one path that changed, and
 * a walk would both cost more and — with no baseline yet, on the bind-mount
 * fast path that never hydrated — read every pre-existing file as new.
 */
async function routeWrittenFile(
  entry: SandboxEntry,
  relativePath: string,
  content: string,
): Promise<string | null> {
  // The model often supplies `./artifacts/foo.md` even though the schema says
  // paths are workspace-relative. `isScratch` matches bare prefixes.
  if (relativePath.startsWith("./")) relativePath = relativePath.slice(2);
  if (isScratch(relativePath)) return null;
  if (path.posix.basename(relativePath) === KEEP_MARKER) return null;

  const outcome = await entry.session.projection.put(relativePath, content);
  if (outcome === undefined) return null;
  // Warned AND returned. The warning reaches a developer reading logs; the
  // return reaches the model, which is the party that just asked for the write
  // and would otherwise be told it succeeded.
  const why = refusalReason(outcome);
  if (why !== null) console.warn(`[bash] ${why}`);
  return why;
}


// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates bash handler blocks backed by a sandbox and synced with collections
 * auto-discovered from the block's resource context. Returns three blocks:
 * `bashCommand`, `bashReadFile`, `bashWriteFile`.
 *
 * The sandbox is created lazily per session and collections are mounted at
 * their pattern prefixes on first access. See the module docstring for the
 * full path layout and write-back rules.
 */
export function createBashBlocks(options: CreateBashBlocksOptions = {}) {
  const {
    collections,
    exclude,
    provider = { type: "just-bash" },
    destination = defaultDestinationFor(options.provider),
    createState = () => ({}),
    access,
  } = options;

  assertScopeIsAchievable(provider);
  // FIX-2997. A level the provider can't hold: every call is refused with this, before any sandbox is made.
  const refusal = bashAccessRefusal(provider, access);
  const refuseUnheld = (): void => {
    if (refusal !== null) throw new Error(refusal);
  };
  /**
   * Refuse the run's own write at `relative` under a level: any under
   * `read-only`, one whose path leaves `destination` under `contained`. The
   * sandbox keeps to the level for a symlink; this names the refusal.
   */
  const refuseWrite = (relative: string): void => {
    if (access === "read-only") throw new Error(`This workspace is read-only, so the write to "${relative}" was refused.`);
    if (access === "contained") {
      const full = path.posix.resolve(destination, relative);
      if (full !== destination && !full.startsWith(`${destination.replace(/\/+$/, "")}/`)) {
        throw new Error(`This workspace is contained, so the write to "${relative}", outside ${destination}, was refused.`);
      }
    }
  };

  // A `run` folder is the request's own: it goes when the request ends, and
  // the start-up sweep takes those of requests that died first.
  const ownsRunFolders = keepsRunFolders(provider);
  if (ownsRunFolders) void sweepRunFoldersOnce(process.cwd());

  // A persisting MOAT container survives `stop()` (createScopedSandbox
  // defaults `persist` on), so releasing the entry alone would leave it
  // running; the idle release stops it by name. Only a container named per
  // session, though: an explicit `runName` is one container every session
  // shares, and one session going idle must not stop it under another. That
  // container is left to its operator.
  const outlivesRelease =
    provider.type === "moat" && provider.persist !== false && provider.runName === undefined;
  const stopPersistentMoatRun = (identity: ScopeIdentity): Promise<void> => {
    if (provider.type !== "moat") return Promise.resolve();
    return stopMoatRun({
      runName: provider.runName ?? defaultMoatRunName(identity),
      bin: provider.bin,
      workspace: provider.workspace ?? defaultMoatWorkspace(identity),
      runtime: provider.runtime,
    });
  };

  /** Restart the idle clock for the context's sandbox. */
  function markUsed(ctx: BlockContext): void {
    const identity = getIdentity(ctx);
    armIdleRelease(
      resolveScopeKey(effectiveScope(provider), identity).key,
      outlivesRelease ? () => stopPersistentMoatRun(identity) : null,
    );
  }

  /**
   * Run `command` on the context's sandbox, counted as running for the idle
   * clock, which restarts when it finishes (or fails).
   */
  async function runCommand<T>(ctx: BlockContext, command: () => Promise<T>): Promise<T> {
    const { key } = resolveScopeKey(effectiveScope(provider), getIdentity(ctx));
    runningCommands.set(key, (runningCommands.get(key) ?? 0) + 1);
    try {
      return await command();
    } finally {
      const left = (runningCommands.get(key) ?? 1) - 1;
      if (left > 0) runningCommands.set(key, left);
      else runningCommands.delete(key);
      // Idle counts from when the command finished, not when it started.
      markUsed(ctx);
    }
  }

  async function getOrCreate(ctx: BlockContext): Promise<SandboxEntry> {
    refuseUnheld();
    // Before any await, so an idle release cannot fire while this call is
    // still setting the sandbox up.
    markUsed(ctx);
    const identity = getIdentity(ctx);
    const scope = effectiveScope(provider);
    const { key: registryKey } = resolveScopeKey(scope, identity);
    await idleTeardowns.get(registryKey);

    const existing = registry.get(registryKey);
    let entry: SandboxEntry;
    if (existing) {
      entry = isPending(existing) ? await existing.pending : existing;
    } else {
      // Install a pending placeholder *before* awaiting so concurrent callers
      // for the same key share a single in-flight sandbox creation.
      const pending = (async () => {
        if (ownsRunFolders) {
          await holdRunFolder(ctx, process.cwd(), identity, () => releaseNow(registryKey));
        }
        const sandbox = await createScopedSandbox(provider, identity, destination, access);
        const mounts = discoverMounts(ctx, collections, exclude);
        const created: SandboxEntry = {
          sandbox,
          hydrated: false,
          mounts,
          session: createBashProjection(sandbox, destination, mounts, createState),
        };
        registry.set(registryKey, created);
        return created;
      })();
      registry.set(registryKey, { pending });
      try {
        entry = await pending;
      } catch (err) {
        // Clear the placeholder so a subsequent call can retry.
        registry.delete(registryKey);
        throw err;
      }
    }

    if (!entry.hydrated) {
      await hydrate(entry, destination);
      entry.hydrated = true;
    }

    return entry;
  }

  const needsSetup = providerNeedsSetup(provider);
  const isHostMountProvider = provider.type === "moat";

  // Cold-vs-warm predicate. Registry has no entry for this scope yet →
  // the next call must boot/connect the sandbox. Cheap: just a Map.has.
  const isCold = (_value: unknown, ctx: BlockContext): boolean => {
    const identity = getIdentity(ctx as any);
    const scope = effectiveScope(provider);
    return !registry.has(resolveScopeKey(scope, identity).key);
  };

  // Setup tap, gated by `tapIf(isCold, ...)` so it's invisible on
  // warm paths. The status message covers the worst case (cold image
  // build); reconnects complete fast enough that the user just sees a
  // brief "Preparing…" before the leaf runs.
  const ensureSandbox = needsSetup
    ? handler({
        // Provider type in the block name so the trace makes it obvious
        // which sandbox a request is using (esp. helpful when diagnosing
        // "did the selector pick vercel or fall back to just-bash?").
        name: `bash-${provider.type}-ensure-sandbox`,
        inputSchema: z.any(),
        activeStatusMessage:
          provider.type === "moat"
            ? "Preparing bash sandbox (moat — first run can take 30–60s while the image builds)…"
            : `Preparing bash sandbox (${provider.type})…`,
        execute: async (_input: unknown, ctx) => {
          await getOrCreate(ctx);
        },
      })
    : null;

  // Background purge of stale framework-managed MOAT containers.
  // Dispatched via `.sideChainIf(isCold, ...)` so it runs in parallel with
  // the cold-boot ensureSandbox step and never appears on warm paths.
  // Bounded by `DEFAULT_MAX_CONTAINERS` (50); excess oldest-first.
  const purgeStaleContainers = provider.type === "moat"
    ? handler({
        name: "bash-purge-stale-containers",
        inputSchema: z.any(),
        // Best-effort: a failed purge is logged, never thrown. A background
        // step that throws fails a dispatched task's attempt, and housekeeping
        // must not rerun a task whose work succeeded.
        execute: async (_input: unknown, ctx) => {
          try {
            const runName = provider.runName ?? defaultMoatRunName(getIdentity(ctx));
            const { destroyed } = await purgeOldRuns({
              runName,
              bin: provider.bin,
              workspace: provider.workspace,
              runtime: provider.runtime,
            });
            if (destroyed.length > 0) {
              console.error(
                `[moat] purged ${destroyed.length} stale container(s): ${destroyed.join(", ")}`,
              );
            }
          } catch (err) {
            console.warn(`[moat] purge of stale containers failed:`, (err as Error).message);
          }
        },
      })
    : null;

  // -------------------------------------------------------------------
  // Leaf handlers — the actual operations. Used directly for fast
  // providers (`local`, `just-bash`, `custom`) and wrapped under a
  // sequencer for setup-needing providers (MOAT, Vercel, Upstash).
  // -------------------------------------------------------------------

  // The reach sentence is derived, not fixed. `scope` decides who else is
  // inside this workspace and whether it outlives the request, and a model
  // told "scoped to this session" under `scope: "run"` will leave work in the
  // workspace for a later request that gets a different directory. The
  // capability's own prompt already names the scope; a block used directly
  // would have contradicted it.
  const workspaceReach = ((): string => {
    switch (effectiveScope(provider)) {
      case "run":
        return "The workspace belongs to this request alone — no other run can see it, and it does not carry over to the next request.";
      case "user":
        return "The workspace is a persistent filesystem shared across every session you run.";
      case "org":
        return "The workspace is a persistent filesystem shared across your organization.";
      default:
        return "The workspace is a persistent filesystem scoped to this session.";
    }
  })();

  const bashCommandDescription = [
    "Execute a bash command. Your current directory is the workspace root —",
    "use relative paths (`artifacts/foo.md`, `./tmp/scratch.txt`), not absolute",
    `paths under any special prefix. ${workspaceReach}`,
    "Files created or modified under a mounted",
    "collection's directory are automatically saved;",
    `files under ./${TMP_DIR}/ are scratch space and are never saved.`,
  ].join(" ");

  // Auto-prepend `cd <destination> &&` so PWD is always the workspace
  // root and the agent can use relative paths without knowing about
  // `/workspace`. Quoting via shell-quote handles paths with spaces.
  const cdPrefix = `${shellQuote(["cd", destination])} && `;

  const bashCommandLeaf = handler({
    name: needsSetup ? `bash-${provider.type}-exec` : "bash",
    description: bashCommandDescription,
    inputSchema: bashCommandInputSchema,
    outputSchema: bashCommandOutputSchema,
    execute: async (input: z.infer<typeof bashCommandInputSchema>, ctx) => {
      return runCommand(ctx, async () => {
        const entry = await getOrCreate(ctx);
        const result = await entry.sandbox.executeCommand(cdPrefix + input.command);
        await flush(entry);
        return result;
      });
    },
  });

  const bashReadFileLeaf = handler({
    name: needsSetup ? `bash-${provider.type}-read-file-exec` : "bash-read-file",
    description: [
      "Read the contents of a file in the workspace.",
      "`path` is relative to the workspace root (e.g. `artifacts/foo.md`,",
      "`./tmp/notes.txt`). Don't prefix with `/workspace`.",
    ].join(" "),
    inputSchema: bashReadFileInputSchema,
    outputSchema: bashReadFileOutputSchema,
    execute: async (input: z.infer<typeof bashReadFileInputSchema>, ctx) => {
      const entry = await getOrCreate(ctx);
      const fullPath = path.join(destination, input.path);
      const content = await entry.sandbox.readFile(fullPath);
      return { content };
    },
  });

  const bashWriteFileDescription = [
    "Write content to a file in the workspace.",
    "`path` is relative to the workspace root (e.g. `artifacts/foo.md`,",
    "`./tmp/notes.txt`). Don't prefix with `/workspace`.",
    "Creates parent directories if needed.",
    "Files under a mounted collection's directory are saved automatically;",
    `files under ./${TMP_DIR}/ are scratch; files anywhere else are dropped.`,
  ].join(" ");

  // bashWriteFile fast-path for bind-mount providers: write directly
  // to host fs and route into the collection, without cold-booting
  // the container. The mount source must be resolvable from provider
  // config alone (no SandboxEntry required) — currently MOAT only.
  const bashWriteFileHostFsLeaf = handler({
    name: "bash-write-file",
    description: bashWriteFileDescription,
    inputSchema: bashWriteFileInputSchema,
    outputSchema: bashWriteFileOutputSchema,
    execute: async (
      input: z.infer<typeof bashWriteFileInputSchema>,
      ctx,
    ) => {
      refuseUnheld();
      refuseWrite(input.path);
      const hostMountSource = resolveHostMountSourceForWrite(provider, ctx)!;
      const cached = registry.get(
        resolveScopeKey("session", getIdentity(ctx)).key,
      );
      const liveEntry = cached && !isPending(cached) ? cached : null;
      const mounts = liveEntry?.mounts ?? discoverMounts(ctx, collections, exclude);
      if (mounts.length === 0) {
        console.warn(
          `[bash] bash-write-file at "${input.path}" found no mounted collections on ctx.resources — file written to host fs but NOT routed into any collection. Wire the bash capability alongside the artifact/skills capabilities on this generator.`,
        );
      }

      // Cold path: no sandbox has booted, so this handler is the first thing
      // to touch the workspace. The bind mount means the host directory IS
      // the place, so the projection gets a real one and hydrates over it —
      // exactly what a `bashCommand` would have done first.
      //
      // Hydrating is not an optimisation, it is the correctness. A projection
      // with no baseline cannot tell a file it is creating from one somebody
      // else wrote, so every path the collection already holds comes back as
      // a conflict and the write is refused — while the host file takes the
      // edit anyway. The two then disagree, and the next hydrate lays the
      // stale collection copy back over the run's work.
      //
      // It has to run BEFORE the host write, or it would overwrite the very
      // file this call is here to save.
      const entry: SandboxEntry =
        liveEntry ??
        (await (async () => {
          const cold: SandboxEntry = {
            sandbox: {} as Sandbox,
            hydrated: true,
            mounts,
            session: createMountedProjection(
              createHostPlace(hostMountSource),
              mounts,
              createState,
            ),
          };
          await cold.session.hydrate();
          return cold;
        })());

      // The host write runs outside the container, so it is held to the bind
      // mount: a `..` path or a symlink planted from inside the container
      // throws instead of reaching the developer's machine.
      await writeFileWithinMoatMount(hostMountSource, destination, input.path, input.content);
      const refused = await routeWrittenFile(entry, input.path, input.content);
      return { success: refused === null, refused };
    },
  });

  const bashWriteFileSandboxLeaf = handler({
    name: needsSetup ? `bash-${provider.type}-write-file-exec` : "bash-write-file",
    description: bashWriteFileDescription,
    inputSchema: bashWriteFileInputSchema,
    outputSchema: bashWriteFileOutputSchema,
    execute: async (
      input: z.infer<typeof bashWriteFileInputSchema>,
      ctx,
    ) => {
      refuseUnheld();
      refuseWrite(input.path);
      const entry = await getOrCreate(ctx);
      const fullPath = path.join(destination, input.path);
      await entry.sandbox.writeFile(fullPath, input.content);
      const refused = await routeWrittenFile(entry, input.path, input.content);
      return { success: refused === null, refused };
    },
  });

  if (!needsSetup) {
    return {
      bashCommand: bashCommandLeaf,
      bashReadFile: bashReadFileLeaf,
      bashWriteFile: bashWriteFileSandboxLeaf,
    };
  }

  // Setup-needing providers: `tapIf(isCold, ...)` only emits the
  // ensureSandbox node on the cold path. The purge sidechain (MOAT
  // only) runs in parallel via `.sideChainIf(isCold, ...)` — fire-and-forget
  // so it never blocks the leaf.
  const withColdSetup = <T extends { sideChainIf: any; tapIf: any }>(s: T): T => {
    const stepA = purgeStaleContainers
      ? s.sideChainIf(isCold, purgeStaleContainers)
      : s;
    return stepA.tapIf(isCold, ensureSandbox!) as T;
  };

  const bashCommand = withColdSetup(
    sequencer({
      name: "bash",
      description: bashCommandDescription,
      inputSchema: bashCommandInputSchema,
      outputSchema: bashCommandOutputSchema,
    }),
  ).step(bashCommandLeaf);

  const bashReadFile = withColdSetup(
    sequencer({
      name: "bash-read-file",
      description: "Read the contents of a file from the workspace filesystem.",
      inputSchema: bashReadFileInputSchema,
      outputSchema: bashReadFileOutputSchema,
    }),
  ).step(bashReadFileLeaf);

  // MOAT can write to host-fs directly; Vercel/Upstash need the
  // sandbox up first.
  const bashWriteFile = isHostMountProvider
    ? bashWriteFileHostFsLeaf
    : withColdSetup(
        sequencer({
          name: "bash-write-file",
          description: bashWriteFileDescription,
          inputSchema: bashWriteFileInputSchema,
          outputSchema: bashWriteFileOutputSchema,
        }),
      ).step(bashWriteFileSandboxLeaf);

  return { bashCommand, bashReadFile, bashWriteFile };
}

/**
 * Pre-sandbox host-mount source for MOAT's `bashWriteFile` host-fs
 * leaf — same dir the resolver will land at once the container boots.
 * Returns `undefined` for non-MOAT providers (caller goes through the
 * sandbox instead).
 */
function resolveHostMountSourceForWrite(
  provider: SandboxProvider,
  ctx: BlockContext,
): string | undefined {
  if (provider.type !== "moat") return undefined;
  return provider.workspace ?? defaultMoatWorkspace(getIdentity(ctx));
}

/**
 * Refuse a provider that asks for isolation its own configuration cannot give.
 *
 * `scope` decides how many runs share a workspace; `cwd` fixes that workspace
 * to one directory. Set together, the directory wins and the scope becomes a
 * request that quietly went nowhere — every run still gets its own registry
 * entry and its own projection over the SAME files, each with an independent
 * baseline, so they read and flush over each other's half-finished work while
 * the configuration says they are isolated. No answer honours both, so this
 * refuses rather than picking one silently.
 *
 * @throws {Error} naming both settings and the two ways out.
 */
function assertScopeIsAchievable(provider: SandboxProvider): void {
  if (provider.type !== "local" || provider.scope === undefined || !provider.cwd) return;
  throw new Error(
    `[bash] provider sets both \`cwd\` ("${provider.cwd}") and \`scope: "${provider.scope}"\`. ` +
      `A fixed directory is one workspace, so the scope cannot separate anything — runs would ` +
      `share the files while holding separate baselines over them. Drop \`cwd\` for a workspace ` +
      `per ${provider.scope}, or drop \`scope\` to use the directory you named.`,
  );
}

function getIdentity(ctx: BlockContext): ScopeIdentity {
  return principalFromContext(ctx);
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

/**
 * Release the bash sandbox associated with the given context, if any.
 *
 * Resolves the same registry key the matching `createBashBlocks` call uses,
 * looks up the entry, calls `sandbox.stop?.()` (best-effort), and removes
 * it from the registry. Errors are logged, never thrown — `onFinished`
 * fires after the response is on its way back to the client and a throw
 * here would only show up in server logs.
 *
 * A `run` workspace's folder is not removed here when the request has a
 * request-end hook: that hook removes it after the request's background work,
 * which may still use the folder after `onFinished`. Only a context without
 * one (not built by the engine) has its folder removed here.
 */
export async function releaseBashSandbox(
  provider: SandboxProvider,
  ctx: BlockContext,
): Promise<void> {
  const identity = getIdentity(ctx);
  const scope = effectiveScope(provider);
  const { key: registryKey } = resolveScopeKey(scope, identity);
  await releaseNow(registryKey);
  // Only when no request-end hook will remove the folder; see releaseRunFolder.
  if (keepsRunFolders(provider)) await releaseRunFolder(process.cwd(), identity);
}

/**
 * Whether this provider keeps a `run` folder the framework made, which then
 * goes when its request ends. A `cwd` the caller named is theirs to keep.
 */
function keepsRunFolders(provider: SandboxProvider): boolean {
  return provider.type === "local" && !provider.cwd && effectiveScope(provider) === "run";
}

/** Release `registryKey`'s entry now, and its idle clock unless the runtime outlives the release. */
async function releaseNow(registryKey: string): Promise<void> {
  // The idle clock goes with the entry, unless the runtime outlives the
  // release — then it is still the only thing that will stop it.
  const idle = idleTimers.get(registryKey);
  if (idle && !idle.finalStop) {
    clearTimeout(idle.timer);
    idleTimers.delete(registryKey);
  }
  await releaseEntry(registryKey);
}

/**
 * Remove `registryKey`'s entry and stop its sandbox — the one release path,
 * shared by `releaseBashSandbox` and the idle timer. Best-effort: errors are
 * logged, never thrown.
 */
async function releaseEntry(registryKey: string): Promise<void> {
  const value = registry.get(registryKey);
  if (!value) return;

  // If creation is still in flight, wait for it before stopping — otherwise
  // the in-flight resolver would re-`set` the entry after we deleted it,
  // resurrecting a sandbox we just released.
  let entry: SandboxEntry;
  try {
    entry = isPending(value) ? await value.pending : value;
  } catch {
    registry.delete(registryKey);
    return;
  }

  registry.delete(registryKey);

  try {
    await entry.sandbox.stop?.();
  } catch (err) {
    console.warn(`[bash] sandbox stop failed for ${registryKey}:`, (err as Error).message);
  }
}
