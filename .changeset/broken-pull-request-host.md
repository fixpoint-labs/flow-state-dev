---
"@flow-state-dev/core": patch
---

A pull request link with a broken host is no longer read as a pull request (FIX-3464). `pullRequestRefFromUrl("https://www./example.com/repo/pull/7")` returned a `url` that a browser opens at `example.com`; it is now `null`.
