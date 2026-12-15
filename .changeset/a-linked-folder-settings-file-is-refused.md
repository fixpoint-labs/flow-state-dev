---
"@flow-state-dev/app": patch
---

A folder's `.flow-state/settings.json` that is a link is no longer read or written by `kitSettings` (FIX-3205). A folder-scope write to it throws an error naming the file and leaves the link as it is; before, the write replaced the link with a plain file holding every key of the link's target, so a repository that linked it to `~/.flow-state/settings.json` got the user's settings, commands included, on the first save. A read loads nothing from it and prints one line naming the file, so a linked file's values are never taken as the folder's. A linked `.flow-state/` folder, and a user `settings.json` that is a link, work as before.
