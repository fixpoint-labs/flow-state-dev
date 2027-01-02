---
"@flow-state-dev/app": minor
"@flow-state-dev/workstation": minor
---

An app that runs from a checkout can offer the plugins in that checkout and keep installed ones up to date (FIX-3551). `opened.updatePlugins(folder)` puts the new versions in before the start loads any plugin, and `opened.admin({ pluginUpdates })` lists, installs and updates them on the page (`useDiscoveredPlugins`, each listed plugin's `standing`, and `setUpdates` and an `{ offered, scope }` source on `usePluginChanges`). Workstation does both: its Plugins page gains a *Discover* tab, and a plugin installed from there is updated at the next start after a `git pull`, unless its new version asks for a key, a library change, another plugin or the project's files, it was changed on that machine, or its automatic updates are off.

A plugin that a start turned off is now recorded under `pluginRecords` in `trust.json`; the earlier `broken` list isn't read, so such a plugin shows as off without the reason until the next start that fails on it.

Docs: apps/docs/docs/reference/plugins.md, packages/workstation's starter page (catalog/starters/teammates.md)
