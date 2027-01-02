---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/harness-manager": patch
---

FIX-3564, FIX-3565: A task request and a coding run's pull request say what really happened.

- `createTask` refuses a field it doesn't take (`unknown_field`), names it, and files nothing. Settings the worker takes, such as a coding task's `pullRequest`, go inside `input`. Before, a misplaced setting was dropped and the task was filed without it.
- A pull request opened for a coding task says a user reviewed and accepted the run only when one did. One opened with nobody asked says so.

Docs: add `unknown_field` to the `createTask` refusals in the task collections reference.
