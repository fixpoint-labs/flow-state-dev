/**
 * `createClaudeCodeAgentCapability` — host opt-in for the in-process Agent SDK.
 *
 * A single `tools` preset (on by default) exposes the agent block to a
 * generator, and the capability declares the session-state schema the block
 * uses. Installing it declares that a process may run the Agent SDK in-process.
 */
import { defineCapability } from "@flow-state-dev/core";
import type { DeclaredResourceEntry } from "@flow-state-dev/core/types";
import {
  claudeCodeAgent,
  claudeCodeSessionStateSchema,
  type ClaudeCodeAgentOptions,
} from "./agent";
import { claudeCodeWorkRecorderResources } from "./work-collections";

/**
 * Create the Claude Code Agent SDK capability, forwarding every agent option
 * to the block in its `tools` preset.
 */
export function createClaudeCodeAgentCapability(options: ClaudeCodeAgentOptions = {}) {
  const { detached = false, recordWork = false } = options;
  const agent = claudeCodeAgent(options);
  const resources = {
    ...(recordWork ? claudeCodeWorkRecorderResources : {}),
    ...promotedResources(options.uses),
  };

  return defineCapability({
    name: "claude-code-agent",
    // The block's own schema, dropped on the same condition. Required: the
    // dispatch refusal walks block configs and cannot see a capability's
    // schema, so declaring it detached would slip the collision past it.
    ...(detached ? {} : { sessionStateSchema: claudeCodeSessionStateSchema }),
    // Declared HERE, not inherited from the agent block: a tool's resources
    // never reach the flow (`mergeSurfaceInto` ignores `surface.tools`,
    // `defineFlow` sees only static `tools`, and a generator bubbles none), so
    // the route would 404 on a build that succeeded. `uses` capabilities are
    // promoted here for the same reason.
    ...(Object.keys(resources).length > 0 ? { resources } : {}),
    presets: {
      tools: {
        tools: [agent],
      },
      default: ["tools"],
    },
  });
}

/**
 * The resource declarations of the statically-listed `uses` capabilities,
 * promoted because a tool's resources reach no flow (see above). Dynamic
 * entries are skipped: a resource must exist before the block runs.
 */
function promotedResources(
  uses: ClaudeCodeAgentOptions["uses"],
): Record<string, DeclaredResourceEntry> {
  const out: Record<string, DeclaredResourceEntry> = {};
  for (const entry of uses ?? []) {
    if (typeof entry === "function") continue;
    Object.assign(out, entry.resources);
  }
  return out;
}
