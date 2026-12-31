---
"@flow-state-dev/workstation": patch
---

`flow-state doctor` has a *Web search* row. It says when no search provider key is set, so Researcher can fetch pages but can't search the web, and where the key goes: the folder's `.flow-state/.env`. A `.env.local` is read by `fsdev`, not by Workstation (FIX-3503).
