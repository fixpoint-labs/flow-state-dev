---
"@flow-state-dev/harness-manager": patch
---

A coding run's output now carries `checks`: the checks the phase's completion check (`commandCheck`) ran on the attempt that settled, as the run record keeps them, `null` when none ran. An output kept before it parses with `checks: null`. The coding board view's `detail` (on the task its input's `taskId` names) carries the same `checks` beside the answer, only once the task has ended, so a retried task never shows its earlier attempt's checks. A screen can show a finished run's recorded checks without its review stop, including for a run that never stopped for review. `CodingBoardTask["detail"]["checks"]` is optional, so a client reading an older server guards it with `== null`.

Docs: packages/harness-manager/README.md (the coding board's `detail` carries `checks` beside `answer` and `answerCut`)
