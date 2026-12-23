---
"@flow-state-dev/workforce": patch
---

The Pull Request workstream's `checksGreen` milestone now passes on repositories without classic branch protection, and with a token that isn't an admin's (FIX-3354). Checks a ruleset requires count beside the ones classic protection does. Where the base branch requires none, it passes once every check run and commit status on the head is green. It still waits when no check has reported on the head, and when what the branch requires can't be read, including a rule that names no check (a required workflow, code scanning, code quality or code coverage). A check the branch requires of one app counts only from that app's check runs, so one that app reports as a commit status alone keeps the milestone waiting for the merge.
