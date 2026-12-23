---
"@flow-state-dev/app": patch
---

A restart that fails on a setting saved since the last start that worked comes back on that start's settings again (FIX-3400). Since the put-back moved to the restart parent, it kept every save made before the restart, a bad one included: the server started once more on the same settings, failed the same way, and stayed down.

A failed restart still undoes the failing server's own writes and leaves an applied plugin off, and keeps a setting saved beside them. Only when that puts nothing back do the settings files return to how the last good server started with them. The text that failed is kept beside the app's data, and `SettingsStatus` names the settings and the file.
