---
"@flow-state-dev/workstation": minor
---

A plugin's tab, page or sheet no longer loads from nothing each time it is opened (FIX-3544). `useLive` from `@flow-state-dev/workstation/plugin-ui` keeps its last answer while the screen is closed, shows it at once when the screen is opened again, and reads anew behind it. Installed plugins that use it get this without a new file. The new `useAnswer` does the same for what a plugin reads with an action, such as a list another service holds: it shows the last answer and reads it again in the background once it is a minute old. A plugin that imports `useAnswer` needs this version of Workstation or later.

Docs: the plugins page lists `useAnswer` beside `useLive` and `useRun`, says a screen opened again starts from its last answer, and that `answered` says when `useLive` has read it anew.
