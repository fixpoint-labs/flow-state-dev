---
"@flow-state-dev/workforce": patch
---

A coding task woken by an event about its pull request, or by the Pull Request workstream, always runs (FIX-3352). Before, it could stay `queued` for good. On a host that keeps wakes the turn starts about five seconds after the event, so it reads a review and its comments together.
