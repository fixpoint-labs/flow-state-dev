---
"@flow-state-dev/app": minor
"@flow-state-dev/workstation": minor
---

A plugin can say what kind it is, with `category` under `flowState` in its package.json: `connectors`, `productivity`, `creative`, `development` or `diagnostics` (FIX-3508). The Plugins page groups plugins by it, Connectors first, and a plugin that names none goes last under Other. Another value is refused. A plugin that names a category doesn't load on an older version, which refuses the key.
