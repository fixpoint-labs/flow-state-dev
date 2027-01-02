---
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workstation": patch
---

FIX-3567: A push GitHub refuses for its login comes to the user, and `doctor` says so beforehand.

- A landing whose push is refused for its login is now refused as `push-denied`, saying what refused it and what to do. It used to be `push-failed`, which sent the coding agent to fix something it can't.
- New `checkPushAccess(root, repository)` tries a push as a dry run, with the login a landing on that host root would use and only to the remote it pinned, and answers what refuses it.
- Workstation's `doctor` runs it: the GitHub line isn't ready when the folder's remote refuses git's login, even when `gh` is signed in.

Docs: add `push-denied` to the landing refusals in the harness runs reference, and the push check to Workstation's `doctor` lines.
