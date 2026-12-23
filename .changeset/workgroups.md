---
"@flow-state-dev/workforce": minor
"@flow-state-dev/core": patch
---

Workgroups: the workers a workstream names talk on one message board of their own, each in a session of its own for it, so none of their long sessions fills up with the work (FIX-3311).

- **`openWorkgroup`** (its options `members` and `start`) is a block a workstream's act composes. It opens `workgroup:<the workstream's session id>` with the owner's workers named, fixed at open, and files `start`, a task for one of them, on its filer's board with `target` naming the workgroup. A name not on the owner's roster is refused by name and nothing is opened; a repeat open reaches the same board and files nothing more, and of two opens at once one files it; when the first task's filing is refused, a later open files it; one naming other workers is refused `members_fixed`.
- **Inside a worker's session on the board**, a `tell` or `askSession` to another worker in it, by id, goes on the workgroup's board, not the pair's. A turn there may put a question, file a task and tell, unless it is answering a question its sender waits on, so no wait chains. On a pair's board nothing changes.
- **A task's `target`** names a workgroup the assignee is in: the filing resolves the assignee's session there, server-side, and the task runs in it. Any other `target` is still refused `target_unavailable`, and an assignee who isn't in the workgroup `not_a_member`. Such a task keeps its assignee: moving it to another worker is refused `assignee_fixed`.
- Core: a `task` address's `{ by }` session policy may answer `{ id, state }`, creating the session at that id from that state when absent, as a `{ id, state }` dispatch target does.

Docs: apps/docs/docs/build/workstreams.md (a *Workgroups* section: opening one from an act, who is in it fixed at open, talking and filing inside it) and packages/workforce/README.md (`openWorkgroup`, its `OpenWorkgroupOptions`, and what it returns, `openedWorkgroupSchema` and `OpenedWorkgroup`).
