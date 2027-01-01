---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workspace": minor
"@flow-state-dev/workstation": minor
---

A coding task says where it works and where its work goes when it is filed (FIX-2297, FIX-3109, FIX-3110). With the `harnesses` kit's `destination` set, a task's `workIn` is `"worktree"` or `"current-branch"`, and its `landOn` is `"pull-request"` or `"local-branch"`; `destination` holds the defaults. A pull request is opened when the run finishes, with nobody asked. In the current branch a run works in the repository's own checkout: one at a time, never over uncommitted changes, and stopped if the branch is switched under it. `localRepoWorkspaceHost({ live: { userId } })` allows it, for that user alone. In an app that sets `destination`, a task filed before this release and not yet started is refused as `task_outdated`: file it again. Without it, neither field is offered.

The host's commit of a contained run's changes leaves the coding tools' own folders (`.claude/`, `.codex/`, `.cursor/`) out.

Workstation sets both defaults under Settings → Coding: *Where a coding task works* (`codingWorkIn`) and *When a task finishes* (`codingLandOn`), which is hidden while tasks work in the current branch. They are a worktree and a new pull request until you change them, so a finished task opens its pull request without the review card's button.

Docs: `packages/harness-manager/README.md` (`destination`, `workIn`, `landOn`), `packages/workspace/README.md` (`live`, `commitTurn`'s `own`), `packages/workstation/README.md` (the two settings).
