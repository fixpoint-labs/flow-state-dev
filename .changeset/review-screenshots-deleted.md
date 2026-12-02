---
"@flow-state-dev/harness-manager": patch
---

A review's kept screenshots are now deleted when the review stops waiting (FIX-3074): on an answer, a cancel, a deadline, or when the run ends without asking for review. Asking for changes deletes the round's images; the next round takes its own. A screenshot link from an ended review now returns 404.
