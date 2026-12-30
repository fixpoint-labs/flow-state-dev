---
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workspace": minor
"@flow-state-dev/workstation": minor
---

A coding task a teammate files for a wider place than the app's own waits for the user's yes before it starts (FIX-3462). Wider is the user's current branch, a pull request in an app that keeps work off GitHub, or an open pull request the app's own GitHub account didn't open, or that it can't tell. A No cancels the task. The default place and a local branch start as before, and so does any task the user files. This applies where the `harnesses` kit's `destination` is set, as Workstation sets it.

A worker flow can hold its own tasks the same way: `taskInputSchema`'s `confirm` returns what the user is asked before a task that a worker's turn files starts, or `undefined`. Each task a routine files is held the same way when a worker saved the routine, and starts as before when the user or the app did. A worker's edit that would need a yes the task wasn't filed with is refused as `needs_a_yes`.

`WorkspaceHost.openedPullRequest(repo, number)` says whether the account the host pushes as opened a pull request, and `readPullRequest` answers its `author`.

Docs: `packages/workforce/README.md` (`confirm`), `packages/harness-manager/README.md` (what waits for a yes under `destination`), `packages/workspace/README.md` (`openedPullRequest`, `author`), `packages/workstation/README.md` (a teammate's wider task waits).
