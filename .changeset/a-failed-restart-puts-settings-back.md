---
"@flow-state-dev/app": patch
---

A restart the app asked for (exit 75) that fails to start is now undone, once, and started again (FIX-3191; what is put back, and from where, is in the FIX-3227 note). A settings file that fails to load counts as a failed start. Only settings files and plugin enables go back, never `.env`. If the start after the put-back fails too, nothing goes back again and the command exits non-zero. A cold `start` never rewrites settings.

The admin flow's `lastFailure` now also says what was put back: each settings file, the setting names that differ (never their values), and where the failed text is kept. When the second start failed too, it carries that failure as `retry`. `SettingsStatus` shows all of this until Dismiss. A runtime handed to `runAppHost` now receives `{ afterRestart, recovering }`.
