/**
 * `createClaudeCodeAgentMixin` — host opt-in for the in-process Agent SDK.
 *
 * A single `tools` preset (on by default) exposes the agent block to a
 * generator, and the mixin declares the session-state schema the block
 * uses. Installing it declares that a process may run the Agent SDK in-process.
 */
import { harnessAgentMixin } from "@flow-state-dev/core/harness";
import { claudeCodeAgent, claudeCodeSessionStateSchema, type ClaudeCodeAgentOptions } from "./agent";

/**
 * Create the Claude Code Agent SDK mixin, forwarding every agent option
 * to the block in its `tools` preset.
 */
export function createClaudeCodeAgentMixin(options: ClaudeCodeAgentOptions = {}) {
  return harnessAgentMixin(
    "claude-code-agent",
    claudeCodeAgent(options),
    // The block's own schema, dropped on the same condition. Required: the
    // dispatch refusal walks block configs and cannot see a mixin's
    // schema, so declaring it detached would slip the collision past it.
    options.detached ? undefined : claudeCodeSessionStateSchema,
  );
}
