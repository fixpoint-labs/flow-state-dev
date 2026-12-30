---
"@flow-state-dev/app": patch
"@flow-state-dev/workstation": patch
---

`doctor` checks what is ready with the keys saved in the folder's `.flow-state/.env`, as `start` runs with them (FIX-3400). A key saved on the Settings page used to read as missing: `flow-state doctor` said there was no `GITHUB_TOKEN` or `CURSOR_API_KEY`, and to set them in Settings, when they were already there. A folder you have not trusted still has its keys left unread.
