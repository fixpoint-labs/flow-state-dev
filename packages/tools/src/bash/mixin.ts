/**
 * Bash mixin factory — bundles bash tool blocks, context guidance,
 * and an auto-discovered view of installed resource collections.
 *
 * Collections to mount are discovered at runtime from the unified
 * `ctx.resources` registry. Any entry that is a `ResourceCollectionRef`
 * is mounted at its pattern prefix. Consumers that want to narrow (or
 * exclude) can do so via the `collections` / `exclude` options.
 *
 * No `resources` option: the bash mixin does not install resources
 * itself. Collections are installed by their owning mixins (e.g. an
 * artifacts mixin declares the `artifacts` collection, a skills
 * mixin declares `skills`). Attaching the bash mixin to a
 * generator that also has those mixins installed is enough — bash
 * inherits the collections from the shared resource registry.
 *
 * @example
 * ```ts
 * // Zero-config: mount every collection installed on the block.
 * const bashMixin = createBashMixin({
 *   provider: { type: "local" },
 * });
 *
 * // Narrow to specific collections:
 * const bashMixin = createBashMixin({
 *   provider: { type: "local" },
 *   collections: ["artifacts"],
 * });
 * ```
 */

import { defineMixin, handler, type utility } from "@flow-state-dev/core";
import type { ProjectedEntryExtra } from "@flow-state-dev/workspace";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { SandboxProvider } from "./types";
import { createBashBlocks, defaultDestinationFor, releaseBashSandbox, type BashCollectionSpec } from "./blocks";
import type { CollectionMount } from "@flow-state-dev/workspace/internal";
import { bashMountsOf } from "./projection-setup";
import path from "node:path";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CreateBashMixinOptions {
  /**
   * Explicit list of collections to mount. Strings are shorthand for
   * writable mounts; `{ key, writable: false }` opts a specific collection
   * out of flush-back. When omitted, every collection on the block's
   * resource context is mounted (default).
   */
  collections?: BashCollectionSpec[];

  /** Keys to skip during auto-discovery. Ignored when `collections` is set. */
  exclude?: string[];

  /** Sandbox provider. Default: `{ type: "just-bash" }`. */
  provider?: SandboxProvider;

  /** Virtual workspace root. Default: `"/workspace"` for most providers, `"/vercel/sandbox/workspace"` for the Vercel adapter (required for tarball-extract permissions). */
  destination?: string;

  /**
   * Extra state stamped on each file written back to a collection.
   * Receives the workspace-relative path (e.g. `artifacts/notes.md`).
   *
   * The workspace sets `path`, `hash`, and `updatedAt`. A value returned
   * for one of those keys is ignored.
   */
  createState?: (relativePath: string) => ProjectedEntryExtra;

  /**
   * How far the workspace's commands and its write tool reach
   * (`CreateBashBlocksOptions.access`). A provider that can't hold the level
   * refuses every call with the reason. Default: unset.
   */
  access?: HarnessAccess;

  /**
   * Checks what a command printed for attempts to misuse the model that reads
   * it (`utility.outsideTextCheck`), when the command runs `gh`, `curl` or
   * `wget`: a guess, which a script or a saved file gets past. Unset: not checked.
   */
  outsideText?: utility.OutsideTextCheck;
}

// ---------------------------------------------------------------------------
// Context guidance
// ---------------------------------------------------------------------------

function buildWorkspaceBoundary(destination: string): string {
  return `Your workspace directory is ${destination}. You must only read, write, and operate on files within this directory. Do not access, list, or traverse files or directories outside of ${destination} — including home directories, other orgs, or system paths. This applies to all commands, scripts, and embedded code (Python, Node, etc.).`;
}

/**
 * Dynamic guidance. Runs per-turn so the list of mounted directories reflects
 * whatever collections are currently installed on the block's resource
 * context — mounts change as mixins are added or removed via dynamic
 * `uses:` resolvers.
 */
function buildGuidance(
  provider: SandboxProvider,
  destination: string,
  mounts: CollectionMount[],
): string {
  const base = buildProviderLines(provider, destination);
  const mountsLine = buildMountsGuidance(destination, mounts);
  return [base, mountsLine].filter(Boolean).join(" ");
}

function buildProviderLines(provider: SandboxProvider, destination: string): string {
  const boundary = buildWorkspaceBoundary(destination);
  switch (provider.type) {
    case "just-bash": {
      const lines: string[] = [
        "You have a sandboxed bash workspace with 60+ built-in commands (curl, find, join, jq, awk, sed, grep, rg, sort, column, yq, html-to-markdown, etc.). You are not able to install new packages or dependencies, you must only use the packages that are already installed.",
        boundary,
      ];
      if (provider.python) lines.push("Python 3 is available via the `python3` command.");
      if (provider.javascript) {
        lines.push("JavaScript/TypeScript execution is available via `js-exec` (QuickJS WASM). You do not have node installed.");
      }
      if (provider.network?.dangerouslyAllowFullInternetAccess) {
        lines.push("Network access: full internet access via `curl`.");
      } else if (provider.network?.allowedUrls && provider.network.allowedUrls.length > 0) {
        const domains = provider.network.allowedUrls.map((u) => u.url).join(", ");
        lines.push(`Network access: restricted to ${domains} via \`curl\`.`);
      } else {
        lines.push("No network access.");
      }
      return lines.join(" ");
    }
    case "local": {
      const scope = provider.scope ?? "session";
      return [
        `You have a local bash workspace (${scope}-scoped) with full access to host binaries (npm, python, gcc, etc.).`,
        boundary,
      ].join(" ");
    }
    case "vercel":
      return `You have a Vercel Sandbox bash workspace. ${boundary}`;
    case "moat": {
      const hostList = (provider.allowHosts ?? []).join(", ") || "no hosts";
      return `You have a MOAT-isolated bash workspace running in a container. Outbound network access is restricted to: ${hostList}. ${boundary}`;
    }
    case "custom":
      return `You have a bash workspace. ${boundary}`;
  }
}

/**
 * Build the mounts + scratch guidance sentence: lists which directories are
 * saved (and to which collection), and tells the agent about `./tmp/` as
 * explicit scratch space. Runs per-turn via the dynamic context formatter.
 */
function buildMountsGuidance(destination: string, mounts: CollectionMount[]): string {
  const lines: string[] = [];
  if (mounts.length === 0) {
    lines.push(
      "No collections are currently mounted — files you create or modify will not persist beyond this session unless placed under a known collection path.",
    );
  } else {
    const descriptions = mounts.map((m) => {
      const verb = m.writable === false ? "read-only mount" : "saved to the";
      const target = m.writable === false ? `of "${m.key}"` : `"${m.key}" collection`;
      return `  - ${path.posix.join(destination, m.prefix)}/ — ${verb} ${target}`;
    });
    lines.push("Files are saved as follows:");
    lines.push(...descriptions);
  }
  lines.push(
    `Use ${path.posix.join(destination, "tmp")}/ for scratch files you do not want persisted. Files created anywhere else are discarded on save with a warning.`,
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates a bash mixin that bundles tool blocks and context guidance.
 *
 * Returned mixin has two presets (both on by default):
 * - `tools` — the three bash handler blocks (bashCommand, bashReadFile, bashWriteFile)
 * - `guidance` — dynamic context function describing the workspace + mounted paths
 */
export function createBashMixin(options: CreateBashMixinOptions = {}) {
  const {
    collections,
    exclude,
    provider = { type: "just-bash" },
    destination,
    access,
    outsideText,
    createState = (relativePath) => ({
      title: path.basename(relativePath),
    }),
  } = options;

  const { bashCommand, bashReadFile, bashWriteFile } = createBashBlocks({
    collections,
    exclude,
    provider,
    destination,
    createState,
    ...(access === undefined ? {} : { access }),
    outsideText,
  });

  const resolvedDestination = destination ?? defaultDestinationFor(provider);

  const mixin = defineMixin({
    name: "bash",

    presets: {
      tools: {
        tools: [bashCommand, bashReadFile, bashWriteFile],
      },
      guidance: {
        context: [(_input: unknown, ctx) => buildGuidance(provider, resolvedDestination, bashMountsOf(ctx?.resources, collections, exclude))],
      },
      default: ["tools", "guidance"],
    },
  });

  /**
   * Release this mixin's sandbox at request end: a non-persisting MOAT
   * container is stopped, and a local sandbox's background jobs are stopped.
   * A sandbox no command has used for 30 minutes is released anyway, so
   * wiring this only makes the release prompt. Wire it via
   * `defineFlow({ request: { hooks: { requestFinished: [bashMixin.cleanupBlock] } } })`.
   *
   * Returned unconditionally so the mixin shape is stable across providers.
   */
  const cleanupBlock = handler({
    name: "bash-cleanup",
    execute: async (_input: unknown, ctx) => {
      await releaseBashSandbox(provider, ctx);
    },
  });

  return Object.assign(mixin, { cleanupBlock });
}
