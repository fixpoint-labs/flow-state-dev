---
"@flow-state-dev/app": patch
---

A restart that fails on a setting saved since the last good start now comes back on that start's settings (FIX-3400). Before, the server failed the same way a second time and stayed down. The text that failed is kept in the app's data folder, and the settings page names the settings that went back and that file.
