---
"@flow-state-dev/app": patch
---

The Settings screen now lists each plugin as the app's start sees it (FIX-3214). The admin flow's plugin list asks the same gate the start asks, its enable and its `plugin.json` check included. A plugin the start refuses, for example one whose `plugin.json` names another plugin or whose host range excludes this FSD version, is listed as `refused` with the start's reason, and it shows no settings fields. A folder in `plugins/` whose name no plugin can have is listed as `refused` by that name, where the list used to leave it out. The listed plugin's `state` is now `ready`, `untrusted`, `refused` or `unreadable`. `not-enabled` is gone: a plugin that was never added, or whose files changed since it was added, is `refused` with the reason.

An enabled plugin whose files don't read, such as one with a link inside it, is listed as `unreadable` with the problem the start fails on. `@flow-state-dev/app/host` now exports `startSources(from)`, the folder sources an app's start walks. A host that builds its own start passes it to the walk, and the Settings list asks the gate with the same sources.
