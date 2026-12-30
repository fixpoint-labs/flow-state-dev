# FIX-3309 · Workstream kit package: one workstream flow, the progress entry, open by key

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **builds work in milestones into an app** | Writes its own state machine, and its own record for others to read | Installs `workstreams({ workstreams: [config] })` and opens one by key from its own event. One flow runs every workstream |
| **reads progress on work they don't own** | Reads a status label someone typed, in a Workforce entry tied to a project | Reads the workstream's entry: its milestone, its history, the question it waits on, and how it ended. Their write is refused |
| **owns a workstream that hits a loop's cap** | n/a | Gets an Inbox question. Their answer is the verdict, and may pass the cap |
| **sends the same event twice** | n/a | Reaches the same workstream; a repeat open runs no judge turn ([D2](DECISIONS.md#d2)) |
| **records the same key in a second session**, theirs or another user's | n/a | Gets that session's own workstream, which never touches the first ([epic D3](../../epics/FIX-3307/DECISIONS.md#d3)) |
| **calls finish before a judge said done** | Today's workstreams take `status: "done"` from anyone who can write | Is refused. Done is a verdict, never a write (ER-3) |

## The goal, and how we'll know it's met

**An app opens a workstream by key from its own event, and it runs milestone by milestone to a
done that only a judge or the person gives, while anyone in the org reads where it stands and
only its owner can change it.**

| Is it the right goal? | |
|---|---|
| **The real need** | A checked done that others can read without opening the owner's session (epic goal, Goal 2) |
| **Smaller, and rejected** | "The flow runs a config to done in a test." It says nothing of the second reader or the repeat open, the two things the Pull Request workstream rests on |
| **Bigger, and not this issue's** | The Pull Request workstream (FIX-3315). A Workstreams tab (FIX-3279). Workgroups (FIX-3311) |
| **Not done if** | A finish call ends a workstream · a repeat open, or one re-sent by `refollowSessionPullRequests`, runs a judge turn · two concurrent opens run two opening turns · a retry after the first open's enqueue failed never runs one · a second session's open lands on the first's run · an event that arrives while it waits on the person is lost · the entry doesn't show the question while it waits · a second user can't read the entry, or can write it · the loop passes its cap with no question |

```mermaid
flowchart LR
  H["fixture host · a three-milestone config · scripted blocks"] --> O["open by key · then the same key again · then from a second session"]
  O --> R["run · a loop to its cap · the person answers · an event while asked"]
  R -->|"one run per session · done only on a verdict · a second user reads every milestone · their write refused"| P["PASS"]
  C["control · finish called mid-run"] -.-> R
  R -.->|"under the control"| F["must FAIL · done without a verdict"]
```

The check reads the entry as a second principal, and the session list, never the flow's return.

| How we verify | |
|---|---|
| **Goal check** | `goals/workstream-kit/opens-by-key-to-a-checked-done/` · no model, scripted blocks · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | One session per key per recording session, and a second for a second session; the repeat open adds no judge turn, two concurrent opens run one opening turn, and a retry after a failed enqueue runs it; the loop asks at its cap through the Inbox, the second user reads that question in the entry before the owner answers, and the answer moves it on; an event sent while asked is judged after the answer; the entry, read by a second user, shows each milestone, and their upsert is refused; done appears only after the last judge's verdict |
| **Input** | A config with a back-move capped at one round. Another config, or a cap of two, must pass too |
| **Anti-game** | Don't assert on the flow's view or the dispatch handle. Read the entry through the resource route as the second user, and the session store's list |
| **Control that must fail** | `GOAL_CONTROL=finish-writes-done` (finish sets done): FAILS *done only after a verdict*. Today's `main`: nothing to install, so the check can't open one |

## What changes

```mermaid
flowchart LR
  E["the app's own event"] -->|"open by key"| K["keyed dispatch · one session per key per parent"]
  K --> F["the workstream flow · a turn of routers"]
  F -->|"act · judge · verdict"| F
  F -->|"after each turn · at each stop"| P["progress entry · owner writes · org reads"]
  F -->|"wait · ask"| Q["an Inbox question · no task"]
```

A workstream is one session of one flow; its entry is the copy others read.

```diff
+ import { workstreams, openWorkstream } from "@flow-state-dev/workstreams";
+
+ createFlowState({ kits: [workstreams({ workstreams: [pullRequest] }), …] });
+
+ // in the app's own event: a follower, or a dispatcher block in a flow
+ await openWorkstream(ctx, { workstream: "pull-request", key: "acme/app#42", title: "PR 42", input: { … } });
```

The flow's actions: `open`, `event`, `answer`, `step`, `end` (not done, with a reason, for the
app's own reasons: a pull request closed unmerged), and `finish`, refused unless the turn ends it. A service message delivered to a workstream's
session, such as its own follow's (FIX-3315), runs as an `event` turn. The entry is published after
each turn, and at each stop for the person before it stops, since a stop resumes only after the
answer.

**Docs:** a new page, *Workstreams*, under the guides: config of blocks, open by key, the entry.
FIX-3309's changeset carries the epic's shared story. The glossary's `Workstream` entry is
rewritten, and **Milestone**, **Verdict** and **Judge** are coined, in this PR (ER-9).

## What stays as it is

- **The task board**, and task `target` routing (epic D2).
- **Keyed dispatch and its derivation.** The kit calls it; nothing in the engine changes.
- **The Inbox's no-task question.** `ask` and the cap make the same stop `askUser`'s no-task form
  makes, `ctx.suspendForUser({ kind: "input" })` (ER-4). FIX-3300 has merged, so no rename is owed.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The lab's `flow.ts` and `entries.ts` on #6589 | **Starting point.** Kept: a turn as a sequencer of routers, publish after each turn. Added: publish at each stop. Dropped: `host.ts`, its key map, `opensOn` (ER-6), the `[project]` key segment ([D3](DECISIONS.md#d3)) |
| `defineKit` (core) | **Extends.** The kit installs one flow and one collection |
| Keyed dispatch, `deriveDispatchRunSessionId` and `evaluateAdoption` (engine), core's `dispatcher` | **Builds on.** Open is a keyed dispatch whose session is born holding the open state, so it is live the moment the call returns |
| `defineResourceCollection` with `ownerWrites` and `flowIsolation: false` (core, engine) | **Builds on.** The entry |
| `ctx.suspendForUser`, as `askUser`'s no-task form uses it (FIX-3300) | **Reuses.** One way to ask the person |
| Subscription delivery to a session's `onMessageReceived` (Workforce messages) | **Builds on.** The flow takes a delivered message as an `event` |
| `router`, `sequencer`, `doWhile`, `tapIf` (core) | **Builds on.** A turn |
| FIX-3308's `defineWorkstream` | **Uses.** The config this runs |
| Today's Workforce workstreams (FIX-1793) | **Removed** by FIX-3310 first. Nothing imported from them (ER-8) |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| The `workstreams` kit and package | Workforce; an orchestration subpath ([D1](DECISIONS.md#d1)) | **Extends `defineKit`**, a new package |
| The workstream flow | `goalSeekLoop`; the lab's flow | **New**, composed of `router`, `sequencer` and `doWhile` (ER-2) |
| The progress entry | Today's workstream entry; a view | **Extends** a collection with `ownerWrites`; a view can't be read by a flow that isn't its owner's |
| `openWorkstream` | The lab's key map | **Reuses** keyed dispatch (ER-6) |

| The debt | |
|---|---|
| **Removes** | Nothing here; FIX-3310 removes today's |
| **Adds** | One package, one flow, one collection. An app's events must call open: the kit has no event source, by design |
| **Leaves** | Progress across workstreams (counts, stale) is a prefix read with no view; one comes back when a screen needs it |

**Net: flat here, down across the epic.** About 500 lines in, against FIX-3310's 1,900 out.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** open by key, a checked done,
read by others. If wrong: a kit whose done nobody else can see.

**[The debt](#whats-already-here-and-the-debt), net flat:** a package in. If wrong: a package
that should have been a subpath.

1. **[D1](DECISIONS.md#d1) · Its own package, `@flow-state-dev/workstreams`.** If wrong: one more
   package to build and release for about 500 lines.
2. **[D2](DECISIONS.md#d2) · A repeat open does nothing; an ended workstream stays ended.** If
   wrong: a reopened pull request goes unwatched. The one to weigh.
3. **[D3](DECISIONS.md#d3) · The entry is keyed by owner and workstream session, org-wide, with
   no project.** If wrong: an app that needs one project's workstreams lists the org's.

**Open: none.**

Feature · new `@flow-state-dev/workstreams` · medium · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · blocked by FIX-3308, FIX-3310 · blocks FIX-3315, FIX-3311
