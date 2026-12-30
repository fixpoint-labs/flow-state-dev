---
"@flow-state-dev/workstation": patch
---

Plugin Builder no longer writes plugins that this version refuses (FIX-3425). Its instructions showed a version range that ended before 0.8.0, so a plugin it wrote from them could be turned away with "runs on flow-state-dev >=0.7.0 <0.8.0, and this is 0.8.0". To fix a plugin or draft that already has that range, set `peerDependencies["@flow-state-dev/core"]` in its `package.json` to `>=0.0.0`.
