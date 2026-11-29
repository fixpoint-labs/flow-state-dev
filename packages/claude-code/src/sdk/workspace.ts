// BP-011.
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
import { getPatternPrefix, isParameterizedPattern } from "@flow-state-dev/core/types";
import type { BlockContext, JsonObject, ResourceCollectionRef } from "@flow-state-dev/core/types";
import type { HarnessAccess, HarnessResolver } from "@flow-state-dev/core/harness";
import {
  collectionIdFor,
  createHostPlace,
  principalFromContext,
  projectionSession,
  type Mount,
  type ProjectionSession,
} from "@flow-state-dev/workspace";
import { z } from "zod";
import {
  claudeCodeAgent,
  runNamespace,
  type ClaudeCodeAgentOptions,
} from "./agent";
import { claudeCodeAgentHandleSchema } from "./types";
import { CLAUDE_CODE_WORKSPACE_OUTCOMES, claudeCodeWorkspaceResources, claudeCodeWorkspaceOutcomeStateSchema } from "./workspace-collections";

/** A collection selection entry. A bare string is `{ key, writable: true }`. */
export type ClaudeCodeWorkspaceCollectionSpec = string | { key: string; writable?: boolean };

export interface ClaudeCodeWorkspaceCapabilityOptions
  extends Omit<ClaudeCodeAgentOptions, "cwd" | "access"> {
  /**
   * Where the projection lands on disk, resolved once per run.
   *
   * A resolver rather than a constant, and not merely by convention: two runs
   * sharing one directory would each hydrate over the other's files and flush
   * the result back. Give each run its own.
   *
   * **Handed the context and nothing else**, like `cwd`, `sandbox` and `resume`
   * on the agent block, and for the same reason. This used to also receive the
   * run's input — whose `prompt` is the one value a caller, or a model holding
   * this capability's agent as a tool, controls. A host that could read it could
   * be written, in ordinary-looking code, to put the run's workspace wherever
   * the caller asked. `HarnessResolver` in `@flow-state-dev/core/types` carries
   * the full argument; this is the same hazard `cwd` has, under a different
   * name.
   */
  root: HarnessResolver<string>;
  /**
   * Which collections to mount. Default: every collection on `ctx.resources`
   * whose pattern gives a directory to mount it at.
   */
  collections?: ClaudeCodeWorkspaceCollectionSpec[];
  /** Accessor keys to skip during auto-discovery. */
  exclude?: string[];
  // BP-031, FIX-2997.
  /**
   * How far the run reaches. Default `"contained"`: the run writes inside the
   * workspace it was given and nowhere else, through its sandboxed shell (a
   * contained run has no file tool that writes), and loads no configuration
   * out of it. A projected directory
   * holds whatever the mounted collections hold, and in an application those
   * are written by its users, so a `CLAUDE.md` or a `.claude/settings.json`
   * among them is user input the run would otherwise obey.
   *
   * Each level is the agent block's own mapping (`claudeCodeAccessOptions`),
   * and wins over `sandbox`, `settingSources` and `disallowedTools` set here.
   * `"full"` runs with no sandbox, which is what a trusted-workspace
   * deployment wants and what nothing else should; `"read-only"` reads the
   * workspace and writes nothing.
   */
  access?: HarnessAccess;
  /** Block name. Default `"workspace-agent"`. */
  name?: string;
}

/**
 * Projections in flight, keyed by the id their chain is carrying.
 *
 * Module-level because hydrate and flush are separate blocks in one chain and
 * have nowhere else to meet, and a projection is not serialisable state.
 *
 * **Keyed by an id in SEQUENCER state, not by `runNamespace`.** That was the
 * first shape and it does not work: `runNamespace` identifies one block
 * INVOCATION — its `blockPath` comes from the block tree — so hydrate, the
 * agent, and flush each compute a different key and none of them finds what
 * the previous one left. The chain's own state is the thing all three steps
 * share, and it is per invocation of the chain, which is exactly the scope a
 * workspace has. The request id alone would be too coarse: a generator holding
 * this as a tool can call it several times in one request, and each call is a
 * separate workspace.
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


/** Duck-type check: is this entry on `ctx.resources` a collection ref? */
function isCollectionRef(value: unknown): value is ResourceCollectionRef<JsonObject> {
  if (value === null || typeof value !== "object") return false;
  return "pattern" in value && typeof value.pattern === "string" && "list" in value && typeof value.list === "function";
}

const normalizeSpec = (spec: ClaudeCodeWorkspaceCollectionSpec) =>
  typeof spec === "string" ? { key: spec } : spec;

/**
 * Every collection on the block context that can be mounted somewhere.
 *
 * Deliberately its own copy of the shape the bash tool discovers with, rather
 * than a shared helper: the two read different context surfaces today, and
 * converging them belongs with the change that touches both consumers. Named
 * here so that change knows where to look.
 */
function discoverMounts(
  ctx: Parameters<typeof principalFromContext>[0] & { resources?: Record<string, unknown> },
  explicit?: ClaudeCodeWorkspaceCollectionSpec[],
  exclude?: string[],
): Mount[] {
  const principal = principalFromContext(ctx);
  const excluded = new Set(exclude ?? []);
  const wanted = explicit
    ? new Map(explicit.map((s) => [normalizeSpec(s).key, normalizeSpec(s)]))
    : undefined;
  const mounts: Mount[] = [];
  const bag = ctx.resources;
  if (bag === undefined || typeof bag !== "object") return mounts;

  for (const [key, value] of Object.entries(bag)) {
    if (typeof value === "function") continue;
    // The run's own outcome log is not part of its workspace. Projecting it
    // would lay this run's conflicts into the directory as files, and the next
    // flush would read them back as the run's work.
    if (key === CLAUDE_CODE_WORKSPACE_OUTCOMES) continue;
    if (wanted ? !wanted.has(key) : excluded.has(key)) continue;
    if (!isCollectionRef(value)) continue;
    // A projected collection answers the duck-type — it has a `pattern` and a
    // `list` — and is not projectable through either. Its `list` is paged, so
    // hydrate's `for (const entry of await list())` throws before the run
    // starts, and it carries no mutators for a writable mount to flush
    // through. The brand is what separates them; the shape does not.
    if ("projected" in value && value.projected === true) {
      console.warn(
        `[workspace-agent] collection "${key}" is a read-through projection, so it cannot be mounted into a directory — skipped.`,
      );
      continue;
    }
    const prefix = getPatternPrefix(value.pattern);
    if (!prefix) continue;
    // A parameterized pattern's prefix stops at the first parameter, so
    // `data/[topic]/observations` mounts at `data` and its entries come back
    // addressed as `react/observations`. Core requires an object key for those
    // patterns, so the flush's `getOptional` throws on the string and the run
    // finishes having saved nothing. Skipped until a mount can carry the
    // parameters it would need to address them.
    if (isParameterizedPattern(value.pattern)) {
      console.warn(
        `[workspace-agent] collection "${key}" has parameterized pattern "${value.pattern}", whose entries cannot be addressed from a directory path — skipped.`,
      );
      continue;
    }
    mounts.push({
      prefix,
      collection: value as unknown as Mount["collection"],
      collectionId: collectionIdFor(value, principal),
      writable: wanted?.get(key)?.writable ?? true,
    });
  }
  return mounts;
}

/** Test entry point for mount discovery. */
export { discoverMounts as discoverMountsForTest };

/**
 * A directory's physical path — symlinks resolved, created if it does not
 * exist yet.
 *
 * The agent resolves `cwd` through `realpath` before handing it to the SDK, so
 * a root that is a symlink means the process works in one path while anything
 * naming the unresolved spelling describes another. `filesystem.allowWrite`
 * naming the wrong one grants the run write access to a directory it is not
 * in, and grants nothing where it is — and macOS `/tmp` is a symlink, which
 * makes that the ordinary case there rather than an exotic one.
 *
 * Resolving here, once, is what keeps the three readers — the place, `cwd` and
 * the sandbox — on one answer. `realpath` needs the directory to exist, hence
 * the `mkdir`; `createHostPlace` would have made it a moment later anyway.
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
      const workspaceId = `${runNamespace(ctx)}#${nextWorkspaceId++}`;
      await ctx.sequencer!.patchState({
        workspaceId,
        root,
      });
      await session.hydrate();
      // Registered only once hydrate has succeeded. `reconcile` is reached
      // through the agent's `onErrored` and through the tap after it, and this
      // step runs BEFORE both — so a projection registered ahead of a hydrate
      // that throws is one nothing will ever come back for. On a long-lived
      // server that is a projection and a baseline retained per failed
      // attempt.
      openWorkspaces.set(workspaceId, session);
    },
  });

  /**
   * Reconcile the run's workspace, once.
   *
   * Called from two places — the flush tap on the way out, and the sequencer's
   * `onErrored` when something threw — because a `.tap()` after a step does
   * NOT run when that step fails. Without the second caller a failed run left
   * its projection and baseline resident forever AND never carried its files
   * back, which is the worse half: the run did work and the work went nowhere.
   *
   * The registry entry is the "already handled" flag. It is removed before the
   * flush, so whichever caller arrives first does the work and the other
   * returns immediately.
   */
  const reconcile = async (ctx: Pick<BlockContext, "sequencer" | "resources" | "emit">): Promise<void> => {
      const key = ctx.sequencer?.state.workspaceId;
      if (typeof key !== "string") return;
      const session = openWorkspaces.get(key);
      if (session === undefined) return;
      // Removed before the flush, not after. A flush that throws still ends
      // this run's ownership of the directory; leaving the entry would let a
      // later block in the same run flush a projection whose place is gone.
      openWorkspaces.delete(key);

      // A directory that could not be read is reported rather than rethrown
      // into a run that has otherwise finished its work: nothing was decided,
      // and the run's files are still on disk. Any other failure is the run's
      // work NOT reaching the store, and `flush` rethrows it.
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
          // The paths themselves, not just a count: the fix for a contested
          // path is to stop two runs sharing it, and you cannot do that
          // without knowing which one they share.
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
    // The failure path. A `.tap()` after a step does not run when that step
    // throws, so this is the only hook that fires when the run itself fails —
    // and a sequencer takes no lifecycle hooks, which is why it lives on the
    // agent block rather than the chain. Composed with a caller's own hook
    // rather than replacing it.
    onErrored: async (error, ctx) => {
      // `finally`, not a second statement. A reconcile that rejects — the
      // content store is down, say — would otherwise exit this hook before the
      // caller's ran, and the block runtime swallows hook errors to preserve
      // the agent's own, so their cleanup is skipped with nothing said.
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
    // Declared HERE, not inherited from the blocks below. A capability's
    // `tools` do not carry resource declarations up to the flow — see
    // `./capability` for the full account of that seam.
    resources: claudeCodeWorkspaceResources,
    presets: {
      tools: { tools: [workspaceAgent] },
      default: ["tools"],
    },
  });
}
