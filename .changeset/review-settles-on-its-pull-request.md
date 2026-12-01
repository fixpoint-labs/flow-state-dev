---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": minor
---

A coding task's review of work already on a pull request now ends when that pull request merges or closes (FIX-3008).

- **Merged:** the review settles as accepted and the task completes. Nothing more is pushed or opened.
- **Closed without merging:** the review is asked again without that pull request, offering every way to land the work.
- **A follow-up task hears its session's pull requests.** Each run follows the session's open pull requests again for its own task, so a follow-up hears their reviews, CI and merge. A pull request whose close the session already heard isn't followed again.
- **`suspendForUser({ closedBy })`.** A stop can name events that end it unanswered (`{ event, key }`). The task's hold carries them (`source.closedBy`), and a followed pull request's close (`closes` on the message) ends a stop that names the same; the call then returns `{ cancelled: true }` with the task still running.
- **`PULL_REQUEST_EVENT` moved to `@flow-state-dev/core/harness`.** It is no longer exported from `@flow-state-dev/harness-manager` or its `./browser` entry; import it from `@flow-state-dev/core/harness`.

Docs: packages/harness-manager/README.md (the review's pull-request behaviour), packages/core/README.md (`PULL_REQUEST_EVENT` on `./harness`, and `suspendForUser`'s `closedBy`).
