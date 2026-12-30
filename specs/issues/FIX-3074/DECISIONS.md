# FIX-3074 · Decisions

[Spec](SPEC.md) · **Decisions**

## D1

**Delete a round's images when its review stops waiting for good.**

| | |
|---|---|
| **Instead of** | (a) When the task closes. (b) A periodic sweep of the user's files |
| **Because** | Only a waiting review draws them: the feed card and Open review read the review that waits, and an answered card keeps one line. (a) keeps every round of a long task and never runs for a task that never closes. (b) is a second mechanism and needs to know which files are still referenced, which only the run knows (Jake, 2026-12-01: one mechanism per job; tenet 3) |
| **Locks in** | An answered review's stored data points at deleted images. No public name |

```mermaid
flowchart LR
  Q{"when do images go?"} -->|"review ends for good"| A["one round kept at most · runs in the step that knows"]
  Q -->|"task closes"| B["all rounds kept until then · never for a task that never closes"]
  Q -->|"sweep"| C["second mechanism · must guess what is referenced"]
```

## Decided, not asked

- **Convergence point.** The review step's outcome write (`reviewed`) and its early exits that
  skip the review. Every exit that does not leave the review waiting deletes the decision's
  images, except the loop that asks again after a failed landing (`continue`). The try-open
  reset (`decided: null`) deletes the images of a decision that never reached its review.
- **Request changes deletes at once.** The next round's capture takes new images, and nothing
  shows the old round's.
- **A landing handed to the coding session** (`revise` with a pending landing) deletes the
  round's images: the run's next step captures again before the review is asked again.
- **Whose files.** A resumed review runs as the request's own user (`record.userId` in
  `request-continuation.ts`), so the delete reaches the run user's files even when someone else
  on an org board answers. The implementer proves it with a test where a second user answers.
- **Replay-safe.** `discardAttachments` skips a gone file, so a step that runs again deletes
  nothing twice. No `runOnce` key is needed.
- **No new L1 call.** The issue's agent notes asked for "a delete beside keep" in core. It
  already exists (`discardAttachmentsForUser`, FIX-2522). Only its doc widens.
- **Changeset:** patch on `@flow-state-dev/harness-manager`.

## Considered and dropped

- **A `deleteBytesForUser` beside `keepBytesForUser`.** Same job as `discardAttachmentsForUser`,
  which already deletes any file the flow kept for the user, stored bytes included.
- **Delete when the stop's data is overwritten** (the engine forgets old suspensions). The
  engine keeps answered stops in history, and teaching it about images inside a stop's data
  puts a harness-manager noun in L1.

## Open

None.

## Settled

None. No POC: the claims rest on code read above (`discardAttachments`, `request-continuation`).

## Notes from review

- cursor[bot], round 1: "Consider one explicit ordering for *dropped*: prove 200s while the review still waits (reuse *pair*), then answer, then assert 404 on the same refs."

## Analysis

2026-12-02, at `origin/main` ce8eeafbc. Verdict: right approach, refine the substrate (reuse the
existing delete, add no surface). Reuse: `discardAttachmentsForUser` reused; no Adds item is new
package surface. Run in-thread, not by a separate analyst, because the change is one step in one
package.

## How it got here

- **Draft** — framed as "images outlive every screen that shows them"; delete at the review
  step's end through core's existing discard, plus the try-open reset; builds on FIX-3045 D2.
