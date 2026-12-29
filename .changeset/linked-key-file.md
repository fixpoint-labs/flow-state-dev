---
"@flow-state-dev/app": patch
---

Saving a key never writes it outside your project or copies another file's keys in (FIX-3400). When `.flow-state/.env` is a link, or `.flow-state` links to a folder outside the project, the save is refused and names what to replace. Reading keys is unchanged.
