---
"@flow-state-dev/github": patch
---

FIX-3566: A pull request closed and reopened on the same commit no longer reads "Checks failing" from the GitHub Actions run GitHub cancelled and replaced. A failed run that a later run of the same workflow for the same pull request replaces doesn't count, so the checks read as running until the newer one ends. It needs a token that can read Actions; without one, the failure still counts.

Docs: none.
