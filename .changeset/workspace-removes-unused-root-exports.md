---
"@flow-state-dev/workspace": minor
---

Removes root exports nothing outside `@flow-state-dev/workspace` used (FIX-3099). The package still uses each one inside. No replacement for any of them:

- `runToEnd` and its `RunToEndResult` type. Run a command with `run` or `runBytes`, or run a project's checks with `runCheckoutCommands`.
- `identityFromCommonDir`. Use `repositoryIdentity(dir)`.
- `worktreeName`, `worktreeAttachedSchema`, `worktreePullRequestSchema` and `worktreeStatusSchema`. A worktree row's shape is `worktreeResourceStateSchema`, and its key is `worktreeKey`.
- The constants `BRANCH_PULL_REQUESTS_TIMEOUT_MS` (30 000 ms, `recordBranchPullRequests`'s default `timeoutMs`), `CHECK_OUTPUT_TAIL_CHARS` and `SOURCE_READ_FRESH_MS`.
