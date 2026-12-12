---
"@flow-state-dev/app": patch
---

The admin flow's views now say where things are saved, so a Settings page shows the path the server uses instead of building one (FIX-3210). The settings view answers `folderSettingsFile`, the folder's `settings.json`, and `useAppSettings()` returns it. The keys view answers `userKeyFile`, the reader's own `.env` in the user scope: on a multi-principal host that is the principal's own folder, and it is `null` when the read has no user scope. `KeysAnswer` is exported from `@flow-state-dev/app/react` for the keys view's answer.
