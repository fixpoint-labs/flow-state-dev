---
"@flow-state-dev/devtool": minor
---

The DevTool's action form shows only what it sends (FIX-3477). It opens on the fields an action requires and lists the optional ones by name: pick one to add it, and take it off again with its ×. A field that isn't on the form isn't sent, so the server's own default applies. Text boxes grow as you type, Enter sends and Shift+Enter starts a new line. The forms on the Tasks tab work the same way.

Docs: build/debug-a-run.md (sending an action from the DevTool: required fields first, adding an optional one, the JSON view)
