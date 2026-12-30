---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/app": minor
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/cursor": minor
"@flow-state-dev/workstation": minor
---

Settings in Workstation says beside each key how many tokens you used of it in the last 30 days (FIX-3430). Each call counts to the provider and key that served it, a failed call that reported tokens included, and so do calls no teammate made: a helper's, or a plugin's. A replaced key starts a count of its own. Only the last four characters of a key are stored. Tokens used before this version are shown as not placed on a key.

Workforce's `workerUsage` view now answers `accounts` beside `workers`: tokens per provider and key, and per harness. `readWorkerUsage` returns `{ workers, accounts }`, not the workers' list alone. With the workforce kit installed, the flows of every kit in the app count what they use; a flow you pass in the app's own `flows` is counted only when its session holds the hook, as before.

A model result and a stream's last chunk carry `account`, the provider and key ending that served them. A kit's installation can hold `everyFlow`, a change made to each flow the app's kits install. The admin kit's keys view gives each set key's `ending`.

Docs: Workstation settings page (tokens beside each key); workforce usage guide (`accounts`, `readWorkerUsage`'s new shape); kits guide (`everyFlow`); models guide (`account` on a result).
