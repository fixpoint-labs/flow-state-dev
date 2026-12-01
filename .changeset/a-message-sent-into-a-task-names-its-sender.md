---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/shift-manager": patch
---

A message the task's filer or the board sends into a running task folds to one line under who sent it (FIX-3033).

In a task's session, such a message reads *From the task's filer* (or *From the board*) with its first line beside it, and opens to the whole message, instead of showing as the worker's own words led by *Message from the task's filer:*. Sessions written before this release draw the same way. What the run is told is unchanged. A message a user sends into a task still shows as their own line.

- **`steerLineOf` / `steerLineMetadata`** (`@flow-state-dev/orchestration/steer-line`, re-exported by `@flow-state-dev/workforce/browser`): the marker a filer's or the board's message into a running task carries in its message item's `metadata`, `{ from, words }`, and its browser-safe reader. A line stored before the marker reads by its sender name and lead.

Docs: none
