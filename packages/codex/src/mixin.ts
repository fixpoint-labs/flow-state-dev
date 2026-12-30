/**
 * `createCodexAgentMixin` — host opt-in for running Codex in-process.
 *
 * Mirrors `createClaudeCodeAgentMixin` minus its session-state half: a
 * single `tools` preset (on by default) exposes the agent block to a generator,
 * and installing the mixin is the explicit declaration that a process may
 * spawn Codex.
 *
 * **It declares no session state, and that is a decision rather than an
 * omission.** The thread a run continues belongs to the host, reached through
 * the `resume` resolver and written back through `onSession`, so this package
 * keeps none. A mixin contributes its `sessionStateSchema` through a
 * channel a dispatch refusal's walk cannot see, so declaring one here would put
 * state nobody owns back into a flow through the one door that check is blind
 * to — the asymmetry the Claude Code mixin documents at length.
 */
import { harnessAgentMixin } from "@flow-state-dev/core/harness";
import { codexAgent, type CodexAgentOptions } from "./agent";

/**
 * Create the Codex agent mixin. Forwards every agent option to the
 * underlying handler — including the version gate, which therefore refuses here
 * too rather than at the first run.
 */
export function createCodexAgentMixin(options: CodexAgentOptions = {}) {
  return harnessAgentMixin("codex-agent", codexAgent(options));
}
