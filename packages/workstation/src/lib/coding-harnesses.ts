/**
 * Server-side, for `host.mts` and `doctor`: the lab's coding harnesses, the keys the
 * operator hands their runs (`workstation.pass`, `WORKSTATION_PASS`), and the pieces that
 * make the coding agents act on GitHub as their own account when the host has
 * one (`WORKSTATION_AGENT_*`). The page never imports it. The agents' packages load only when
 * this is called, which only coding on does.
 */
import type { utility } from "@flow-state-dev/core";
import { gitHubAccountEnv, harnessEnv, type GitHubAccount } from "@flow-state-dev/core/harness";

/**
 * Each of `pass` with whether the server has it set, as `harnessEnv` reads it for a run: names only,
 * never a value. For Settings, with coding on or off; keys saved in Settings reach the server's
 * environment only on a restart, so this answers as the runs were handed them.
 */
export function passedKeys(pass: readonly string[] = []): { name: string; set: boolean }[] {
  const handed = harnessEnv({ pass });
  return pass.map((name) => ({ name, set: name in handed }));
}

/**
 * The coding agents as `account`, or as the operator when there is none:
 * then the account pieces are empty and the harnesses are the lab's defaults.
 * `workspace` spreads into `localRepoWorkspaceHost` (the account a pull request
 * is pushed and opened as, and the removers that take what Claude Code and
 * Cursor kept for a removed worktree), `github` into `operatorGitHub` (the account a
 * follow takes as its own), and `harnesses()` is Claude Code, Codex and
 * Cursor, each run committing, pushing and running `gh` as the account.
 * Every run is also handed the server's variables `pass` names (read now), the
 * account's winning a clash. With `claudeUserSettings`, Claude Code runs also load the
 * operator's own `~/.claude` settings, hooks still off. Codex runs unsandboxed, as Claude Code
 * does; with `codexSandbox` it writes only its checkout, its git directories and temp folders. `outsideText` checks what Claude Code reads
 * from outside by itself; Codex and Cursor can't be handed it, and their runs are told nothing checks what they read. Claude Code thinks at high effort unless the
 * task's model names another. Each agent runs on its own key when one is set, else on its own sign-in.
 */
export async function codingAgents(account: GitHubAccount | undefined, pass: readonly string[] = [], options: { claudeUserSettings?: boolean; codexSandbox?: boolean; outsideText?: utility.OutsideTextCheck } = {}) {
  const [{ claudeCodeHarness, claudeCodeStateRemover }, { codexHarness }, { cursorHarness, cursorStateRemover }] = await Promise.all([
    import("@flow-state-dev/claude-code"),
    import("@flow-state-dev/codex"),
    import("@flow-state-dev/cursor"),
  ]);
  const extraEnv = { ...harnessEnv({ pass }), ...(account === undefined ? {} : gitHubAccountEnv(account)) };
  const runAs = Object.keys(extraEnv).length === 0 ? {} : { extraEnv };
  return {
    workspace: { onRemoved: [cursorStateRemover(), claudeCodeStateRemover()], ...(account === undefined ? {} : { pullRequestsAs: { token: account.token } }) },
    github: account === undefined ? {} : { agentToken: account.token },
    harnesses: () => [claudeCodeHarness({ extraAllowedTools: ["Grep", "Glob", "Skill"], effort: "high", ...(options.claudeUserSettings === true ? { userSettings: true } : {}), ...(options.outsideText === undefined ? {} : { outsideText: options.outsideText }), ...runAs }), codexHarness({ thread: { approvalPolicy: "never", ...(options.codexSandbox === true ? {} : { sandboxMode: "danger-full-access" }) }, recordPlan: true, ...runAs }), cursorHarness({ model: "composer-2.5", recordPlan: true, ...runAs })],
  };
}
