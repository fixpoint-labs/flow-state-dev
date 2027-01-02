---
"@flow-state-dev/workstation": minor
---

A plugin's teammate that is on neither list (`userSession: none`) no longer goes unheard (FIX-3593). What waits on you with it is counted on its plugin's tab in the rail and in the browser tab's title, and *Notify me* tells you about it. A link to it opens its plugin's page, where it did nothing. Every teammate a plugin came with has *Edit* in the plugin's panel on the Plugins page, which is where one on no list gets its model and instructions changed.

For plugin authors: a tab with a `waiting` view shows the larger of its own count and Workstation's, so a question the plugin also counts is not counted twice.

Docs: the plugins page (`userSession`, `waiting`, `openTeammate`), the Workstation page (editing a plugin's teammate)
