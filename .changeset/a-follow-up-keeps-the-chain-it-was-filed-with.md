---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/harness-manager": patch
---

A follow-up keeps the chain it was filed with (FIX-2878).

- **`Task.followUpOfIncarnationId`**: filing a follow-up writes on it, server-side, the incarnation of the root it follows as the root stood then. A value a caller gives is replaced, and a task that follows up nothing carries none. A follow-up stored before this has none.
- **A coding follow-up continues its chain's run by the chain it was filed with.** The harness kit's run record names the chain of the task that opened it (`chainRoot`, `chainRootIncarnationId`). A follow-up takes the frozen run settings and the coding session of a record only when it names the same root and root incarnation, so deleting a follow-up in the chain no longer breaks it, and a root deleted and filed again under its id is never taken for the one a follow-up followed.
- **Breaking: a follow-up or a run record stored before this starts fresh.** Neither carries a chain, so the follow-up's next claim freezes its own run settings and starts a new coding session, once.

Docs: apps/docs/docs/orchestration/harness-manager.md (a follow-up continues the run of the chain it was filed with; a follow-up from before this release starts fresh once)
