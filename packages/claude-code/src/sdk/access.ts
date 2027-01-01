/**
 * How each {@link HarnessAccess} level reaches Claude Code: the one place this
 * package writes a sandbox, tool or hook option for a level. `claudeCodeAgent`
 * hands it the level its run was fed and the options it built, and runs what
 * it answers.
 *
 * - nothing fed: the options as the host set them.
 * - `read-only`: the `Read`/`Grep`/`Glob` tools ceiling in `dontAsk`, the
 *   strict MCP set of the host's vouched read tools alone (empty with none),
 *   no setting sources, every hook off.
 * - `contained`: the containment sandbox on the run's folder alone
 *   ({@link claudeCodeContainmentSandbox}, failing rather than running
 *   unsandboxed; a wider `allowWrite` the host set is dropped), no tool that
 *   moves the run out of it ({@link RELOCATION_TOOLS}), no setting sources (a
 *   checkout's `.claude/settings.json` must not configure the run, which can
 *   write it), and a `PreToolUse` callback that refuses a file tool's write
 *   outside the folder: the sandbox fences the shell, not a file tool a host
 *   approved. A callback hook runs even with `disableAllHooks`. The callback
 *   knows the file tools by name ({@link FILE_WRITES}): a file tool the SDK
 *   adds later writes unchecked until it is listed there. The check runs when
 *   the tool is called, not when it writes: a sandboxed shell command (one
 *   left running in the background too) that swaps a folder in the place for
 *   a link out of it between the two can make a file tool write outside. That
 *   is a known gap, kept so a contained run keeps its edit tools. MCP servers the
 *   host hands the run are the host's own code and run outside the sandbox,
 *   so what they write is the host's to bound; with no setting sources, a
 *   checkout can add none.
 * - `full`: no sandbox.
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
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
    // Refused, or the run could ask its way out of the boundary.
    allowUnsandboxedCommands: false,
    filesystem: { allowWrite: [root] },
  };
}

/** The tools a read-only run is offered, and allowed without asking: reading ones only. */
const READ_ONLY_TOOLS = ["Read", "Grep", "Glob"];

/** The file tools that write, and the input field naming the file each writes. */
const FILE_WRITES: Record<string, "file_path" | "notebook_path"> = {
  Write: "file_path",
  Edit: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/** What the block's MCP set comes to for a read-only run: the host's vouched read tools, or none. */
export type StrictMcpOptions = Pick<ClaudeCodeQueryOptions, "mcpServers" | "strictMcpConfig" | "settings">;

/**
 * The options one run takes at `level`, laid over the ones the block built.
 *
 * @param level The level the run was fed; `undefined` for none.
 * @param built The options the block built for the run.
 * @param root The run's working directory, its real path. A contained run needs one.
 * @param noMcp The strict MCP set over the host's settings, for a read-only run: its vouched read tools, or none.
 * @param readToolNames The names a read-only run calls those tools by, allowed without asking beside the reading tools.
 * @throws For a contained run with no folder to contain it in.
 */
export function claudeCodeAccessOptions(
  level: HarnessAccess | undefined,
  built: ClaudeCodeQueryOptions,
  root: string | undefined,
  noMcp: () => StrictMcpOptions,
  readToolNames: readonly string[] = [],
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
        allowedTools: [...READ_ONLY_TOOLS, ...readToolNames],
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
        disallowedTools: [...new Set([...(built.disallowedTools ?? []), ...RELOCATION_TOOLS])],
        settingSources: [],
        hooks: withPreToolUse(built.hooks, fileWritesInside(root)),
      };
    }
    case "full": {
      const { sandbox: _sandbox, ...rest } = built;
      return rest;
    }
  }
}

type PreToolUseCallback = (input: { tool_name?: string; tool_input?: unknown }) => Promise<Record<string, unknown>>;
type Hooks = NonNullable<ClaudeCodeQueryOptions["hooks"]>;

/** `hooks` with `callback` added to its `PreToolUse` matchers, every other hook kept. */
function withPreToolUse(hooks: ClaudeCodeQueryOptions["hooks"], callback: PreToolUseCallback): Hooks {
  const existing = (hooks as Record<string, unknown[]> | undefined) ?? {};
  return { ...existing, PreToolUse: [...(existing.PreToolUse ?? []), { hooks: [callback] }] };
}

/** A `PreToolUse` callback that refuses a file tool's write whose target is outside `root`. */
function fileWritesInside(root: string): PreToolUseCallback {
  return async (input) => {
    const field = FILE_WRITES[input.tool_name ?? ""];
    const target = field === undefined ? undefined : (input.tool_input as Record<string, unknown> | undefined)?.[field];
    if (typeof target !== "string" || isInside(root, target)) return {};
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `This run is contained to ${root}: ${target} is outside it, so it can't be written.`,
      },
    };
  };
}

/**
 * Whether `target`, read against `root`, lands inside it: resolved lexically,
 * then through the real path of its nearest existing ancestor, so a link
 * inside the folder that points out of it is outside. Checked when the tool
 * is called, not when it writes: a sandboxed shell command could swap a link
 * in between, so this narrows a file tool and is not a boundary on its own.
 */
function isInside(root: string, target: string): boolean {
  const lexical = resolve(root, target);
  if (!within(root, lexical)) return false;
  let existing = lexical;
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return false;
    existing = parent;
  }
  let real: string;
  try {
    real = realpathSync(existing);
  } catch {
    return false;
  }
  return within(root, real) && isAbsolute(real);
}

function within(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}
