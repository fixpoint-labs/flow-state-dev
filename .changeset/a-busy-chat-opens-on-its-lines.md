---
"@flow-state-dev/contracts": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/client": patch
"@flow-state-dev/react": patch
"@flow-state-dev/workstation": patch
---

Workstation's chat opens a busy worker's conversation on its newest lines (FIX-3517). Records that draw nothing, such as a task board's, no longer fill the page, so *Load earlier* adds lines each time. The item types a session read takes (`itemTypes`, `item_types`) can name one `dataType` as `data:<dataType>`, and react's `conversationItemTypes(renderers)` gives the types a conversation can draw, for `useSessionFeed`. Docs: `packages/react/README.md`.
