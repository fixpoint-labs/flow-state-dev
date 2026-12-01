---
"@flow-state-dev/core": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workforce": patch
---

A pull request merged or closed after its coding task ended now reads that way in the run session's record. The session already follows each pull request it records, through the same subscription (the routines' poll, or the webhook) that brings it reviews and CI; when that follow delivers the pull request's close, the coding flow reads it once from GitHub and writes its state, and its title when the record has none, back to the record. If GitHub can't be asked, the state the close named is written instead, so the record never stays `open` after its close was heard. Before, the record was written only by the run and by its task's wait, so a pull request merged after its task ended kept reading `open`, and one recorded from a bare link had no title (FIX-2990).

In `@flow-state-dev/workforce`, a task that fails or is cancelled no longer ends its session's pull-request follows: each is narrowed to hear only its pull request's close, and names no task. A close delivered to a task session whose tasks all failed or were cancelled lands without running a turn; a completed task's close runs one as before. A follow that commits after its task already failed is narrowed the same way and still gets its poll. `messageReceivedEntry` takes `onClosed: { resources?, run(ctx, closes) }`, called with a close no task wait or stop took, where `closes` carries the close's `outcome` when the provider named one; a throw is logged and the message lands as before.

Only a pull request on `github.com`, or on the host set as `GH_HOST`, is asked about; one on any other host, an IP address or `localhost` is never asked, and takes only the state its close named. The same rule holds for a task's wait on its pull requests: one on any other host reads as unreadable, and the task holds, rather than handing that host the operator's `gh` credentials.

In `@flow-state-dev/core`, `SubscriptionEvent` gains an optional `outcome`: with `closes`, how the closed subject ended, in the provider's word. GitHub's normalizer sets `merged` or `closed` on a pull request's close.
