/**
 * `createCodexAgentCapability` — host opt-in for running Codex in-process.
 *
 * Mirrors `createClaudeCodeAgentCapability` minus its session-state half: a
 * single `tools` preset (on by default) exposes the agent block to a generator,
 * and installing the capability is the explicit declaration that a process may
 * spawn Codex.
 *
 * **It declares no session state, and that is a decision rather than an
 * omission.** The thread a run continues belongs to the host, reached through
 * the `resume` resolver and written back through `onSession`, so this package
 * keeps none. A capability contributes its `sessionStateSchema` through a
 * channel a dispatch refusal's walk cannot see, so declaring one here would put
 * state nobody owns back into a flow through the one door that check is blind
 * to — the asymmetry the Claude Code capability documents at length.
 */
import { harnessAgentCapability } from "@flow-state-dev/core/harness";
import { codexAgent, type CodexAgentOptions } from "./agent";

/**
 * Create the Codex agent capability. Forwards every agent option to the
 * underlying handler — including the version gate, which therefore refuses here
 * too rather than at the first run.
 */
export function createCodexAgentCapability(options: CodexAgentOptions = {}) {
  return harnessAgentCapability("codex-agent", codexAgent(options));
}
