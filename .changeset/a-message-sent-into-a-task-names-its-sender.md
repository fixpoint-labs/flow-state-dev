---
"@flow-state-dev/shift-manager": patch
---

A message the task's filer or the board sends into a running task folds to one line under who sent it (FIX-3033).

In a task's session, such a message reads *From the task's filer* (or *From the board*) with its first line beside it, and opens to the whole message, instead of showing as the worker's own words led by *Message from the task's filer:*. Sessions written before this release draw the same way. What the run is told is unchanged. A message a user sends into a task still shows as their own line.

Docs: none
