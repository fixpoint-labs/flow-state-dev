---
"@flow-state-dev/workstation": minor
---

A plugin's `Chat` hands `onSend` the files as the user picked them, as a third argument beside the files the message carries (FIX-3575). A plugin that keeps the pictures it is sent, or passes them on at full size, can read them there before the message goes.

Docs: the plugins page's example of a chat says what `originals` is for.
