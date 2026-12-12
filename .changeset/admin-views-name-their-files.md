---
"@flow-state-dev/app": patch
---

The admin flow's settings and keys views now name the files they save to (`folderSettingsFile`, returned by `useAppSettings()`, and `userKeyFile` for the reader's own key file, the principal's own on a multi-principal host and `null` with no user scope), so a Settings page shows the server's paths instead of building them (FIX-3210).
