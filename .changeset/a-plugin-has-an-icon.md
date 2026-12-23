---
"@flow-state-dev/app": patch
"@flow-state-dev/teammates": patch
---

A plugin can have an icon (FIX-3368). Name an `.svg` or `.png` of at most 32 KB in `package.json` → `flowState.icon`; the plugin list and the approval of a plugin change show it, and a plugin without one gets the same plain mark as every other. `pack` refuses an icon that is missing, too large or not an image, naming the file. It is drawn as an image, so nothing in it runs or loads. An app that styles `PluginManager` itself finds the icon at `[data-plugin-icon]`, before the name on each row. A version of the app from before this refuses a plugin that names an icon. Plugin Builder can now change a plugin that holds a file that is not text, such as a PNG icon: the draft keeps it byte for byte.
