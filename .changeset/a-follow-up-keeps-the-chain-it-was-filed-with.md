---
"@flow-state-dev/harness-manager": patch
---

A coding follow-up continues its chain's run by the chain it was filed with (FIX-2878).

- **The harness kit's run record names the root of the chain of the task that opened it** (`chainRoot`). A follow-up takes the frozen run settings and the coding session of a record only when it names the same root, so deleting a follow-up in the chain no longer breaks it. A root deleted and filed again under a caller-chosen id is the same chain: its follow-ups take what the new one froze.
- **Breaking: a run record stored before this starts fresh.** It carries no chain, so a follow-up's next claim freezes its own run settings and starts a new coding session, once.

Docs: apps/docs/docs/orchestration/harness-manager.md (a follow-up continues the run of the chain it was filed with; a follow-up from before this release starts fresh once)
