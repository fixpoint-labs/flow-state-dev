---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/harness-manager": patch
---

A coding task's output now carries the run's whole final message (FIX-3511). It was cut to 8,000 characters, keeping the head and the report and dropping the middle, for every coding harness. `MAX_ANSWER_CHARS` is removed from `@flow-state-dev/harness-manager`.

`getTask` now reads an output of any length. An output past its 20,000-character cut comes back with `outputCut: true` and `outputLength`, its whole length, and the new `outputFrom` input reads on from a character, so a worker pages a long result to its end.

The coding board view still cuts an opened task's answer at 20,000 characters, and now keeps the run's report at the end of the cut answer, so a long answer's card still shows its report.

Docs: the task tools reference (`getTask`'s `outputFrom` and `outputLength`), the harness manager reference (the output's `answer`)
