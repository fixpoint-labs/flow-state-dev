---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workstation": minor
---

A coding task can work on a pull request that is already open: `input: { pullRequest: 6933 }` (FIX-3444). Its run's branch starts at that pull request's latest commit, and its accepted work is pushed there, never forced and never to a second pull request. A pull request that is merged, closed or from a fork refuses the task. Hosts implement `WorkspaceHost.pullRequestStart` and read `LandTarget.pullRequest`; a manager takes `pullRequestOf`. A coding task filed before this version and not yet started is refused as `task_outdated`: file it again. Docs: `packages/harness-manager/README.md`, `packages/workspace/README.md`.
