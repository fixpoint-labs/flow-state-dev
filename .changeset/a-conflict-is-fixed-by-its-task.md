---
"@flow-state-dev/workstation": minor
"@flow-state-dev/github": minor
---

Workstation puts merge conflicts first, and fixes them (FIX-3523). A task's pull request badge says *Merge conflicts* ahead of failing checks and requested changes, and its panel says so too.

When GitHub says a pull request conflicts with its base branch, the task that opened it is woken to merge that branch in, resolve the conflicts and push, as it already is for a failed check. It hears of a conflict once for each commit. A pull request whose task was cancelled or failed shows its conflicts and is left alone, and so does one from a fork.

`@flow-state-dev/github` reports a conflict as a `check` event from GitHub named `merge conflicts`, to anyone who follows the pull request's checks. Only polling finds one: GitHub sends no webhook for it. A pull request's facts have `conflicts`.

Docs: the Workstation page (the pull request badge, and what wakes a coding task), the GitHub page (the `check` events a poll reports)
