/**
 * `createClaudeCodeWorkspaceCapability` — a coding run whose files are resources.
 *
 * The agent block on its own is handed a directory and left there: whatever it
 * writes stays on that disk, and nothing carries it back. This capability
 * closes both ends. Before the run, every mounted resource collection is laid
 * into the directory; after it, what changed is reconciled back, and the paths
 * that could not be settled are written where the caller can read them.
 *
 * Composed as a sequencer rather than folded into the handler, because a
 * handler does not call other blocks.
 */
import { mkdirSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { defineCapability, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { harnessRunNamespace, type HarnessAccess, type HarnessResolver } from "@flow-state-dev/core/harness";
import {
  collectionIdFor,
  createHostPlace,
  principalFromContext,
  projectionSession,
  type Mount,
  type ProjectionSession,
} from "@flow-state-dev/workspace";
import { mountsOf } from "@flow-state-dev/workspace/internal";
import { z } from "zod";
import {
  claudeCodeAgent,
  type ClaudeCodeAgentOptions,
} from "./agent";
import { claudeCodeAgentHandleSchema } from "./types";
import { CLAUDE_CODE_WORKSPACE_OUTCOMES, claudeCodeWorkspaceResources, claudeCodeWorkspaceOutcomeStateSchema } from "./workspace-collections";

/** A collection selection entry. A bare string is `{ key, writable: true }`. */
export type ClaudeCodeWorkspaceCollectionSpec = string | { key: string; writable?: boolean };

export interface ClaudeCodeWorkspaceCapabilityOptions
  extends Omit<ClaudeCodeAgentOptions, "cwd" | "access"> {
  /**
   * Where the projection lands on disk, resolved once per run. Give each run
   * its own: two runs sharing one would hydrate over each other's files.
   * **Handed the context alone**, never the prompt, for the reason the agent's
   * `cwd` is (see `HarnessResolver`).
   */
  root: HarnessResolver<string>;
  /**
   * Which collections to mount. Default: every collection on `ctx.resources`
   * whose pattern gives a directory to mount it at.
   */
  collections?: ClaudeCodeWorkspaceCollectionSpec[];
  /** Accessor keys to skip during auto-discovery. */
  exclude?: string[];
  /**
   * How far the run reaches. Default `"contained"`: it writes inside the
   * workspace only and loads no configuration from it, since mounted
   * collections hold user-written files (a `CLAUDE.md` among them is user
   * input). The level is the agent's mapping (`claudeCodeAccessOptions`) and
   * wins over `sandbox`, `settingSources` and `disallowedTools`. `"full"` is
   * for a trusted workspace only; `"read-only"` writes nothing.
   */
  access?: HarnessAccess;
  /** Block name. Default `"workspace-agent"`. */
  name?: string;
}

/**
 * Projections in flight, keyed by the id their chain carries. Module-level
 * because hydrate and flush are separate blocks and a projection is not
 * serialisable.
 *
 * **Keyed by an id in SEQUENCER state**: `harnessRunNamespace` differs per
 * block, and the request id is too coarse when one request calls the tool
 * twice.
 */
const openWorkspaces = new Map<string, ProjectionSession>();

/** State the chain carries so its three steps address one workspace. */
const workspaceSequencerState = z.object({
  /** Key into `openWorkspaces`. Minted by hydrate, read by the other two. */
  workspaceId: z.string().nullable().default(null),
  /**
   * Hydrate resolves this once. A resolver can mint a fresh directory on each call,
   * so both the agent's cwd and the sandbox's writable path read it through `rootFor`.
   */
  root: z.string().nullable().default(null),
});

let nextWorkspaceId = 0;


/**
 * Every collection on the block context that can be mounted somewhere:
 * workspace's {@link mountsOf} (the rule the bash tool mounts by), less the
 * run's own outcome log, each with its durable collection id.
 */
function discoverMounts(
  ctx: Parameters<typeof principalFromContext>[0] & { resources?: Record<string, unknown> },
  explicit?: ClaudeCodeWorkspaceCollectionSpec[],
  exclude?: string[],
): Mount[] {
  const principal = principalFromContext(ctx);
  return mountsOf(ctx.resources, explicit, exclude, (key, pattern, why) => {
    if (why === "projected") {
      console.warn(
        `[workspace-agent] collection "${key}" is a read-through projection, so it cannot be mounted into a directory — skipped.`,
      );
    } else if (why === "parameterized") {
      console.warn(
        `[workspace-agent] collection "${key}" has parameterized pattern "${pattern}", whose entries cannot be addressed from a directory path — skipped.`,
      );
    }
  })
    // The run's own outcome log is not part of its workspace. Projecting it
    // would lay this run's conflicts into the directory as files, and the next
    // flush would read them back as the run's work.
    .filter((mount) => mount.key !== CLAUDE_CODE_WORKSPACE_OUTCOMES)
    .map((mount) => ({
      prefix: mount.prefix,
      collection: mount.collection as unknown as Mount["collection"],
      collectionId: collectionIdFor(mount.collection, principal),
      writable: mount.writable,
    }));
}

/** Test entry point for mount discovery. */
export { discoverMounts as discoverMountsForTest };

/**
 * A directory's physical path, symlinks resolved, created if missing. The
 * place, `cwd` and the sandbox's `allowWrite` must name one spelling, or the
 * sandbox grants write access where the run is not (macOS `/tmp` is a symlink).
 */
function physicalPath(root: string): string {
  const absolute = resolve(root);
  mkdirSync(absolute, { recursive: true });
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/**
 * Create the workspace-agent capability.
 *
 * Every `claudeCodeAgent` option is forwarded except `cwd`, which this
 * capability owns: the directory is the projection's, and a caller setting it
 * would point the run at a tree the projection never filled.
 */
export function createClaudeCodeWorkspaceCapability(
  options: ClaudeCodeWorkspaceCapabilityOptions,
) {
  const {
    root: resolveRoot,
    collections,
    exclude,
    access = "contained",
    name = "workspace-agent",
    ...agentOptions
  } = options;

  const rootFor = (ctx: Pick<BlockContext, "sequencer">): string => {
    const root = ctx.sequencer?.state.root;
    if (typeof root !== "string" || root === "") {
      throw new Error(
        "[workspace-agent] no workspace is open for this run — the agent block ran without its hydrate step. It is only usable inside the sequencer this capability builds.",
      );
    }
    return root;
  };

  const hydrateWorkspace = handler({
    name: `${name}-hydrate`,
    description: "Lay the mounted collections into the run's workspace directory.",
    inputSchema: z.object({ prompt: z.string() }),
    sequencerStateSchema: workspaceSequencerState,
    execute: async (input, ctx) => {
      // Resolved ONCE, here, and read from the chain's state everywhere else.
      const root = physicalPath(await resolveRoot(ctx));
      const session = projectionSession({
        place: createHostPlace(root),
        mounts: discoverMounts(ctx, collections, exclude),
      });
      const workspaceId = `${harnessRunNamespace(ctx)}#${nextWorkspaceId++}`;
      await ctx.sequencer!.patchState({
        workspaceId,
        root,
      });
      await session.hydrate();
      // Registered only after hydrate succeeds: nothing reconciles a hydrate
      // that threw, so an earlier entry would leak.
      openWorkspaces.set(workspaceId, session);
    },
  });

  /**
   * Reconcile the run's workspace, once. Called from the flush tap and the
   * agent's `onErrored`, because a `.tap()` does not run when its step fails.
   * The registry entry is the "already handled" flag: whichever caller arrives
   * first does the work.
   */
  const reconcile = async (ctx: Pick<BlockContext, "sequencer" | "resources" | "emit">): Promise<void> => {
      const key = ctx.sequencer?.state.workspaceId;
      if (typeof key !== "string") return;
      const session = openWorkspaces.get(key);
      if (session === undefined) return;
      // Removed before the flush: a throwing flush still ends ownership.
      openWorkspaces.delete(key);

      // An unreadable directory is reported, not rethrown: nothing was
      // decided and the files are still on disk. Other failures rethrow.
      const settled = await session.flush();
      if (!settled.readable) {
        await ctx.emit.status(
          `Workspace could not be read at the end of this run, so nothing was saved back: ${settled.error.message}`,
        );
        return;
      }
      const { outcomes } = settled;

      const unsettled = outcomes.filter(
        (o) => o.kind === "orphan" || o.kind === "conflict" || o.kind === "contested",
      );
      if (unsettled.length === 0) return;

      const at = Date.now();
      const log = ctx.resources[CLAUDE_CODE_WORKSPACE_OUTCOMES];
      if (log == null || !("getOrCreate" in log)) {
        throw new Error(`[workspace-agent] Cannot record workspace outcomes. The flow must declare the "${CLAUDE_CODE_WORKSPACE_OUTCOMES}" collection.`);
      }
      for (const outcome of unsettled) {
        const state = claudeCodeWorkspaceOutcomeStateSchema.parse({ ...outcome, at });
        const ref = await log.getOrCreate(`${key}/${outcome.path}`, state);
        await ref.patchState(state);
      }

      const conflicts = unsettled.filter((o) => o.kind === "conflict").length;
      const contested = unsettled.filter((o) => o.kind === "contested");
      const orphans = unsettled.length - conflicts - contested.length;
      await ctx.emit.status(
        [
          conflicts > 0
            ? `${conflicts} file(s) changed elsewhere while this run held them and were not overwritten`
            : null,
          // The paths, not a count: the fix is to stop two runs sharing them.
          contested.length > 0
            ? `${contested.length} file(s) are being written by another run and were not overwritten: ${contested
                .map((o) => o.path)
                .join(", ")}`
            : null,
          orphans > 0
            ? `${orphans} file(s) written outside every mounted collection and not saved`
            : null,
        ]
          .filter(Boolean)
          .join("; "),
      );
  };

  const flushWorkspace = handler({
    name: `${name}-flush`,
    description: "Reconcile the run's workspace back into its collections.",
    inputSchema: z.any(),
    resources: claudeCodeWorkspaceResources,
    execute: (_input, ctx) => reconcile(ctx),
  });

  const agent = claudeCodeAgent({
    ...agentOptions,
    // The failure path: a sequencer takes no lifecycle hooks, so it lives on
    // the agent block, composed with the caller's own hook.
    onErrored: async (error, ctx) => {
      // `finally`: a rejecting reconcile must not skip the caller's hook,
      // whose errors the runtime would swallow silently.
      try {
        await reconcile(ctx);
      } finally {
        await agentOptions.onErrored?.(error, ctx);
      }
    },
    // Owned by this capability: the directory is the projection's, and it is
    // read from the sequencer state that hydrate wrote.
    cwd: rootFor,
    // The level is the agent's to hold: its mapping fences the run to `cwd`, the projection's root.
    access: () => access,
  });

  const workspaceAgent = sequencer({
    name,
    description:
      "Run the Claude Code Agent SDK against a workspace projected from resource collections, and reconcile what it changed back into them.",
    inputSchema: z.object({ prompt: z.string() }),
    outputSchema: claudeCodeAgentHandleSchema,
    stateSchema: workspaceSequencerState,
  })
    .tap(hydrateWorkspace)
    .step(agent)
    .tap(flushWorkspace);

  return defineCapability({
    name,
    // Declared HERE: a capability's `tools` carry no resources up (see `./capability`).
    resources: claudeCodeWorkspaceResources,
    presets: {
      tools: { tools: [workspaceAgent] },
      default: ["tools"],
    },
  });
}
