---
"@flow-state-dev/workstation": patch
---

A plugin's tab, page or sheet no longer loads from nothing each time it is opened (FIX-3544). `useLive` from `@flow-state-dev/workstation/plugin-ui` keeps its last answer while the screen is closed, shows it at once when the screen is opened again, and reads anew behind it. Installed plugins that use it get this without a new file.

Docs: the plugins page says a screen opened again starts from its last answer, so it shouldn't start work by itself on the first `value`.
