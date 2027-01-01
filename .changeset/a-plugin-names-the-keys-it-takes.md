---
"@flow-state-dev/app": minor
"@flow-state-dev/workstation": minor
---

A plugin can name the keys it needs. Under `flowState` in its `package.json`, `keys` lists each one as `{ "name": "NOTES_API_KEY", "title": "Notes", "sentTo": "https://api.notes.example" }`. The install view and `add` say which keys a plugin asks for and where it says it sends them, before anything is turned on. Once it is on, its page under Plugins and the Settings screen both have a place to add, replace and remove the key. The key is kept in the folder's `.flow-state/.env` with the app's other keys, never in `settings.json`, and the plugin reads it from `process.env` after a restart. A name must be in capitals and end in `_KEY`, `_TOKEN` or `_SECRET`, and can't be one the host uses for itself, such as `CRON_SECRET`. The variable is always shown; the title is shown beside it, as what the plugin calls the key. (FIX-3266)
