---
"@flow-state-dev/tools": patch
---

A `run`-scoped local bash workspace is now removed when its request ends (FIX-1287). Before, every request left its folder under `.fsdev/workspaces/run/` for good.

- The folder goes once the request's background work has drained, on every way a request ends except `suspended`: a parked request keeps its folder for its resume. A request stopped while it is parked never resumes, so its folder stays; delete it by hand.
- `session`, `user` and `org` workspaces, and a `cwd` you name, are never removed.
- On start, the bash tool removes the `run` folders of requests whose process died before they ended. It finds them through a ledger at `.fsdev/workspaces/run-ledger/` and a lease beside each folder, never by listing `run/`, so a live request's folder in another process (another tenant's included) is left alone. Folders written before this version have no ledger entry and are not removed; delete them by hand.
