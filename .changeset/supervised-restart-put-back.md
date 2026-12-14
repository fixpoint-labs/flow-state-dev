---
"@flow-state-dev/app": patch
---

A failed restart is now put back by the restart parent, from copies it holds in memory, never from a file the failing start could write (FIX-3227). It copies the plugin enables each time a server comes up, and every settings file when a restart is asked for, so a setting saved since then is kept and only the failing start's own writes are undone. A restart fails when its server exits, is stopped by a signal, reports a throw, or isn't ready within two minutes; the parent stops it first, waits for it to exit, then puts back and starts once more. Enables come back, not plugin files: a plugin whose files changed since comes back off, and one whose files are gone is listed as removed, not restored. The settings files and the enables are written under the trust file's lock.

`lastFailure` gains `plugins` (each plugin left off: `off`, `replaced` or `removed`), and each put-back settings file names `savedAt` (when the restart was asked for) instead of `lastGoodAt`; `failedCopy` is `null` for a file that had become a link. `SettingsStatus` names each plugin left off. No `last-good.*.json` record is written any more.

The restart parent now stops a server by asking it to close over their channel, and sends SIGTERM only if it hasn't closed in time. A process that launches `start` with an IPC channel and `FSDEV_LAUNCHER=ipc` is told, as `{ fsdevLauncher: event }` (`LauncherEvent`), the port each server bound once it listens, when it restarts, and when the command exits; closing that channel stops the command. `runAppHost` takes `restarts` (`RestartSupervision`) to supervise a restart a child asks for.
