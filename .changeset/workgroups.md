---
"@flow-state-dev/workforce": minor
"@flow-state-dev/core": patch
---

Workgroups: a workstream's members talk on one message board of their own, each in a session of its own for it, so none of their long sessions fills up with the work (FIX-3311).

- **`openWorkgroup({ members, start })`** is a block a workstream's act composes. It opens `workgroup:<the workstream's session id>` with the owner's workers named, fixed at open, and files `start`, a task for one member, on its filer's board with `target` naming the workgroup. A member not on the owner's roster is refused by name and nothing is opened; a repeat open reaches the same board and files nothing more; one naming other members is refused `members_fixed`.
- **Inside a member's session on the board**, a `tell` or `askSession` to another member by id goes on the workgroup's board, not the pair's. A turn there may put a question to a member, file a task and tell, unless it is answering a question its sender waits on, so no wait chains. On a pair's board nothing changes.
- **A task's `target`** names a workgroup the assignee is in: the filing resolves the assignee's session there, server-side, and the task runs in it. Any other `target` is still refused `target_unavailable`, and an assignee who isn't a member `not_a_member`.
- Core: a `task` address's `{ by }` session policy may answer `{ id, state }`, creating the session at that id from that state when absent, as a `{ id, state }` dispatch target does.

Docs: apps/docs/docs/build/workstreams.md (a *Workgroups* section: opening one from an act, members fixed at open, talking and filing inside it).
