# FIX-3316 · Closure: a pull request a coding task opens reaches a checked done the project can read

**Spec** · [Decisions](DECISIONS.md)

## Five teams, checked

The epic's teams table is this issue's journey list. Each row is run on one `main` commit after
every other child merges, in packed Teammates installed outside the workspace.

| A team that… | The journey | It passes when |
|---|---|---|
| **runs coding tasks** | A scripted harness opens its own pull request on a scratch repository; the reviewer leaves threads; the task fixes; CI goes red, then green; the pull request merges | One workstream; a review of each head; the workstream steers no review, CI or close to the task; done only after the merge (leg a) |
| **reads progress on work they don't own** | A second user in the org reads the entry at each milestone, then tries to write it | They see each milestone and the history; the write is refused ([D2](DECISIONS.md#d2)) |
| **builds work in milestones into an app** | FIX-3309's goal check, re-run on this commit | Its verdict is PASS, and its control FAILS |
| **works with several teammates on one thing** | FIX-3311's goal check, re-run | The same |
| **maintains Workforce** | FIX-3310's scan of today's workstream surface, its export scan, and FIX-3312's dependency check | Each prints nothing; FIX-3315's `pullRequestWorkstream`, new code on the kit, is not that surface |

## The goal, and how we'll know it's met

**On one `main` commit, a pull request a coding task opens on its own is reviewed, its fix
re-reviewed and its CI watched to a done checked at the merge, and a second user reads every step
and cannot change it.** This is the epic's goal, run whole.

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's wrap condition ([epic](../../epics/FIX-3307/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "Every child's own check passed." Each ran on its own branch; only this runs them together, in the real host |
| **Bigger, and not this issue's** | Two users recording one pull request: an accepted gap (epic D3), covered by FIX-3309's isolation proof |
| **Not done if** | Any leg is skipped · a control is never seen to fail · a finding is left unfiled or open · the run was on more than one commit |

```mermaid
flowchart LR
  A["packed Teammates · a scratch repository · a scripted harness"] --> L1["leg a · the harness opens a PR on its own"]
  A --> L2["leg b · a second PR · a refollow"]
  A --> L3["leg c · a reviewer that never approves"]
  L1 --> W["review · fix · re-review · CI · merge"]
  L2 --> W
  L3 -->|"the person's answer reaches the task once"| W
  W -->|"done only at the merge · the second user reads each step"| P["PASS"]
  C["controls · today's main · an early finish · no merge"] -.-> W
  W -.->|"under a control"| F["must FAIL · never done"]
```

The check reads GitHub's own record and the entry as the second user, never a child's return.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstream-kit/closure-a-coding-tasks-pull-request-to-a-checked-done/` · no model (scripted harness and reviewer) · a real scratch GitHub repository · run by the closure's implementer after every other child merges · verdict in this issue's PR and on the epic |
| **Signal** | Leg a: one workstream for the pull request; a review on each head; red CI then green; done after the merge and not before. Leg b: a second workstream for the second pull request; a refollow of both in the same recording session (`refollowSessionPullRequests`) opens nothing and runs no round: each one the workstream hears answers *already open*. Leg c: past three rounds the person is asked; their *one more round* reaches the task once as a steer. A second recording session of the same user: the first session's hook still reviews, and the second never steers or follows the first. The second user reads every milestone, and their write is refused |
| **Input** | The scripted harness and reviewer the epic names. A different scratch repository must pass too |
| **Anti-game** | Assert on GitHub's reviews per head, the task's steers, the session store, and the entry as the second user reads it. Don't open a workstream by hand |
| **Control that must fail** | Today's `main` (FAILS *a review on the pushed head* and *the second user reads*); on the commit, `GOAL_CONTROL=finish-writes-done` and a pull request never merged (each FAILS *done only after the merge*) |

## What changes

Nothing in the product. This issue adds the closure's goal check, re-runs the children's, sweeps
the epic's [coordination seams](../../epics/FIX-3307/DECISIONS.md#coordination-seams) one by one
against the commit, and files every finding as a child of the epic that blocks this issue.

**Docs:** no documentation impact; the children's changesets carry the pages.

## What stays as it is

- **Every child's spec and code.** A finding is a new child, never a fix in this PR.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Teammates' host, its `poll` for GitHub, and `scriptedHarnessStepMs` | **Builds on** ([D1](DECISIONS.md#d1)) |
| Each child's goal check | **Re-runs** them on the one commit |
| The closure rule (`orchestration.md`, the closure issue) | **Follows** |

| Adds | Existing piece considered | Verdict |
|---|---|---|
| The closure goal check | The children's checks | **New**, the only one that runs the set together |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One goal check, kept as the epic's regression |
| **Leaves** | Two users on one pull request, unrun (epic D3) |

**Net: flat.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the epic's goal, in the real
host, on one commit. If wrong: an epic wrapped on its children's word.

**[The debt](#whats-already-here-and-the-debt), net flat.**

1. **[D1](DECISIONS.md#d1) · Teammates hears GitHub by its poll, as it ships.** If wrong: the
   run proves a delivery path people don't use. The one to weigh.
2. **[D2](DECISIONS.md#d2) · A second real user reads the entry through the app.** If wrong: a
   pass on what the store holds, not what a member sees.

**Open: none.**

Improvement · `goals` · medium · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · closure, blocked by every other child
