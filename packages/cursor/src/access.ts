// FIX-2900, FIX-2997.
/**
 * How each {@link HarnessAccess} level reaches Cursor: the one place this
 * package writes a sandbox or tool option for a level. `cursorAgent` hands it
 * the level its run was fed and the host's options, and runs what it answers.
 *
 * - nothing fed: the host's options, exactly as they are.
 * - `read-only`: reading tools only (an allowlist, so a tool Cursor adds later
 *   is not offered), no MCP server, custom tool or subagent, no settings from
 *   the checkout.
 * - `full`: the sandbox off.
 *
 * Cursor doesn't hold `contained`: its sandbox fences the shell, but its file
 * tool still writes under /tmp, whatever the sandbox policy says, and the SDK
 * offers no hook before an edit to refuse one. A run fed `contained` fails
 * before it starts, and a host reading `enforcesAccess` gives it no run.
 */
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { CursorCreateOptions, CursorSendOptions } from "./types";

/** The levels Cursor holds with its own limits. */
export const CURSOR_ACCESS: readonly HarnessAccess[] = ["read-only", "full"];

/**
 * The tools a read-only run is offered: reading ones only. An allowlist, so a
 * tool Cursor adds later is not offered; without `mcp`, no MCP tool is either.
 */
const READ_ONLY_TOOLS = ["read", "grep", "glob", "ls", "semSearch", "readLints", "readTodos"];

type CreateOptions = CursorCreateOptions & { local?: { cwd?: string } };

/**
 * The create (and resume) options one run takes at `level`, a level Cursor
 * holds, over the host's options with the run's directory already folded in.
 */
export function cursorCreateOptionsFor(level: "read-only" | "full" | undefined, merged: CreateOptions): CreateOptions {
  const local = merged.local ?? {};
  switch (level) {
    case undefined:
      return merged;
    case "read-only": {
      // Cursor keeps none of these on the agent, so a resume takes them again.
      const { agents: _agents, ...rest } = merged;
      const { customTools: _customTools, ...readOnlyLocal } = local;
      return { ...rest, tools: [...READ_ONLY_TOOLS], mcpServers: {}, local: { ...readOnlyLocal, settingSources: [] } };
    }
    case "full":
      return { ...merged, local: { ...local, sandboxOptions: { enabled: false } } };
  }
}

/** The send options one run takes at `level`: on read-only, the host's without the MCP servers or custom tools a send can add. */
export function cursorSendOptionsFor(level: HarnessAccess | undefined, sendOptions: CursorSendOptions | undefined): CursorSendOptions | undefined {
  if (level !== "read-only" || sendOptions === undefined) return sendOptions;
  const { mcpServers: _mcpServers, local, ...rest } = sendOptions;
  const { customTools: _customTools, ...sendLocal } = local ?? {};
  return { ...rest, ...(local === undefined ? {} : { local: sendLocal }) };
}
