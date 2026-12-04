---
"@flow-state-dev/harness-manager": minor
---

Removes unused root exports from `@flow-state-dev/harness-manager` (FIX-3099).

- **`repositoryIdentity` is no longer re-exported.** Import it from `@flow-state-dev/workspace`, which declares it.
