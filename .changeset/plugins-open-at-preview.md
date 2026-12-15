---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

`PluginManager` takes `openPreview`: on mount it previews the tree another window staged and offers it as the batch's install, behind the same one Approve. Teammates opens its Settings screen that way at `?screen=settings&plugins=preview`, and takes `plugins=preview` off the address once read (FIX-3227).
