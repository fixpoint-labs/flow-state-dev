/**
 * Server-side, for `host.mts` and `doctor`: the lab's coding harnesses, and the pieces that
 * make the coding agents act on GitHub as their own account when the host has
 * one (`TEAMMATES_AGENT_*`). The page never imports it. The agents' packages load only when
 * this is called, which only coding on does.
 */
import { gitHubAccountEnv, type GitHubAccount } from "@flow-state-dev/core/harness";

/**
 * The coding agents as `account`, or as the operator when there is none:
 * then the account pieces are empty and the harnesses are the lab's defaults.
 * `workspace` spreads into `localRepoWorkspaceHost` (the account a pull request
 * is pushed and opened as, and the removers that take what Claude Code and
 * Cursor kept for a removed worktree), `github` into `operatorGitHub` (the account a
 * follow takes as its own), and `harnesses()` is Claude Code, Codex and
 * Cursor, each run committing, pushing and running `gh` as the account.
 * Claude Code prefers the machine's `claude` login over the server's
 * `ANTHROPIC_API_KEY` unless `FSD_CLAUDE_CODE_AUTH` says otherwise.
 */
export async function codingAgents(account: GitHubAccount | undefined) {
  const [{ claudeCodeHarness, claudeCodeStateRemover }, { codexHarness }, { cursorHarness, cursorStateRemover }] = await Promise.all([
    import("@flow-state-dev/claude-code"),
    import("@flow-state-dev/codex"),
    import("@flow-state-dev/cursor"),
  ]);
  const runAs = account === undefined ? {} : { extraEnv: gitHubAccountEnv(account) };
  return {
    workspace: { onRemoved: [cursorStateRemover(), claudeCodeStateRemover()], ...(account === undefined ? {} : { pullRequestsAs: { token: account.token } }) },
    github: account === undefined ? {} : { agentToken: account.token },
    harnesses: () => [claudeCodeHarness({ extraAllowedTools: ["Grep", "Glob", "Skill"], defaultAuth: "prefer-login", ...runAs }), codexHarness({ access: "contained", recordPlan: true, ...runAs }), cursorHarness({ model: "composer-2.5", recordPlan: true, ...runAs })],
  };
}
