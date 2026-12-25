---
"@flow-state-dev/app": patch
---

Saving a key no longer copies another file's keys into your project (FIX-3400).

When `.flow-state/.env` was a link to a file outside the project, saving any key replaced the link with a plain file holding that other file's keys too. The save is now refused and names the file. Replace the link with a regular file to save keys there. Reading keys is unchanged.
