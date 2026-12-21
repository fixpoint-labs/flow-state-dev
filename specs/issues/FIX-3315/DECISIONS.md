# FIX-3315 · Decisions

[Spec](SPEC.md) · **Decisions**

How it opens, what its milestones are, and what the person answers at the cap. The epic fixed the
link, the channel and the guard (D3, ER-6, ER-7, [who reviews](../../epics/FIX-3307/DECISIONS.md#open)).

```mermaid
flowchart TD
  I["FIX-3315"] --> D1["D1 · followPullRequest opens it"]
  D1 -.->|"two followers to keep in step"| X1["a second follower"]
  I --> D2["D2 · reviewed · checksGreen · merged"]
  D2 -.->|"forwards what GitHub carries"| X2["the lab's address milestone"]
  I --> D3["D3 · one more round, or stop, with a note"]
  D3 -.->|"nothing the workstream can judge"| X3["free text only"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · `followPullRequest` opens it, beside the task's follow

| | |
|---|---|
| **Instead of** | A second follower the host composes with `followPullRequest` |
| **Because** | harness-manager hands one follower each newly recorded pull request, with the recording `ctx` and `run.taskId`: that call is the link (epic D3). A second follower would read the same run in a second place, and Teammates would keep two in step. One option keeps the task's subscribe and the workstream's open in one call, so the guard sees the workstream before the follower returns |
| **Locks in** | `pullRequestWorkstream` lives in Workforce beside `followPullRequest`, depending on the kit: `followPullRequest`, GitHub's screens and its normalizer are there, and the kit may not depend on them (FIX-3309 D1). It is new code on the kit, not today's workstreams, which FIX-3310's scan names by their surface. It opens only when `run.taskId` is set, never from an id in the input. The task's follow is byte-for-byte today's |

![D1 trade-off: followPullRequest opens it, chosen, beside a second follower; decided by where the link to the task is read; the price is one more option on followPullRequest](figures/d1-one-follower.svg)

It comes down to the link: the follower already holds it.

**What would change my mind:** harness-manager taking a list of followers. Then a second entry.

<a name="d2"></a>
## D2 · `reviewed`, `checksGreen`, `merged`; a push goes back to `reviewed`, three rounds

| | |
|---|---|
| **Instead of** | The lab's `review`, `address`, `ci`, `merged`, whose `address` sent threads and red CI to the task |
| **Because** | The task already hears trusted reviews and red CI on its own follow, and fixes (ER-7). What the workstream adds is a review of every new head. So a push, from any milestone, is the one loop: back to `reviewed`, which reviews the new head. Every steer counts against the task's limit of 20, GitHub's wakes included: three rounds of a review wake and a CI wake, plus the cap and the answer, stay near 10 |
| **Locks in** | Three milestone names, which the entry shows and FIX-3316 reads, and `maxRounds: 3` on every move back. `reviewed`'s judge waits until the review of the current head is in. `checksGreen`'s judge reads the current head's required checks as a whole, on entry and on each check event: it passes only when all have passed, waits while any runs, and on red waits for the push. One run's conclusion is never its verdict. `merged` waits for the merge. A close unmerged calls the kit's `end` |

![D2 trade-off: reviewed, checksGreen, merged with a push back to reviewed, chosen, beside the lab's four milestones with an address step; decided by who tells the task to fix; the price is a cap of three rounds](figures/d2-milestones.svg)

It comes down to who tells the task to fix: GitHub already does.

**What would change my mind:** a full run's steers nearing 20. Then only the person's answer is
steered (epic D3).

<a name="d3"></a>
## D3 · At the cap the person picks one more round or stop, with a note

| | |
|---|---|
| **Instead of** | A free-text answer the task reads |
| **Because** | The answer is the verdict (ER-4), so it has to be one the workstream can act on: *one more round* goes back to `reviewed` past the cap; *stop* ends it not done, with the person's reason. A note rides along for the task, which is steered the answer once |
| **Locks in** | Two answers in the Inbox question. The pull request stays open either way: merging is the person's |

![D3 trade-off: one more round or stop with a note, chosen, beside free text only; decided by what the workstream does next; the price is two fixed answers](figures/d3-cap-answer.svg)

It comes down to what happens next: free text gives the workstream no verdict.

**What would change my mind:** people answering the cap with instructions most of the time. Then
the note becomes the steer's whole text, still with a verdict.

## Decided, not asked

- **The guard is one predicate**, shared by opener and `reviewRequested` fill: a live workstream at
  the run id `deriveDispatchRunSessionId` mints for the hook's own session and this pull request's
  key, repository and number. Another session's, the same user's included, leaves the hook running.
- **Its own follow** subscribes from inside the keyed child, or targets its `sessionId`, naming
  the workstream's flow as the hearer's; each delivery reaches the session's `onMessageReceived`,
  which FIX-3309's flow runs as an `event` turn. It hears reviews, checks, the push and the close.
  The task's follow gains no kind.
- **Steers** go to the recording session's open task, read when sent, `"service"` and keyed, for
  three things only: the cap reached, the answer, an end not done the task wouldn't hear (the
  person's *stop*). Never a review, CI or the close.
- **`taskSettled`**: a failed or cancelled task ends, not done, each workstream its session opened.
  A completed task's pull request merged, which its judge already saw.
- **The reviewer posts one GitHub review per head**, and the task must still hear it: proved in
  Teammates, whose reviewer posts as the operator.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Forwarding reviews and CI to the task | Moves the wake the task's own follow gives (epic D3, rejected) |
| A push from the webhook only | Teammates hears GitHub by its poll (FIX-3316 D1), which reports no new head: a fix pushed with no review or check after it would never be re-reviewed |

## Analysis

**2026-12-20 · verdict: right approach.** Run inline by the epic agent with `reuse-review` over
the set. Reuse: [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt), the follower,
subscriptions, `steer` and `taskSettled` all reused. Concern: the steer budget, held by D2's cap.

## Notes from review

Recorded for the implementer, not folded into the design.

- **cursor[bot], #6685:** "ER-7's second subscription is a deliberate cost under poll; when
  building, look for poll/normalize dedup so task follow + workstream child follow do not
  double-fetch the same thread every tick unless both sessions truly need distinct screens."
- **Second look on #6685:** "the spec's control should include a run at the cap (3 rounds + cap +
  answer, with a review wake and a CI wake each round) and assert steers < 20 with margin, since
  this decision picks the number `maxRounds: 3`." Taken into the goal check's signal.

## How it got here

- **2026-12-20** — drafted in the epic's spec set from the lab's `pull-request.ts` and the epic's seeds.
- **2026-12-20** — review of #6685: the poll reports no new head, and a delivery goes to a flow's `onMessageReceived`. The poll now reports one, and the follow is delivered to the kit's flow as an `event`.
