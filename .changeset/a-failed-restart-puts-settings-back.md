---
"@flow-state-dev/app": patch
---

A restart the app asked for (exit 75) that fails to start now puts back the settings the app last started with, once, and starts again (FIX-3191). A settings file that fails to load counts as a failed start. Each good start records the text of every settings file it read beside that file's owner: the folder's in `.flow-state/data/<app>/last-good.folder.json`, and on a one-person install the user's in `~/.flow-state/data/<app>/last-good.user.json`. Each record names its scope and the settings file it snapshots, and is put back only into that file. The text that failed is kept beside that record as `failed-settings.<scope>.json`. Only settings files go back, never `.env`, and never an untrusted folder's file. If the start with the old settings fails too, nothing goes back again and the command exits non-zero. A cold `start` never rewrites settings.

The admin flow's `lastFailure` now also says which settings were put back: each file, the setting names that differ (never their values), when those settings last started, and where the failed text is kept. When the second start failed too, it carries that failure as `retry`. `SettingsStatus` shows all of this until Dismiss. A runtime handed to `runAppHost` now receives `{ afterRestart, recovering }`.
