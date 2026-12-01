---
"@flow-state-dev/harness-manager": minor
---

A coding run's report is read whole, and a long answer keeps it (FIX-3019).

- **`runReport` gains `lead` and `extra`.** `lead` is the prose before the report's first section; `extra` is every other section the answer has (such as "Next steps"), in order, as `{ heading, text }`. A sub-heading (`###` and deeper) stays in the lead, What changed or the other section it sits in. The new `RunReportSection` type is exported from the package root and `/browser`.
- **The report is the one at the end.** When an answer names one of the report's sections earlier (a plan's "Checks"), the report is the run of the brief's sections at its end; the earlier one is read as an `extra` section.
- **Changed: the lead no longer joins What changed.** An answer that opens with prose and has no What changed section now reads with that prose as `lead` and `changed: null`. A heading the reader doesn't know now opens an `extra` section instead of being dropped.
- **`reviewDetail` carries `report`.** It is `runReport(answer)`, read on every call, so a review stored before this release gets one too; `null` when the answer has none of the report's headings.
- **The coding board view's task carries `report`.** On the task the input's `taskId` names, its ended answer read as the run's report; `null` elsewhere. It is a required, nullable field on `CodingBoardTask`: a task built by hand (a test fixture) sets `report: null`.
- **A long final message keeps its end.** The answer on a run's output, review stop and judge input is still at most 8,000 characters, but a longer message now keeps its report (the end) whole when it fits, with as much of the head as fits before it and one line saying the middle was left out. A message with no report keeps its head, as before.

Docs: apps/docs/docs/reference/harness-runs.md (`report` on the coding board's task; a long answer keeping its end) and packages/harness-manager/README.md (the run report: `runReport`, `lead`, `extra`, `reviewDetail`'s `report`).
