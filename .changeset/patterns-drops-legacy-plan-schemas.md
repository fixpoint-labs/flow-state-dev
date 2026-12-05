---
"@flow-state-dev/patterns": minor
---

`PlanSchema`, `PlanTaskSchema` and their types `Plan` and `PlanTask` are removed from `@flow-state-dev/patterns/plan-and-execute` (FIX-3099). Nothing has read them since plan-and-execute moved onto the task board. Read a plan's tasks as the substrate's `Task` from `@flow-state-dev/orchestration`; the pattern's own output is unchanged.

Docs: the published upgrade note `reference/upgrading/2026-11-24` names `PlanSchema` as an example of a schema to import from the pattern's subpath; it needs a release docs-fix.
