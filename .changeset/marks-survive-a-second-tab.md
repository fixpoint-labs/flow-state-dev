---
"@flow-state-dev/workstation": patch
---

With Workstation open in two browser tabs, each tab keeps what the other remembered (FIX-3400). A tab used to save only its own marks, so after a reload the conversations you had read in the other tab counted as unread again, and the failed tasks you had cleared there came back. A sidebar section's button now tells a screen reader which content it opens, instead of naming itself.
