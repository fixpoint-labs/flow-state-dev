---
"@flow-state-dev/workstation": patch
---

A task's popup and its review link a pull request only when it is on github.com, as the panel already does; any other pull request, GitHub Enterprise's included, is named there as plain text (FIX-3400). Two pull requests with the same number in different repositories each link to their own page in the popup, instead of sharing one link.
