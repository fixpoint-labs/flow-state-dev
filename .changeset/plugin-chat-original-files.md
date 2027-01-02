---
"@flow-state-dev/workstation": minor
---

A plugin's `Chat` hands `onSend` the files as the user picked them, as a third argument beside the files the message carries (FIX-3575). A plugin that keeps the pictures it is sent, or passes them on at full size, can read them there before the message goes. `files={false}` leaves files out of a chat that takes none, and what is pointed at in the message box keeps Workstation's quiet color on a plugin's page. The chat also says the teammate is at work while it thinks on after a tool.

Docs: the plugins page's example of a chat says what `originals` and `files` are for.
