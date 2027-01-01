---
"@flow-state-dev/app": patch
"@flow-state-dev/workstation": patch
---

A plugin's setting that runs on this machine, saved in the folder, now applies once you confirm it with `flow-state init` (FIX-3490). Before, `init` didn't ask about it and the plugin kept its default. `init` now shows each such value and asks, and `doctor` says when one is waiting. A value that changes later is asked about again, and so is one that changes while `init` waits for your answer; that holds for the app's own settings too. An app that starts plugins itself reads their settings with the trust `resolveTrust` gives for `pluginTrustedKits`.
