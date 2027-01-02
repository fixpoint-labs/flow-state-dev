/**
 * Factory for the bash tool blocks: `bashCommand`, `bashReadFile`, `bashWriteFile`.
 *
 * The blocks share one sandbox per scope. On first use every mounted collection's entries
 * are laid in at its pattern prefix (`artifacts/**` at `/workspace/artifacts/`). On flush,
 * a file goes back to the collection with the longest matching prefix. Files outside every
 * mount are dropped with a warning, except under the scratch directory `./tmp/`.
 */

import { handler, sequencer, type utility } from "@flow-state-dev/core";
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
import { warningField, withShellWarning } from "../outside-text";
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
import { collectionMountSpec } from "@flow-state-dev/workspace/internal";
import { defaultDataRoot } from "@flow-state-dev/core/flow-state-dir";
import { KEEP_MARKER, TMP_DIR, isScratch } from "./sandbox-place";
import { holdRunFolder, releaseRunFolder, sweepRunFoldersOnce } from "./run-folders";
import {
  bashMountsOf,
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

/** A collection to mount. A bare string is shorthand for `{ key, writable: true }`. */
export type BashCollectionSpec = string | { key: string; writable?: boolean };

export interface CreateBashBlocksOptions {
  /**
   * The collections to mount, and only these; `exclude` is then ignored. Omitted, every
   * `ResourceCollectionRef` on `ctx.resources` is mounted.
   */
  collections?: BashCollectionSpec[];

  /** Keys to skip when `collections` is omitted. */
  exclude?: string[];

  /**
   * Sandbox provider. Default `{ type: "just-bash" }`, the in-process emulator;
   * `{ type: "local" }` runs real commands on the host.
   */
  provider?: SandboxProvider;

  /**
   * Workspace root the model sees. Default `"/workspace"`, or `"/vercel/sandbox/workspace"` on
   * Vercel, where a root outside `/vercel/sandbox` can't be written.
   */
  destination?: string;

  /**
   * Extra resource state to stamp on each file written back to a collection, given its
   * workspace-relative path. `path`, `hash` and `updatedAt` are set by the workspace and
   * can't be overridden.
   */
  createState?: (relativePath: string) => ProjectedEntryExtra;

  /**
   * How far commands and the write tool reach. `read-only` changes nothing; `contained`
   * changes nothing outside `destination`; `full`, or unset, sets no limit. With a provider
   * that can't hold the level (`BASH_ACCESS`), every call is refused with the reason.
   */
  access?: HarnessAccess;

  /**
   * Checks the output of a command that runs `gh`, `curl` or `wget` for attempts to misuse
   * the model reading it (`utility.outsideTextCheck`). A guess, which a script or a saved
   * file gets past. Unset: not checked.
   */
  outsideText?: utility.OutsideTextCheck;
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const bashCommandInputSchema = z.object({
  command: z.string().describe("The bash command to execute"),
});

const bashCommandOutputSchema = z.object({
  ...warningField,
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
   * Whether the file reached its collection. The workspace write always lands; the durable
   * one is refused when another run holds the entry or changed it.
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
  /** The collection's durable id; see `Mount.collectionId` in the projection. */
  collectionId: string;
  /** Accessor key on `ctx.resources`, for diagnostics. */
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
 * A resolved entry, or a creation in flight. Without the pending form, two concurrent
 * callers would each create a sandbox and leak one.
 */
type RegistryValue = SandboxEntry | { pending: Promise<SandboxEntry> };

// Keyed by scope and identity. Entries go through `releaseBashSandbox`, usually from a
// `requestFinished` hook, or after `SANDBOX_IDLE_RELEASE_MS` without a command.
const registry = new Map<string, RegistryValue>();

/**
 * How long a sandbox may go without a command before it is released, which stops what it
 * left running (background jobs, a MOAT container).
 */
export const SANDBOX_IDLE_RELEASE_MS = 30 * 60 * 1000;

/**
 * One idle timer per registry key, re-armed on every use. `finalStop` is set when the
 * runtime outlives a release (a persisting MOAT container): the timer then stays armed
 * past an explicit release and stops the runtime itself.
 */
const idleTimers = new Map<
  string,
  { timer: ReturnType<typeof setTimeout>; finalStop: (() => Promise<void>) | null }
>();

/** Commands running now, per registry key. The idle timer does nothing while one runs. */
const runningCommands = new Map<string, number>();

/**
 * Idle teardowns in progress, per registry key. A command returning to the key waits for
 * one, then starts fresh, rather than reconnecting to a runtime being stopped.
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
 * The MOAT run name a workspace defaults to. `resolveMoatSandbox` reconnects by name alone
 * and `purgeOldRuns` spares a container by name, so both must use this one.
 *
 * The digest is over the framed registry key. Joining the ids on `-` would give tenant `a-b`
 * with session `c` and tenant `a` with session `b-c` the same container.
 */
function defaultMoatRunName(identity: ScopePrincipal): string {
  const { key } = resolveScopeKey("session", identity);
  const digest = segmentDigest(key);
  // `readableSegment` is only for whoever reads `moat ls`; the digest makes the name unique.
  return `fsdev-${readableSegment(identity.sessionId).slice(0, 20)}-${digest}`;
}

function defaultMoatWorkspace(root: string, identity: ScopePrincipal): string {
  return workspaceFolder(root, "session", identity);
}

/**
 * The default workspace root for a provider. Vercel Sandbox runs as a user whose home is
 * `/vercel/sandbox`, and its `writeFiles` extracts at `/`, so a root outside that home fails
 * with `Cannot mkdir: Permission denied`.
 */
export function defaultDestinationFor(provider: SandboxProvider | undefined): string {
  if (provider?.type === "vercel") return "/vercel/sandbox/workspace";
  return "/workspace";
}

/** The default MOAT run name, for tests. */
export function resolveMoatRunNameForTest(
  identity: Pick<ScopePrincipal, "requestId" | "sessionId"> & Partial<ScopePrincipal>,
): string {
  return defaultMoatRunName(identity as ScopePrincipal);
}

/** The registry key a scope resolves to, for tests. */
export function resolveRegistryKeyForTest(
  scope: WorkspaceScope,
  identity: Pick<ScopePrincipal, "requestId" | "sessionId"> & Partial<ScopePrincipal>,
): string {
  return resolveScopeKey(scope, identity as ScopePrincipal).key;
}

/** The workspace directory a scope resolves to, for tests. */
export function resolveWorkspaceCwdForTest(
  scope: WorkspaceScope,
  identity: Pick<ScopePrincipal, "requestId" | "sessionId"> & Partial<ScopePrincipal>,
  ctx?: Pick<BlockContext, "dataRoot">,
): string {
  return workspaceFolder(dataRootOf(ctx), scope, identity as ScopePrincipal);
}

/**
 * The scope a provider works in; only `local` takes one. The registry key, the cold check
 * and cleanup must all read it here, or cleanup would miss the sandbox and leak it.
 */
function effectiveScope(provider: SandboxProvider): WorkspaceScope {
  return provider.type === "local" ? (provider.scope ?? "session") : "session";
}

/**
 * The registry key a scope resolves to.
 *
 * `run` and `session` are namespaced by tenant: their ids arrive on the request body, so
 * without it two tenants naming the same one would share a live sandbox. `user` and `org`
 * are shared across tenants, so they are keyed on that identity alone; when it is absent
 * they fall back to the session id, with its tenant.
 *
 * Components are length-framed, because raw ids joined on `:` can collide. An absent tenant
 * is framed too: any sentinel such as `"-"` is a valid tenant id.
 */
function resolveScopeKey(scope: WorkspaceScope, identity: ScopePrincipal): { key: string } {
  return { key: frameComponents([scope, ...scopeComponents(coreScope(scope), identity)]) };
}

/** `run` is this tool's name for the request; core spells the same scope `request`. */
function coreScope(scope: WorkspaceScope): ScopeName {
  return scope === "run" ? "request" : scope;
}

/** The folder a scope's files live in, under the app's data root. */
function workspaceFolder(root: string, scope: WorkspaceScope, identity: ScopePrincipal): string {
  return scopeFolder(root, coreScope(scope), identity);
}

/** The context's data root, or the engine's own fallback on a context no engine built. */
function dataRootOf(ctx: Pick<BlockContext, "dataRoot"> | undefined): string {
  return ctx?.dataRoot ?? defaultDataRoot(process.cwd());
}

// ---------------------------------------------------------------------------
// Mount discovery
// ---------------------------------------------------------------------------

/** Every collection mount on the block context (see {@link bashMountsOf}), with its durable collection id. */
function discoverMounts(
  ctx: BlockContext,
  explicit: BashCollectionSpec[] | undefined,
  exclude: string[] | undefined,
): Mount[] {
  const principal = principalFromContext(ctx);
  const mounts = bashMountsOf(ctx?.resources, explicit, exclude).map((m) => ({ ...m, collectionId: collectionIdFor(m.collection, principal) }));
  // Warn on explicit keys that weren't found in ctx — usually a config mistake.
  for (const spec of explicit ?? []) {
    const { key } = collectionMountSpec(spec);
    if (!mounts.some((m) => m.key === key)) {
      console.warn(`[bash] collection "${key}" was requested but not found on ctx.resources — skipped`);
    }
  }
  return mounts;
}


// ---------------------------------------------------------------------------
// Sandbox lifecycle helpers
// ---------------------------------------------------------------------------

async function createScopedSandbox(
  provider: SandboxProvider,
  identity: ScopePrincipal,
  root: string,
  destination: string,
  access: HarnessAccess | undefined,
): Promise<Sandbox> {
  let cwd: string | undefined;
  if (provider.type === "local" && !provider.cwd) {
    cwd = workspaceFolder(root, effectiveScope(provider), identity);
  }

  // MOAT defaults: a run name and workspace per session, persisted to avoid a cold boot per
  // tool call (~10–30s) and an apple-runtime mount race that makes `ls` fail with EPERM.
  // `frameworkManaged` lets the resolver overwrite our own yaml.
  let frameworkManaged = false;
  if (provider.type === "moat") {
    const overrides: Partial<typeof provider> = {};
    // From the same identity as the workspace below: the resolver reconnects by name alone,
    // so a name without the tenant would attach to another principal's container.
    if (!provider.runName) overrides.runName = defaultMoatRunName(identity);
    if (!provider.workspace) {
      overrides.workspace = defaultMoatWorkspace(root, identity);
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
 * Whether the provider must bring a container or instance up before the first command. Its
 * blocks then run a setup step on the cold path, which shows a status message; the others
 * are plain handlers.
 */
function providerNeedsSetup(provider: SandboxProvider): boolean {
  return (
    provider.type === "moat" ||
    provider.type === "vercel"
  );
}

// ---------------------------------------------------------------------------
// Hydrate / flush
// ---------------------------------------------------------------------------


/**
 * Seed the scratch and mount directories, then lay every mount's entries into the sandbox.
 * The markers keep an empty directory visible to `ls` and to the walk; the place filters
 * them out, so they never reach a collection.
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
 * Commit one file the write tool just wrote, and return why it was refused, or `null`. Not a
 * flush: on the bind-mount fast path, which never hydrated, a walk would read every existing
 * file as new.
 */
async function routeWrittenFile(
  entry: SandboxEntry,
  relativePath: string,
  content: string,
): Promise<string | null> {
  // The model often sends `./artifacts/foo.md`; `isScratch` matches bare prefixes.
  if (relativePath.startsWith("./")) relativePath = relativePath.slice(2);
  if (isScratch(relativePath)) return null;
  if (path.posix.basename(relativePath) === KEEP_MARKER) return null;

  const outcome = await entry.session.projection.put(relativePath, content);
  if (outcome === undefined) return null;
  // Returned as well as warned, so the model isn't told a refused write succeeded.
  const why = refusalReason(outcome);
  if (why !== null) console.warn(`[bash] ${why}`);
  return why;
}


// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates the `bashCommand`, `bashReadFile` and `bashWriteFile` handler blocks over one
 * lazily created sandbox, synced with the block's mounted collections.
 *
 * @throws {Error} when a `local` provider sets both `cwd` and `scope`.
 *
 * @example
 *   const { bashCommand } = createBashBlocks({
 *     provider: { type: "local" },
 *     collections: ["artifacts", { key: "skills", writable: false }],
 *   });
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
  // A level the provider can't hold: every call is refused, before any sandbox is made.
  const refusal = bashAccessRefusal(provider, access);
  const refuseUnheld = (): void => {
    if (refusal !== null) throw new Error(refusal);
  };
  /**
   * Refuse the write tool's own write: any under `read-only`, one that leaves `destination`
   * under `contained`. The sandbox itself handles a symlink.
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

  // A `run` folder goes when its request ends. Folders of requests that died first are swept on
  // first use, because the data root comes from the block context.
  const ownsRunFolders = keepsRunFolders(provider);

  // A persisting MOAT container survives `stop()`, so the idle release stops it by name. Not
  // one with an explicit `runName`: every session shares it, and its operator stops it.
  const outlivesRelease =
    provider.type === "moat" && provider.persist !== false && provider.runName === undefined;
  const stopPersistentMoatRun = (identity: ScopePrincipal, root: string): Promise<void> => {
    if (provider.type !== "moat") return Promise.resolve();
    return stopMoatRun({
      runName: provider.runName ?? defaultMoatRunName(identity),
      bin: provider.bin,
      workspace: provider.workspace ?? defaultMoatWorkspace(root, identity),
      runtime: provider.runtime,
    });
  };

  /** Restart the idle clock for the context's sandbox. */
  function markUsed(ctx: BlockContext): void {
    const identity = principalFromContext(ctx);
    armIdleRelease(
      resolveScopeKey(effectiveScope(provider), identity).key,
      outlivesRelease ? () => stopPersistentMoatRun(identity, dataRootOf(ctx)) : null,
    );
  }

  /** Run `command` on the context's sandbox, counted as running for the idle clock. */
  async function runCommand<T>(ctx: BlockContext, command: () => Promise<T>): Promise<T> {
    const { key } = resolveScopeKey(effectiveScope(provider), principalFromContext(ctx));
    runningCommands.set(key, (runningCommands.get(key) ?? 0) + 1);
    try {
      return await command();
    } finally {
      const left = (runningCommands.get(key) ?? 1) - 1;
      if (left > 0) runningCommands.set(key, left);
      else runningCommands.delete(key);
      // Idle counts from when the command finished.
      markUsed(ctx);
    }
  }

  async function getOrCreate(ctx: BlockContext): Promise<SandboxEntry> {
    refuseUnheld();
    // Before any await, so an idle release can't fire while the sandbox is being set up.
    markUsed(ctx);
    const identity = principalFromContext(ctx);
    const scope = effectiveScope(provider);
    const { key: registryKey } = resolveScopeKey(scope, identity);
    await idleTeardowns.get(registryKey);

    const existing = registry.get(registryKey);
    let entry: SandboxEntry;
    if (existing) {
      entry = isPending(existing) ? await existing.pending : existing;
    } else {
      // Set before awaiting, so concurrent callers share one creation.
      const pending = (async () => {
        const root = dataRootOf(ctx);
        if (ownsRunFolders) {
          void sweepRunFoldersOnce(root);
          await holdRunFolder(ctx, root, identity, () => releaseNow(registryKey));
        }
        const sandbox = await createScopedSandbox(provider, identity, root, destination, access);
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

  // No registry entry yet: the next call must boot or connect the sandbox.
  const isCold = (_value: unknown, ctx: BlockContext): boolean => {
    const identity = principalFromContext(ctx as any);
    const scope = effectiveScope(provider);
    return !registry.has(resolveScopeKey(scope, identity).key);
  };

  const ensureSandbox = needsSetup
    ? handler({
        // The provider type is in the name so a trace shows which sandbox a request used.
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

  // Purges stale framework-managed MOAT containers beyond `DEFAULT_MAX_CONTAINERS`, oldest
  // first, beside the cold boot.
  const purgeStaleContainers = provider.type === "moat"
    ? handler({
        name: "bash-purge-stale-containers",
        inputSchema: z.any(),
        // Logged, never thrown: a background step that throws fails a dispatched task's attempt,
        // whose work may have succeeded.
        execute: async (_input: unknown, ctx) => {
          try {
            const runName = provider.runName ?? defaultMoatRunName(principalFromContext(ctx));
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

  // Leaf handlers: used directly, or wrapped in a sequencer when the provider needs setup.

  // Derived from `scope`: a model told "scoped to this session" under `run` would leave work
  // for a later request that gets a different directory.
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

  // So the model can use paths relative to the workspace root.
  const cdPrefix = `${shellQuote(["cd", destination])} && `;

  const bashCommandLeaf = handler({
    name: needsSetup ? `bash-${provider.type}-exec` : "bash",
    description: bashCommandDescription,
    inputSchema: bashCommandInputSchema,
    outputSchema: bashCommandOutputSchema,
    execute: async (input, ctx) => {
      const result = await runCommand(ctx, async () => {
        const entry = await getOrCreate(ctx);
        const result = await entry.sandbox.executeCommand(cdPrefix + input.command);
        await flush(entry);
        return result;
      });
      return withShellWarning(options.outsideText, ctx, input.command, result);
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
    execute: async (input, ctx) => {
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

  // For a bind mount, write to the host filesystem directly instead of booting the container.
  // The mount source must be resolvable from the provider config alone.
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
        resolveScopeKey("session", principalFromContext(ctx)).key,
      );
      const liveEntry = cached && !isPending(cached) ? cached : null;
      const mounts = liveEntry?.mounts ?? discoverMounts(ctx, collections, exclude);
      if (mounts.length === 0) {
        console.warn(
          `[bash] bash-write-file at "${input.path}" found no mounted collections on ctx.resources — file written to host fs but NOT routed into any collection. Wire the bash mixin alongside the artifact/skills mixins on this generator.`,
        );
      }

      // Cold path: nothing has booted, and the host directory is the workspace. Hydrate over it
      // before the host write. Without a baseline the projection would refuse every path the
      // collection already holds as a conflict while the host file took the edit, and a later
      // hydrate would overwrite that edit.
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

      // Runs outside the container, so a `..` path or a symlink planted inside it throws instead
      // of reaching the host.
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

  // The purge runs beside the setup and never blocks the leaf.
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

  // MOAT writes to the host filesystem directly; Vercel needs the sandbox up first.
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

/** The host directory MOAT's container will mount, known before it boots. `undefined` for other providers. */
function resolveHostMountSourceForWrite(
  provider: SandboxProvider,
  ctx: BlockContext,
): string | undefined {
  if (provider.type !== "moat") return undefined;
  return provider.workspace ?? defaultMoatWorkspace(dataRootOf(ctx), principalFromContext(ctx));
}

/**
 * Refuse a `local` provider that sets both `cwd` and `scope`: runs would share one directory
 * while holding separate baselines over it, and overwrite each other's work.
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

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

/**
 * Stop and release the sandbox of the given context, if any. `provider` must be the one
 * passed to `createBashBlocks`. Errors are logged, never thrown.
 *
 * A `run` workspace's folder is removed here only when the context has no request-end hook.
 * That hook removes it after the request's background work, which may still use the folder.
 */
export async function releaseBashSandbox(
  provider: SandboxProvider,
  ctx: BlockContext,
): Promise<void> {
  const identity = principalFromContext(ctx);
  const scope = effectiveScope(provider);
  const { key: registryKey } = resolveScopeKey(scope, identity);
  await releaseNow(registryKey);
  if (keepsRunFolders(provider)) await releaseRunFolder(dataRootOf(ctx), identity);
}

/** Whether this provider keeps a `run` folder the framework made. A `cwd` the caller named is theirs to keep. */
function keepsRunFolders(provider: SandboxProvider): boolean {
  return provider.type === "local" && !provider.cwd && effectiveScope(provider) === "run";
}

/** Release `registryKey`'s entry now, and its idle clock. */
async function releaseNow(registryKey: string): Promise<void> {
  // Kept when the runtime outlives the release: the clock is then all that will stop it.
  const idle = idleTimers.get(registryKey);
  if (idle && !idle.finalStop) {
    clearTimeout(idle.timer);
    idleTimers.delete(registryKey);
  }
  await releaseEntry(registryKey);
}

/** Remove `registryKey`'s entry and stop its sandbox. Errors are logged, never thrown. */
async function releaseEntry(registryKey: string): Promise<void> {
  const value = registry.get(registryKey);
  if (!value) return;

  // Wait for a creation in flight, or it would set the entry again after the delete.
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
