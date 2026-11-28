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
 * - `contained`: Cursor's local sandbox on, no extra directory (`local.dirs`)
 *   and no settings from the checkout. Only where this machine has the sandbox
 *   (`probeCursorSandbox`); else no run. The sandbox writes /tmp by default and
 *   reads a policy from the checkout's `.cursor/sandbox.json` that can widen
 *   it, so the turn runs under the harness's own policy
 *   ({@link CONTAINED_POLICY}), laid before the run and taken away after
 *   ({@link layContainedPolicy}); a checkout holding another gets no run.
 * - `full`: the sandbox off.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import type { CursorCreateOptions, CursorSendOptions } from "./types";

/** The levels Cursor holds with its own limits. */
export const CURSOR_ACCESS: readonly HarnessAccess[] = ["read-only", "contained", "full"];

/**
 * The tools a read-only run is offered: reading ones only. An allowlist, so a
 * tool Cursor adds later is not offered; without `mcp`, no MCP tool is either.
 */
const READ_ONLY_TOOLS = ["read", "grep", "glob", "ls", "semSearch", "readLints", "readTodos"];

/** The sandbox policy a contained turn runs under: no write to /tmp, and nothing the checkout's own adds. */
export const CONTAINED_POLICY = JSON.stringify({ disableTmpWrite: true });

type CreateOptions = CursorCreateOptions & { local?: { cwd?: string } };

/**
 * The create (and resume) options one run takes at `level`, over the host's
 * options with the run's directory already folded in.
 */
export function cursorCreateOptionsFor(level: HarnessAccess | undefined, merged: CreateOptions): CreateOptions {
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
    case "contained": {
      const { dirs: _wider, ...containedLocal } = local;
      return { ...merged, local: { ...containedLocal, settingSources: [], sandboxOptions: { enabled: true } } };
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

/**
 * Lay {@link CONTAINED_POLICY} at `<cwd>/.cursor/sandbox.json` for one turn,
 * and hand back what takes away what this laid (the file, and `.cursor/` when
 * this made it), so the host's commit never picks it up. A checkout already
 * holding exactly that policy is left as it is.
 *
 * @throws When the checkout holds a policy of its own: it could widen the
 *   sandbox, and a run can't be contained under it.
 */
export function layContainedPolicy(cwd: string): () => void {
  const dir = join(cwd, ".cursor");
  const file = join(dir, "sandbox.json");
  if (existsSync(file)) {
    const held = readFileSync(file, "utf8");
    if (sameJson(held, CONTAINED_POLICY)) return () => {};
    throw new Error(
      `the checkout holds its own Cursor sandbox policy (${file}), which can widen the sandbox, so a run can't be held contained there. ` +
        `Remove it, or set it to ${CONTAINED_POLICY}.`,
    );
  }
  const madeDir = !existsSync(dir);
  if (madeDir) mkdirSync(dir);
  writeFileSync(file, CONTAINED_POLICY);
  return () => {
    rmSync(file, { force: true });
    if (madeDir) {
      try {
        rmdirSync(dir);
      } catch {
        // The run put something else there: it is the run's, and stays.
      }
    }
  };
}

function sameJson(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}
