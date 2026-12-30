# FIX-3074 · Kept review screenshots are never deleted: add a cleanup

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **answers a review that has screenshots** (Done, Request changes, a merge or close of its pull request, a cancel, the host's deadline) | The before and after images stay in their files for good | The images are deleted when the review stops waiting for good ([D1](DECISIONS.md#d1)) |
| **looks at a review that still waits** | Sees every pair | The same. A review asked again after a failed landing keeps its images |
| **runs a task through many review rounds** | Each round adds images that nothing deletes | Each round's images go when that round's review is answered, so at most one round's images are kept per task |
| **runs a project whose review is not asked** (no `reviewChanges`, or the work went onto its pull request unasked) | Images are kept that no card ever shows | They are deleted at once |
| **operates the server's blob store** | Its size grows with every UI-changing round | It holds only the images of reviews that wait now |

## The goal, and how we'll know it's met

**A screenshot a coding run kept lives only while a review that can show it still waits. When no
review can show it, its bytes are gone from the blob store.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Kept screenshots are removed once nothing can show them any more, for example when the task closes or the review's verdict is dropped" ([FIX-3074](https://linear.app/fixpoint-labs/issue/FIX-3074)) |
| **Smaller, and rejected** | Delete only when the task closes. A task that runs ten rounds keeps ten rounds of images it never shows, and a task that never closes (cancelled, abandoned) keeps them for good |
| **Not done if** | A review that waits shows "Couldn't load" · a review asked again after a failed landing lost its images · images go only on Done, not on Request changes or a cancel · a review that was never asked keeps its images · the test reads the review's data instead of the blob store |

```mermaid
flowchart LR
  I["scripted run edits a screen · review waits · real capture"] --> A["person answers Done"]
  A --> R["the round's image refs · read through the blob route"]
  R -->|"404 after the answer · the waiting review loaded them before"| P["PASS"]
  C["control · keep-images: no delete"] -.-> A
  R -.->|"under the control"| F["must FAIL · images still served"]
```

| How we verify | |
|---|---|
| **Goal check** | Extend `goals/teammates-lab/a-review-shows-its-screenshots/` with a *dropped* leg. Model: none (scripted harness). Run by the implementer, verdict in the implementation PR |
| **Signal** | *dropped*: after the *pair* leg loads both images, the person answers the review (Done). Each image reference the review carried now reads 404 from the blob route. *pair* still proves a waiting review's images load |
| **Anti-game** | Graded on blob-route status codes, never on the review's data or the run's state |
| **Control that must fail** | `GOAL_CONTROL=keep-images` (the delete is skipped) must FAIL *dropped* alone |
| **Unit level** | A harness-manager test per way a review ends (accepted, revise, cancelled, deadline, ended by a merge), plus a landing that fails and asks again (images kept) and a review not asked (images deleted) |

## What changes

```mermaid
flowchart LR
  D["decide · capture keeps images"] --> W{"review asked?"}
  W -->|"no"| X["delete the images"]
  W -->|"yes"| S["review waits · card shows them"]
  S -->|"landing failed · asked again"| S
  S -->|"answered or ended for good"| X
  T["a new try opens · the last try left images"] --> X
```

One step changes: the review step in harness-manager. Where it records how the review ended for
good, or skips the review, it deletes the decision's kept images through core's existing
`discardAttachmentsForUser`. When a new try of the task opens, it deletes any images an earlier
try kept and never reached its review with (a try that died between its capture and its review).
Nothing new in core, engine or the apps. The review's stored data keeps its references; any
reader of an old review draws the registry's "Couldn't load" box, which `RunScreenshots` already
draws for a missing image.

No public API changes, so there is no diff a person types.

**Docs:** update the harness-manager README's `screenshots` paragraph: the images are kept while
the review waits and deleted when it ends. Through the changeset, at release. No new page.

## What stays as it is

The capture, its options, the card, Open review, and who can read an image (the run's user).

## What's already here, and the debt

| Already here | How this change uses it |
|---|---|
| **Mechanism `attachment`** (`toBlobRef`): kept files are blob references read through one resolver | The deleted images are those references. This is not a new way to keep or read a file |
| **`discardAttachmentsForUser`** (`packages/core/src/types/user-attachment-seam.ts`), engine's `discardAttachments` | The one way to delete what a flow kept for its user. It deletes only files this flow kept for this user, and a gone file is a no-op, so a replay deletes nothing twice. Today one caller (a refused task filing). This is its second caller. Its doc widens from "a record never written" to "a record that no longer needs them" |
| **FIX-3045 D2** ([DECISIONS](../FIX-3045/DECISIONS.md#d2)): images kept in the user's own files | Kept. Its stated limit "never deleted" is what this issue removes |
| **The review step's single outcome write** (`reviewed(...)` in `packages/harness-manager/src/manager.ts`) | The convergence point, with every early exit of the step that skips the review: each deletes too, through one helper. The implementer reads the exit list from `main` at build time (FIX-3030, #5942, removes the judge's not-done exit) |

Searches for another delete of kept files: `discard`, `delete`, `sweep`, `cleanup` over `packages/`
with `blobs`. One way exists; this would not be a second.

| Builds on / Adds | |
|---|---|
| **Builds on** | `discardAttachmentsForUser`, the review step's outcome write, the try-open state reset |
| **Adds** | No new package surface. One internal helper in harness-manager that deletes a decision's images, called from two places |

| Debt | |
|---|---|
| **Removes** | FIX-3045's "kept images are never deleted" limit |
| **Adds** | Nothing |
| **Leaves** | A try that dies after its capture and is never tried again keeps its images (the task failed for good or was removed while its run was down). Permanent by design: no step of that run runs again, and a store-wide sweep would be a second mechanism. Old review records keep references to deleted images; no shipped screen draws an answered review's images |
| **Net** | **Down**: one limit removed, nothing added |

## Sign off

- **Goal:** images live only while a review that can show them waits. *If wrong:* an app that
  wants to show an answered review's screenshots must keep them itself.
- **Debt:** net down, no new surface. *If wrong:* a run that died for good still leaks, and a sweep is a later issue.
- **[D1](DECISIONS.md#d1) Delete when the review stops waiting for good, not when the task closes.** *If wrong:* a later "past rounds" view shows "Couldn't load"; moving the delete to the task's end is one call site.

Size: small. One package (harness-manager), one goal leg, one changeset.
