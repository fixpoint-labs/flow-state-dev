---
"@flow-state-dev/workstation": patch
---

A teammate's unread badge counts what it has for you to read in its main session since you last looked: finished replies, and turns that failed (FIX-3572). It counted every step, approval and filed task, so two replies could show as 23, and loading more of an old conversation could raise it with nothing new. Picking a teammate that has a badge now opens its main session, which clears it, even when another of its sessions was the one last open. Every badge starts from zero once after the update.

Docs: Workstation sidebar (what the unread badge counts, and what picking a teammate opens).
