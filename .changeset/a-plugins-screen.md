---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

`@flow-state-dev/app/react` adds `PluginManager`, a Plugins screen over the list `useAppSettings` reads, and `PluginApproval`, the one view a batch of plugin changes is approved in; Teammates' Settings screen shows it (FIX-3227).

- **`<PluginManager settings={useAppSettings()} onRestart={…} />`** lists each plugin with Turn off, Remove and Export (enabled) or Turn on and Remove (not enabled); a plugin in an untrusted folder is listed with nothing offered, and an untrusted folder offers no install. A pack file is staged and previewed; a git address field appears only where the settings view's `canStageGit` holds. Nothing changes on a click: each change joins a batch shown in `PluginApproval` (each tree's hash, what it replaces, its source and every file it adds), and approving makes the changes, at most one Apply by the previewed hash, then calls `onRestart` once. Without `onRestart`, the screen says the next restart applies the batch.
- `useAppSettings()` now answers `canStageGit` and `folderTrusted`, and the settings view answers `folderTrusted`. A plugin change (Apply, on, off, remove) now counts as waiting for a restart in the settings view's `changed`, so an app's restart wait sees it.
