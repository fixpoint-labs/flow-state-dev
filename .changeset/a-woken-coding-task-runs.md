---
"@flow-state-dev/workforce": patch
---

A task woken by an event about its pull request always runs (FIX-3352). The event's delivery recorded that the task was owed a turn but didn't start one, so the turn ran only if the task's board happened to run again later, and could leave the task queued for good. The delivery now starts the turn itself, a few seconds later so a review and the comments sent with it are read together. The Pull Request workstream's own steers do too.
