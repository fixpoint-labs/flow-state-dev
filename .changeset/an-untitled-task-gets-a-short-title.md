---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": patch
"@flow-state-dev/shift-manager": patch
"@flow-state-dev/ui": patch
---

A task filed without a title is now called by a short one (FIX-3020), so lists, headers and notices no longer show a task's whole brief.

- **New: `taskTitle(task)`** from `@flow-state-dev/orchestration/tasks`: the title the filer chose, else the goal's derived title, else the goal. Every place the framework names a task uses it: inbox and task views, notices, waits, the task tools, Workforce's board lines, plan list and board components, and Shift Manager's task list. It applies when a task is read, so tasks stored before this change get a short title too. Nothing stored is rewritten.
- **New: `derivedTitle(goal)` and `DERIVED_TITLE_MAX_LENGTH`.** The rule: the goal's first line, cut at its first sentence of at least three words (so "e.g." or "Dr." don't end it), then past 80 characters at the last space, with an ellipsis. `undefined` for a goal with no text.
- `title` still holds only what the filer chose. Workforce's routed tasks name themselves from the user's message by the same rule.
- The `session-overlay` registry component clamps its title to two lines.

Docs: apps/docs task-board page, where it says a task's title falls back to its goal; the rule is `taskTitle`.
