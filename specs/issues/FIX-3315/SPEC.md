# FIX-3315 · Pull Request workstream: every pull request a coding task opens, reviewed to its merge

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs a coding task whose harness opens a pull request on its own** | The task holds to the merge and fixes on trusted reviews and red CI, but no reviewer runs on the pull request, and a pushed fix is never re-reviewed | The pull request gets one workstream in the session that recorded it. Its reviewer reviews each new head; the task hears the review through GitHub, fixes, and the fix is re-reviewed; done at the merge |
| **reads where a teammate's pull request stands** | Opens the teammate's session, or asks | Reads the entry: `reviewed`, `checksGreen` or `merged`, its rounds, and any question |
| **owns a pull request whose review won't converge** | The task loops until its steer limit fails it | Past three rounds they are asked: one more round, or stop watching. The task is steered their answer, once ([D3](DECISIONS.md#d3)) |
| **has a task open two pull requests** | One follow each, no review | Two workstreams, one each |
| **closes the pull request unmerged, or cancels the task** | The task's wait ends | The workstream ends **not done**, with its reason, and waits on nothing |
| **asks for a review at the task's Review dialog** | #6581's hook reviews each revision round | The same, until that round's pull request has a live workstream this session opened; then the hook skips it and the workstream reviews |

## The goal, and how we'll know it's met

**A pull request a coding task opens, by our flow or by the harness on its own, is reviewed, its
fix re-reviewed and its CI watched to a done checked at the merge, by one workstream in the
session that recorded it, which tells the task only what GitHub can't.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's goal at child size: the harness's own pull request, reviewed and re-reviewed ([epic](../../epics/FIX-3307/SPEC.md#the-goal-and-how-well-know-its-met)) |
| **Smaller, and rejected** | "A workstream for a pull request our flow opens." The harness's own is the one nobody reviews today |
| **Bigger, and not this issue's** | One review across two sessions recording one pull request (epic D3 accepts two). Issue or release workstreams |
| **Not done if** | A redelivered event or a refollow opens a second workstream · the workstream steers a review, CI or the close to the task · a push with nothing after it goes unreviewed on the poll · `checksGreen` passes while a required check runs or fails · the task stops hearing its trusted reviews · a fix merges with no re-review · one head gets the hook's review and the workstream's in one session · a closed pull request or a cancelled task leaves it waiting |

```mermaid
flowchart LR
  H["fixture host · scripted harness that opens its own PR · scripted GitHub"] --> W["one workstream · reviewed · fix · re-review · red then green CI"]
  W -->|"merge"| M["done only after the merge"]
  H --> C2["a reviewer that never approves · cap 3"]
  C2 -->|"the person is asked · the task steered once"| M
  M --> P["PASS"]
  X["control · followPullRequest without the workstream"] -.-> W
  W -.->|"under the control"| F["must FAIL · the fix lands unreviewed"]
```

The check reads GitHub's record of the pull request and the task's steers, never a return value.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstream-kit/pull-request-reviewed-to-merge/` · no model (scripted harness and reviewer) · Teammates' host with `githubApiUrl` at a scripted GitHub · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | One workstream session per pull request; a review on the first head and another on the pushed head, the push heard by the poll with no review or check after it; `checksGreen` stays while one of two required checks runs, and passes when both have; the workstream's steers to the task are exactly one *cap reached* and one *answer*, and each GitHub wake the task's own follow gives is in its steers once, with no copy from the workstream; in the cap leg the task's steers stay under 20 with room; done only after the merge; the hook ran on the round before the pull request and not after; a cancelled task's workstream ends not done |
| **Input** | A harness that opens its own pull request, then a second. A reviewer that leaves threads on the first pass, and in the cap leg on every pass |
| **Anti-game** | Assert on the scripted GitHub's reviews per head, the task's `steers`, and the entry as a second user reads it. Don't open a workstream by hand |
| **Control that must fail** | `GOAL_CONTROL=no-workstream` (the follower without it): FAILS *a review on the pushed head*. Today's `main` fails the same way |

## What changes

```mermaid
flowchart LR
  R["the run records a PR · the follower · run.taskId"] --> T["the task's follow · unchanged"]
  R -->|"open by key · this session"| W["Pull Request workstream · its own follow"]
  G["GitHub · review · CI · push · close"] --> T
  G --> W
  W -->|"steer · cap · answer · an end the task wouldn't hear"| K["the session's open task"]
  S["taskSettled · failed or cancelled"] --> W
```

GitHub reaches both; the workstream adds only three kinds of steer.

```diff
  onPullRequestRecorded: reviewers.follow(github),
+ // reviewers.follow passes followPullRequest the workstream, with Teammates' reviewer as its act:
+ //   followPullRequest({ providers, screens, workstream: pullRequestWorkstream({ review: codeReviewer }) })
```

The milestones, in order: **`reviewed`** (the app's reviewer reviews the head; a push re-runs it),
**`checksGreen`**, **`merged`** ([D2](DECISIONS.md#d2)). A push from any of them goes back to
`reviewed`, three rounds at most.

**Docs:** a section, *Reviewing every pull request*, on the Workstreams page FIX-3309 adds, and a
line on harness-manager's `onPullRequestRecorded`. Its changeset says it.

## What stays as it is

- **The task's follow, its trusted-reviewer screen and `awaitPullRequests`.** The task still owns
  its branch, its fixes and its wait (ER-7).
- **`replies`**, and the task's steer limit, `MAX_STEERS` (20), as a backstop that fails the task.
- **#6581's hook** before a pull request exists, and its `codeReviews/*` record; the entry names a
  review, never copies it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The lab's `pull-request.ts` on #6589 | **Starting point.** Dropped: its `address` milestone and forwarding (ER-7) |
| `followPullRequest` and `subscribe` (Workforce) | **Extends** with one option. The workstream's follow is a second subscription, targeted at its own session, never a second untargeted one on the recording `ctx`, whose id is the task's follow |
| `onPullRequestRecorded` and `FollowingRun.taskId` (harness-manager, core) | **Builds on.** The one *recorded* signal, and the link |
| GitHub's normalizer, and its poll (`service-flows/github/poll.ts`), which keeps the head's sha but reports no change to it | **Extends** both with a push: the normalizer with `synchronize`, the poll with a new head, once per head; heard by the workstream's follow only |
| Subscription delivery to a session's `onMessageReceived` | **Builds on.** The workstream's follow is delivered to its session, which FIX-3309's flow takes as an `event` |
| The task board's `steer`, `"service"` and keyed | **Reuses.** The channel to the task |
| `taskSettled` (orchestration) | **Builds on.** A fill ends the task's workstreams not done |
| `reviewRequested` and `codeReviews/*` (#6581) | **Narrows** the hook with one guard ([decided](../../epics/FIX-3307/DECISIONS.md#open)) |
| FIX-3309's kit | **Uses.** Open by key, `end`, the entry |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| `pullRequestWorkstream({ review })` | `awaitPullRequests`; a second follower ([D1](DECISIONS.md#d1)) | **New config**, on FIX-3308's definer |
| The `workstream` option on `followPullRequest` | A follower the host composes | **Extends** `followPullRequest` |
| The guard | #6581's own check | **New**, one predicate shared by opener and hook |
| A push, from the webhook and from the poll | The head sha the poll already keeps | **Extends** the normalizer and the poll |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One option, one config, one predicate, one normalizer kind and its poll report, one `taskSettled` fill. Two sessions recording one pull request review it twice: accepted (epic D3) |
| **Leaves** | Who posts the reviewer's review decides whether the task's screen hears it; Teammates' answer is proved here, not generalised |

**Net: up, small**, paid across the epic by FIX-3310.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the harness's own pull
request, reviewed to its merge. If wrong: reviews that run on our flow's pull requests only.

**[The debt](#whats-already-here-and-the-debt), net up, small.** If wrong: a second follow per
pull request that nobody needs.

1. **[D1](DECISIONS.md#d1) · `followPullRequest` opens it, beside the task's follow.** If wrong:
   followers that disagree about the link.
2. **[D2](DECISIONS.md#d2) · `reviewed`, `checksGreen`, `merged`; a push goes back to `reviewed`,
   three rounds.** If wrong: a cap that asks too soon or fails the task. The one to weigh.
3. **[D3](DECISIONS.md#d3) · At the cap the person picks one more round or stop, with a note.**
   If wrong: an answer the task can't act on.

**Open: none.**

Feature · `workforce` + `harness-manager` + `teammates` · medium · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · blocked by FIX-3309 · merges after #6581
