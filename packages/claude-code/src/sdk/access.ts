// FIX-2900, FIX-2997.
/**
 * How each {@link HarnessAccess} level reaches Claude Code: the one place this
 * package writes a sandbox, tool or hook option for a level. `claudeCodeAgent`
 * hands it the level its run was fed and the options it built, and runs what
 * it answers.
 *
 * - nothing fed: the options as the host set them.
 * - `read-only`: the `Read`/`Grep`/`Glob` tools ceiling in `dontAsk`, the
 *   strict empty MCP set, no setting sources, every hook off.
 * - `contained`: the containment sandbox on the run's folder alone
 *   ({@link claudeCodeContainmentSandbox}, failing rather than running
 *   unsandboxed; a wider `allowWrite` the host set is dropped), no setting
 *   sources (a checkout's `.claude/settings.json` must not configure the run,
 *   which can write it), and none of {@link CONTAINED_OFF}: the tools that
 *   move the run out of its folder, and the file tools that write. The
 *   sandbox fences the shell, not a file tool, and no check before a file
 *   tool's write can hold: the sandboxed shell can swap a folder for a link
 *   out of the place between the check and the write. So a contained run
 *   writes through its shell. MCP servers the host hands the run are the
 *   host's own code and run outside the sandbox, so what they write is the
 *   host's to bound; with no setting sources, a checkout can add none.
 * - `full`: no sandbox.
 */
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { ClaudeCodeQueryOptions } from "./types";

/** The levels Claude Code holds with its own limits. */
export const CLAUDE_CODE_ACCESS: readonly HarnessAccess[] = ["read-only", "contained", "full"];

/**
 * Tools that move the run out of the folder it was handed: a confined
 * directory the run has already left is not a boundary.
 *
 * `disallowedTools` is the lever rather than an allowlist: the SDK documents
 * it as removing the tools from the model's context entirely, so they cannot
 * be used "even if they would otherwise be allowed".
 */
export const RELOCATION_TOOLS = ["EnterWorktree", "ExitWorktree"] as const;

/** The file tools that write. They run outside the sandbox, so a contained run has none. */
const FILE_WRITE_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit"] as const;

/** Every tool a contained run is without. */
const CONTAINED_OFF = [...RELOCATION_TOOLS, ...FILE_WRITE_TOOLS];

/**
 * The sandbox settings for a run working in `root`.
 *
 * `enabled` and `allowUnsandboxedCommands: false` are the constraint;
 * `allowWrite` adds the root to what the run may write, because the root is
 * not the directory the process itself is in. It is additive, not a fence.
 */
export function claudeCodeContainmentSandbox(root: string) {
  return {
    enabled: true,
    // A command asking to run unsandboxed is asking for the boundary to be
    // lifted. Refusing here is what makes it a boundary rather than a default
    // the run can talk its way out of.
    allowUnsandboxedCommands: false,
    filesystem: { allowWrite: [root] },
  };
}

/** The tools a read-only run is offered, and allowed without asking: reading ones only. */
const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"];

/** What the block's MCP set comes to with nothing relayed, for a read-only run. */
export type StrictMcpOptions = Pick<ClaudeCodeQueryOptions, "mcpServers" | "strictMcpConfig" | "settings">;

/**
 * The options one run takes at `level`, laid over the ones the block built.
 *
 * @param level The level the run was fed; `undefined` for none.
 * @param built The options the block built for the run.
 * @param root The run's working directory, its real path. A contained run needs one.
 * @param noMcp The strict, empty MCP set over the host's settings, for a read-only run.
 * @throws For a contained run with no folder to contain it in.
 */
export function claudeCodeAccessOptions(
  level: HarnessAccess | undefined,
  built: ClaudeCodeQueryOptions,
  root: string | undefined,
  noMcp: () => StrictMcpOptions,
): ClaudeCodeQueryOptions {
  switch (level) {
    case undefined:
      return built;
    case "read-only": {
      // The `tools` ceiling: `allowedTools` alone is widened by a checkout's own `permissions.allow` under `dontAsk`.
      const mcp = noMcp();
      return {
        ...built,
        ...mcp,
        tools: [...READ_ONLY_TOOLS],
        allowedTools: [...READ_ONLY_TOOLS],
        permissionMode: "dontAsk",
        settingSources: [],
        settings: { ...mcp.settings, disableAllHooks: true },
      };
    }
    case "contained": {
      if (root === undefined) {
        throw new Error("Claude Code can't hold a contained run with no working directory to contain it in.");
      }
      const { additionalDirectories: _wider, ...rest } = built as ClaudeCodeQueryOptions & { additionalDirectories?: unknown };
      return {
        ...rest,
        sandbox: { ...claudeCodeContainmentSandbox(root), failIfUnavailable: true },
        disallowedTools: [...new Set([...(built.disallowedTools ?? []), ...CONTAINED_OFF])],
        settingSources: [],
      };
    }
    case "full": {
      const { sandbox: _sandbox, ...rest } = built;
      return rest;
    }
  }
}
