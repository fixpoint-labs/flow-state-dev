# FIX-3307 · Workstream Kit: work in milestones to a checked done, as a kit

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **runs coding tasks** | In Teammates a coding task holds until its pull request merges, follows each one it records, the harness's own included, and fixes on a trusted review or red CI. On `main` no reviewer agent runs; open #6581 adds Code Reviewer at the task's Review dialog. Nothing reviews a fix pushed to an open pull request, and the only bound is a steer limit that fails the task | Each of those pull requests also gets one workstream in the session that recorded it, linked to the task that opened it. It runs the reviewers, re-reviews each fix and watches CI to the merge. The task hears reviews and CI through GitHub; past the loop's cap the person is asked, and the task is steered their answer |
| **reads progress on work they don't own** | Reads a status label the lead typed, or nothing: a coding task's progress is in its owner's session. "Done" is a word | Reads each workstream's milestone, history and the question it waits on, from one entry only its owner can write |
| **builds work in milestones into an app** | Writes its own state machine, or files each step as a task by hand | Writes `milestones` as config: an `act` block and a `judge` block per milestone, verdicts as data. One flow runs it. A loop has a cap, and past the cap the person is asked |
| **works with several teammates on one thing** | Every message lands in each teammate's one long session, and those sessions become a mess | A workstream opens a workgroup, and its members talk through sessions for that workgroup |
| **maintains Workforce** | Carries about 1,900 lines of workstreams, their id threaded through 33 more files, and about 3,800 lines of Projects with no clear future | Workstreams are gone. Projects have moved out or gone, by a decision recorded in FIX-3312 |

**Why now.** The owner set the shape on 2026-12-16, after five POCs and a lab build on the real
engine ([#6589](https://github.com/fixpoint-labs/flow-state-dev/pull/6589), not for merge).
Coding tasks open pull requests we cannot stop, and nothing reviews one, re-reviews its fix, or
shows anyone else where it stands.
Shift Manager, the only production caller of today's workstreams, is going away. The older take,
FIX-2092, is closed in this one's favour.

## The goal, and how we'll know it's met

**A pull request that a coding task opens, by our flow or by the harness on its own, gets one
workstream in the session that recorded it. That workstream takes it through review, a fix, a re-review and CI to a done that is
checked at the merge. A project member who owns none of it reads where it stands at every step
and cannot change it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Long-running agent work needs a checked done, and people need to see where it stands without opening the owner's session. Goal 2 |
| **Smaller, and rejected** | "The kit runs a workstream to done." FIX-3308 and FIX-3309 meet it in a test, opened by hand; the pull request the harness opens on its own is never reviewed in the real host |
| **Bigger, and not this epic's** | A Workstreams tab in Teammates (FIX-3279, blocked by FIX-3168). Workstreams for issues, projects or releases. Phases on the task board (FIX-2092's shape, [D2](DECISIONS.md#d2)) |
| **Not done if** | A workstream reaches done without a judge's verdict or the person's answer · a pull request the harness opened has no workstream · a repeated event opens a second workstream · two pull requests from one task share one · a loop passes its cap without asking · a fix merges with no re-review · one head gets two reviewers in one recording session, the Review dialog hook beside the workstream · a member can write the owner's entry, or can't read it · the task misses the person's answer at a cap, or hears GitHub's news twice · a closed pull request or a cancelled task leaves a workstream waiting · today's workstream code or its id is still in Workforce · FIX-3312's decision is not carried out · a closure finding is open |

```mermaid
flowchart LR
  A["packed Teammates · a scratch repository · a scripted harness"] --> L1["leg a · the harness opens a PR on its own"]
  A --> L2["leg b · the same task opens a second PR"]
  A --> L3["leg c · a reviewer that never approves · cap one round"]
  L1 --> W["one workstream per PR per recording session · review · fix · re-review · CI · merge"]
  L2 --> W
  L3 -->|"the person's answer reaches the task once"| W
  W -->|"done only at the merge · a member reads every milestone"| P["PASS · the epic's goal is met"]
  C["controls · today's main · an early finish · no merge"] -.-> W
  W -.->|"under the control"| F["must FAIL · never done"]
```

Leg a is what the smaller goal skips; the controls prove the check fails today and done comes
from the merge.

| How we verify | |
|---|---|
| **Goal check** | The closure issue's goal check ([FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316)), in Teammates packed and installed outside the workspace, against a scratch GitHub repository, on one `main` commit after every other child merges. Its clean run is the wrap condition |
| **Signal** | Leg a: exactly one workstream for the pull request in the session that recorded it; its reviewers run, and their threads reach the coding task once, through GitHub; after the fix, a re-review; red CI reaches the task; green; done after the merge and not before. Leg c: past the cap the person is asked, and their answer reaches the task once, as a steer. Leg b: a second workstream for the second pull request, and a refollow or a repeated event opens nothing new. A second user in the org reads the entry at each milestone, and their write is refused |
| **Input** | A scripted harness that opens its own pull requests, and a scripted reviewer whose first pass leaves threads, every pass in leg c |
| **Anti-game** | Assert on the entry as a second principal reads it and on GitHub's own record of the pull request, never on a child's return value. Don't open a workstream by hand |
| **Control that must fail** | The same run on today's `main`: the fix lands with no re-review, and the second user has nothing to read. On the branch: an early finish call, and a pull request never merged, are not done |

## What's in the box

![What's in the box: workstream config of act and judge blocks with verdicts as data; one workstream flow of routers in a sequencer; a progress entry anyone in the project reads; opened by key, one workstream per dispatch key; the Pull Request workstream, one per recording session, linked to its task; workgroups. Composed in: keyed dispatch, the session's pull request record, suspendForUser, followPullRequest, coding tasks, the task's steer. Removed: today's workstreams in Workforce. Not built, below a fence: phases on the task board, a Workstreams tab, a workstream language, a migration of today's entries](figures/end-state.svg)

The box is a kit an app installs: config in, one flow, one entry out ([D2](DECISIONS.md#d2)).
It composes only what exists; the fence holds what this epic refuses.

**Docs:** the shared story is "a workstream is config of blocks; it is done when a judge says so,
and anyone in the project can read where it stands". FIX-3309's changeset carries it; FIX-3315 documents the Pull Request workstream.

## The set · as of 2026-12-17

A reviewed snapshot; Linear holds live state. Issue specs follow as one spec-set PR.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3308](https://linear.app/fixpoint-labs/issue/FIX-3308) | `defineWorkstream`: milestones in key order, `act` and `judge` blocks, verdicts as data, loops with caps, `wait` and `ask` | The one model every workstream is written in | Backlog · merges after FIX-3310 |
| [FIX-3309](https://linear.app/fixpoint-labs/issue/FIX-3309) | The kit package: one workstream flow, the progress entry, open by key, one per dispatch key | Makes config runnable and readable by the project | Backlog · blocked by FIX-3308, FIX-3310 |
| [FIX-3315](https://linear.app/fixpoint-labs/issue/FIX-3315) | The Pull Request workstream, opened by each pull request a coding task opens | The substance: the goal's own workstream | Backlog · blocked by FIX-3309; merges after #6581 |
| [FIX-3310](https://linear.app/fixpoint-labs/issue/FIX-3310) | Today's workstreams removed from Workforce, entries abandoned | Two meanings of one word, and Goal 4 | Backlog |
| [FIX-3311](https://linear.app/fixpoint-labs/issue/FIX-3311) | Workgroups: a workstream's members talk on one of FIX-3318's message boards, FIX-3300's `into` target | The owner's answer to teammates' sessions filling up | Backlog · blocked by FIX-3309, FIX-3318, FIX-3300 |
| [FIX-3312](https://linear.app/fixpoint-labs/issue/FIX-3312) | A decision, carried out: Projects move to their own package, or go | Once workstreams leave, Projects have no reason to stay in Workforce | Backlog · blocked by FIX-3310 |
| [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316) · closure · **required** | The QA run: the goal check, each team's journey, each child's goal check, the seams | The only child that proves the whole | Backlog · blocked by all six |

6 children with work, 1 closure. Is six really five? FIX-3311 is the one I'd cut, the weakest fit
to the goal; [D1](DECISIONS.md#d1) holds its collapse trigger and FIX-3308's.

## How the issues flow into each other

```mermaid
flowchart LR
  R["FIX-3310 · remove today's workstreams"] -->|"frees the Workstream names"| K["FIX-3309 · the kit"]
  R -->|"merges first"| C
  C["FIX-3308 · config and verdicts"] -->|"defineWorkstream and the verdict rules"| K
  K -->|"the flow, the entry, one per dispatch key"| P["FIX-3315 · Pull Request workstream"]
  K -->|"a workstream to open a workgroup from"| G["FIX-3311 · workgroups"]
  R -->|"workstreams out of projects"| J["FIX-3312 · Projects, decided"]
  S["FIX-2471 · subscriptions · consumed"] -.-> P
  H["#6581 · Code Reviewer · merges first"] -.-> P
  M["FIX-3318 · message boards · blocks"] -.-> G
  T["FIX-3300 · into · blocks"] -.-> G
  P --> Z["FIX-3316 · closure · required"]
  G --> Z
  J --> Z
  K --> Z
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. FIX-3310 and
FIX-3308 are built in parallel, and FIX-3310 merges first; FIX-3315, FIX-3311 and FIX-3312 are
the second window. The closure waits on all six.

## What stays as it is

- **The task board.** No phase field, no change to claim or completion ([D2](DECISIONS.md#d2)).
- **Coding tasks.** The task owns its branch, its fixes and its follow of each pull request.
  harness-manager's run, review stop, `awaitPullRequests` and trusted-reviewer screen stay
  ([D3](DECISIONS.md#d3)).
- **Task `target`**, one of the three ideas kept from today's workstreams; FIX-3311 gives it a workgroup meaning once FIX-3310 removes its workstream one.
- **Subscriptions** (FIX-2471). The Pull Request workstream is a subscriber, not a second router.
- **Teammates' one session per teammate** by default. FIX-3168 owns more than one.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| Today's workstreams, `packages/workforce/src/projects/workstream-*.ts` (FIX-1793) | **Removed** by FIX-3310. Kept: the owner-writes entry, task `target` (re-meant by FIX-3311), progress read by prefix |
| [FIX-2092's epic spec](https://github.com/fixpoint-labs/flow-state-dev/blob/bc4eb1e440dde9c2200a5fb982eaf814729adf47/specs/epics/FIX-2092/SPEC.md) (#3970, closed unmerged): phases on tasks, `defineWorkflow` filing them | **Superseded** by [D2](DECISIONS.md#d2). FIX-2092 and its six children are Canceled, the owner's call |
| The five POCs and the lab, `labs/workstreams` and `docs/internal/poc/workstreams` on #6589 | **Quarried.** The config-of-blocks build is FIX-3308's and FIX-3309's starting point. B-declared beat D: no task-board change |
| The engine's keyed dispatch (`deriveDispatchRunSessionId`): the same key, from the same parent session, user and tenant, lands on the same session | **Builds on.** One workstream per dispatch key, so per recording session ([D3](DECISIONS.md#d3)) |
| The session's pull request record (`writePullRequests` and `onRecorded`, core), and harness-manager's `onPullRequestRecorded` | **Builds on.** The one "a pull request was opened" signal, whoever opened it |
| `followPullRequest`, its trusted-reviewer screen and subscriptions (FIX-2471, Workforce) | **Builds on.** The task keeps its follow; the workstream follows too, for CI, a push and the close (ER-7) |
| `suspendForUser`, which the Inbox lists with no task | **Builds on.** `ask`, and the question past a loop's cap: the stop `askUser`'s no-task form makes, since FIX-3300 merged (ER-4) |
| The task board's `steer`, which wakes a task's pull-request wait; `taskSettled` | **Builds on.** The channel to the task, and the task's end (ER-7) |
| #6581, open: Review Manager → Code Reviewer, aspect reviews on another harness | **Builds on** ([decided](DECISIONS.md#open)): Teammates passes its review as the `reviewed` act |
| #6581's `harnesses.slots.hooks.reviewRequested`, at the Review dialog on each revision round | **Narrowed**: skips a round only while that round's pull request has a live workstream this session opened (FIX-3315's guard). Its rounds are revision rounds, not re-reviews |
| #6581's `codeReviews/*`, one record per review, shown in the Review dialog | **Builds on.** The one review record; the entry names a review, never copies it |
| `goalSeekLoop` (orchestration): a judge-gated loop with a `Verdict` | **Named against.** Judge and verdict mean what they mean there (ER-9) |
| `router`, `sequencer`, `doWhile`, `tapIf`; `defineResourceCollection` with `ownerWrites` | **Builds on.** The one flow and the entry |
| Projects in Workforce | **Decided** by FIX-3312 |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| `defineWorkstream` and its verdict rules (FIX-3308) | `goalSeekLoop`; FIX-2092's `defineWorkflow`, never built; a hand-written machine (POC B) | **New**, composed from `router`, `sequencer` and `doWhile`. `goalSeekLoop` loops one task-board drain, not milestones |
| The kit package (FIX-3309) | `defineKit`; Workforce | **Extends `defineKit`**, on core, engine and orchestration only |
| The progress entry | Today's workstream entry; a view | **Extends** a collection with `ownerWrites`: a view can't serve it. New shape: milestone, history, question |
| Open by key, one per dispatch key | The lab's key map and `opensOn` | **Reuses** keyed dispatch (ER-6) |
| The Pull Request workstream (FIX-3315) | `awaitPullRequests`; `followPullRequest`; #6581's hook | **Extends** both, and GitHub's normalizer and poll with a push. The task keeps its follow and wait (ER-7) |
| The link and the channel to the task | A stored link; a worker message, which a coder's open task session refuses | **Reuses** the follower's `run.taskId` and `steer` |
| `ask` | Task holds; a question field | **Reuses** the stop `askUser`'s no-task form makes, `ctx.suspendForUser` (ER-4) |
| Workgroups (FIX-3311) | FIX-3168; FIX-3318's boards; FIX-3300's `into`; `target`; FIX-2941 | **Composes** FIX-3318's message board and FIX-3300's `into`, plus a workgroup meaning for `target` on tasks. A new noun is FIX-3311's to prove |

| The debt | |
|---|---|
| **Removes** | About 1,900 lines of workstreams, their id through 33 files, and `workstreamOpenedEntry`. Up to 3,800 lines of Projects, if FIX-3312 removes them |
| **Adds** | A kit package, one flow, one entry, one Pull Request workstream, workgroups |
| **Leaves** | Shift Manager's devteam host until its own removal |

**Net: down.** The lab's kit and Pull Request workstream are about 500 lines, against about 1,900 removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the pull request the
harness opens on its own, checked to its merge, and read by someone else. If wrong: a kit that
works in a test while the coding tasks we run go unreviewed.

**[The set's debt](#whats-already-here-and-the-debt), net down:** a kit in, today's
workstreams out. If wrong: two workstreams with one name.

1. **[D1](DECISIONS.md#d1) · Six children and a closure, now.** If wrong: a cycle on Projects
   and workgroups that the goal didn't need.
2. **[D2](DECISIONS.md#d2) · A workstream is a session running config of blocks; the task board
   doesn't change.** If wrong: work for a later step can't wait on a task board ahead of time.
3. **[D3](DECISIONS.md#d3) · Open by key, linked to the task that opened it; GitHub carries the
   review, a steer the rest.** If wrong: the task misses the person's answer at a cap.

**Open: none.** Who reviews an open pull request, and the price of one workstream per recording
session, are in [Decided in review](DECISIONS.md#decided-in-review).

Epic · 7 issues · Teammates and plugins · Goal 2, differentiate on hard problems · Goal 4, keep
the foundation honest
