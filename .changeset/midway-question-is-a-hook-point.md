---
"@flow-state-dev/orchestration": minor
---

A task list's `delivery` no longer takes `onMidwayQuestion` (FIX-3143). A list that wants its filer told about a worker's midway question carries the `orchestration.midwayQuestionAsked` point instead, and a kit fills it: `defineTaskCollection({ ..., carries: [midwayQuestionAskedHook] })`, with `midwayQuestionAskedHook` from `@flow-state-dev/orchestration/internal`. A list that still declares `onMidwayQuestion` is refused by name when it is defined. A Workforce installation needs nothing: its conversation board carries the point and Workforce fills it.

Docs: no user-docs page changes; the point is internal to orchestration and Workforce.
