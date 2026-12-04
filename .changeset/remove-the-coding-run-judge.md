---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/shift-manager": minor
---

A coding run is no longer read by a goal judge before it settles (FIX-3097). It settles on its mode's own check, its review and its pull requests, as before, with no evaluation-model call after the check.

- **harness-manager:** `goalJudge`, `GOAL_JUDGE_MODEL`, `GOAL_JUDGE_FLOOR`, `GOAL_JUDGE_QUESTION`, `GOAL_JUDGE_WHY_QUESTION`, `GoalJudgeOptions`, `harnessJudgeInputSchema`, `harnessJudgeVerdictSchema`, `HarnessJudge`, `HarnessJudgeInput` and `HarnessJudgeVerdict` are removed, with the manager's `judge` option and `harnessDrainBudgetMs`'s `judge`. A run is never failed, sent back or held on a question by a judge, and its task no longer notes *Judge reviewing…*.
- **harness-manager:** the manager's output has no `judged` field, the review stop's `data` has no `judge`, and `reviewDetail` returns no `judge`. A review's prompt and the pull request an accept opens no longer quote a judge.
- **harness-manager kit:** the harness kit's and `coderFlow`'s `judge` option is removed; the kit refuses a config that still names it.
- **shift-manager:** the Inbox's review card no longer shows a judge's line, and the Lab's `withoutJudge` option is removed.

Docs: packages/harness-manager/README.md and the coding harness pages (a coding run is not read by a judge; nothing to configure), and packages/ui/README.md (`review-hold`: the card draws a run's commits, checks and files, with no judge's verdict).
