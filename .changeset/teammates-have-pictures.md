---
"@flow-state-dev/workstation": minor
"@flow-state-dev/app": minor
---

Give a teammate a picture of its own: *Upload a picture* under *Look*, when you hire or edit it. A plugin's teammates now show the plugin's logo (`flowState.icon`) in place of a bot face, with nothing for the plugin to add; pick a face or a picture for one of them in *Edit*, and *plugin logo* to go back. A worker file can say `avatar: bot` to keep its bot face. A plugin whose teammates run on a flow of its own lists `avatar` in the flow's settings and `showSettings`, with `icon` and `color`, to have *Edit* offer the look. `@flow-state-dev/app/host` exports `pluginIcons`, each enabled plugin's icon by plugin name (FIX-3485).
