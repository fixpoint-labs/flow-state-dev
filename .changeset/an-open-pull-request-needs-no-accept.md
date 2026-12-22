---
"@flow-state-dev/harness-manager": minor
---

A coding task no longer waits for your accept once its own pull request holds its work (FIX-3360, part of FIX-3307). With `reviewChanges` and `awaitPullRequests` both on, as the harnesses kit sets them when `review` is on, a run that opened a pull request and pushed every commit to it goes straight to waiting for that pull request to merge or close. Before, the task first asked for a review whose accept landed nothing, and then waited on the same pull request.

A person is still asked when the run opened no pull request, when it has commits its pull request lacks or the pull request has commits it lacks, when GitHub couldn't be read, when the task doesn't have that pull request on its record, and when `awaitPullRequests` is off.

Docs: the pages that describe the kit's `review` and `pullRequests` options and the review of a coding run's changes: say that a run whose commits are all on its open pull request is reviewed there, with no accept asked.
