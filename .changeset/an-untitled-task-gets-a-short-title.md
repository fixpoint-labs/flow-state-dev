---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/ui": patch
---

A task filed without a title now gets a short one (FIX-3020). The board stores the goal's first sentence of its first line, cut to 80 characters with an ellipsis, so lists and headers no longer show a task's whole brief. A title the filer gives is kept. Editing the goal of a task that hasn't started re-derives a derived title and leaves a chosen one alone.

- **New: `derivedTitle(goal)` and `DERIVED_TITLE_MAX_LENGTH`** from `@flow-state-dev/orchestration/tasks`, the one rule every filing path uses. It returns `undefined` for a goal with no text.
- **New: `chosenTitle(task)`**, the title a filer chose, or `undefined` for none or a derived one. A worker's brief and a coding run's branch name use it, so a derived title never repeats the goal in a brief and a run is named as an untitled task's run was.
- The `session-overlay` registry component clamps its title to two lines.
- Tasks stored before this change keep no title. Readers still fall back to the goal for them.
- Workforce's routed tasks use the same rule, so a routed message's title now stops at its first sentence.

Docs: apps/docs task-board page, where it says a task's title falls back to its goal.
