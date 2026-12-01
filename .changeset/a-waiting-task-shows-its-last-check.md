---
"@flow-state-dev/workforce": minor
---

A task waiting on its pull request can say whether anything checks it, how often, and when it last did (FIX-2901).

- **The poll stamps its answers.** A poll schedule's `input` carries `checkedAt`: when the provider last answered it, changed or not, in ms. A fetch that throws leaves it. Optional; a poll written before it has none until its next answer.
- **The `routines` view joins each event routine's follow.** Its rows answer `follow: { taskId?, poll? }`: the task it follows for, and its poll's `everyMinutes`, `checkedAt` (ISO, like `nextRunAt`; `null` before the first answer) and `since` (its mark: before a first answer, when it started). A tenant's follow has no `poll`: only push reaches it. `poll` is absent when the app doesn't poll, and `null` when it polls but this follow's poll is gone or off. Parse the view with `routinesOfView` (or `viewedRoutineSchema`) (from `@flow-state-dev/workforce/browser`) to keep them; `listedRoutineSchema` drops them. The `listRoutines` verb a worker calls is unchanged.
- **One line for every host.** `followsOfTask(routines, taskId)` picks a task's follows from the view, and `pullRequestCheck(follows, now)` words them: *Checked 3 min ago · every 5 min*, *… · late* past two intervals (a poll that never answered goes late two intervals after it started), *Not checked on a schedule*, *Not being checked: its scheduled check stopped*, *Not checked automatically: send a message to check now*, or paused. `PullRequestCheckLine` (`@flow-state-dev/workforce/react`) draws it and ticks its age on its own clock.
- A webhook delivery is not a check: a follow with no poll shows no time.

Docs: reference/harness-runs.md (the pull-request wait row and *Pull requests*), catalog/workforce/routines.md (an event routine shows its last poll), reference/workforce.md (the routines view's event row and the shared line), catalog/starters/teammates.md (the task popup).
