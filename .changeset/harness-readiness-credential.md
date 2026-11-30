---
"@flow-state-dev/core": minor
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/cursor": minor
"@flow-state-dev/harness-manager": minor
---

A harness's readiness now says what its runs sign in with (FIX-3002).

- **core:** a ready `HarnessReadiness` carries `credential` (`"login"` or `"api-key"`, the new `HarnessCredential` type) when the harness can tell, and for a login `account`, who is signed in (an email or a plan name) when the harness reports it. Absent means unknown. Neither field ever holds a key or token value.
- **claude-code:** `checkClaudeCodeReadiness` answers `api-key` when Claude Code names a key source (it takes a key over a sign-in), else `login` with the signed-in email, or the plan when there is no email. It is read from the same account probe, over the environment a run gets, so it follows `FSD_CLAUDE_CODE_AUTH`. `claudeCodeHarness`, `claudeCodeAgent`, `probeClaudeCodeAccount` / `checkClaudeCodeReadiness` and `listClaudeCodeModels` take `defaultAuth`, the host's `FSD_CLAUDE_CODE_AUTH` for when the server leaves it unset; an explicit value in the environment always wins. `readClaudeCodeAuthPreference(source, fallback)` takes that fallback.
- **codex:** `checkCodexReadiness` answers `api-key` for `CODEX_API_KEY` or a key saved with `codex login --with-api-key`, and `login` for a ChatGPT sign-in. A saved login Codex calls neither stays unknown. `probeCodexAccount`'s saved-login answer carries the same `credential`.
- **cursor:** `checkCursorReadiness` answers `api-key` for `CURSOR_API_KEY`, else `login` with the stored login's email when the SDK reports one. `cursorSignIn`'s `login` answer carries `email`.
- **harness-manager:** each readiness entry has `credential` and `account`, `null` when unknown or not ready. The in-process read (`harnessReadiness(…).read()`) always carries `account`. The readiness view gives every caller `credential` but gives `account` only when the host opts in: `harnessReadinessView(readiness, { exposeAccount: true })`, or `exposeAccount: true` on the `harnesses` kit. Every user the flow signs in reads that view, so only a host whose one user is the machine's owner should turn it on. `formatHarnessReadiness` (the start log and coordinator context) is unchanged.

Docs: the harness readiness sections of packages/claude-code/README.md, packages/codex/README.md, packages/cursor/README.md and packages/harness-manager/README.md (what `credential` and `account` mean; for harness-manager, the `exposeAccount` opt-in on `HarnessReadinessViewOptions` and why it defaults off), and the harness pages under apps/docs.
