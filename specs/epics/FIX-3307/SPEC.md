# FIX-3307 · Workstream Kit: phased work to a checked done, as a kit

**Spec** · [Decisions](DECISIONS.md)

## Five teams, before and after

| A team that… | Today | After this epic |
|---|---|---|
| **runs coding tasks** | A coding task opens a pull request, often on its own: the harness decides. Reviews and CI reach the coding session raw, if the host follows the PR at all. "Done" is what the task says | Each pull request a coding task opens, whoever opened it, gets one workstream. It runs the reviewers, sends threads and a red CI back to that task, re-reviews, and is done only at the merge |
| **reads progress on work they don't own** | Reads a status label the lead typed. "Done" is a word | Reads each workstream's phase, history and the question it waits on, from one entry only its owner can write |
| **builds phased work into an app** | Writes its own state machine, or files each step as a task by hand | Writes `phases` as config: an `act` block and a `judge` block per phase, verdicts as data. One flow runs it. A loop has a cap, and past the cap the person is asked |
| **works with several teammates on one thing** | Every message lands in each teammate's one long session, and those sessions become a mess | A workstream opens a workgroup, and its members talk through sessions for that workgroup |
| **maintains Workforce** | Carries about 1,900 lines of workstreams, their id threaded through 33 more files, and about 3,800 lines of Projects with no clear future | Workstreams are gone. Projects have moved out or gone, by a decision recorded in FIX-3312 |

**Why now.** The owner set the shape on 2026-12-16, after five POCs and a lab build on the real
engine ([#6589](https://github.com/fixpoint-labs/flow-state-dev/pull/6589), not for merge).
Coding tasks open pull requests we cannot stop, and nothing checks one through to its merge.
Shift Manager, the only production caller of today's workstreams, is going away. The older take,
FIX-2092, has been in spec review since October.

## The goal, and how we'll know it's met

**A pull request that a coding task opens, by our flow or by the harness on its own, gets one
workstream. That workstream takes it through review, a fix, a re-review and CI to a done that is
checked at the merge. A project member who owns none of it reads where it stands at every step
and cannot change it.**

| Is it the right goal? | |
|---|---|
| **The real need** | Long-running agent work needs a done that something checked, and people need to see where it stands without opening the owner's session. Goal 2, differentiate on hard problems |
| **Smaller, and rejected** | "The kit runs a workstream to done." FIX-3308 and FIX-3309 meet it in a test, with a workstream opened by hand. The pull request the harness opens on its own, the case we cannot stop, is never watched |
| **Bigger, and not this epic's** | A Workstreams tab in Teammates (FIX-3279, blocked by FIX-3168). Workstreams for issues, projects or releases. Phases on the task board (FIX-2092's shape, [D2](DECISIONS.md#d2)) |
| **Not done if** | A workstream reaches done without a judge's verdict or the person's answer · a pull request the harness opened has no workstream · a repeated event opens a second workstream · two pull requests from one task share one · a loop passes its cap without asking · a member can write the owner's entry, or can't read it · the coding task hears a watched pull request's feedback twice · today's workstream code or its id is still in Workforce · FIX-3312's decision is not carried out · a closure finding is open |

```mermaid
flowchart LR
  A["packed Teammates · a scratch repository · a scripted harness"] --> L1["leg a · the harness opens a PR on its own"]
  A --> L2["leg b · the same task opens a second PR"]
  L1 --> W["one workstream per PR · review · fix · re-review · CI · merge"]
  L2 --> W
  W -->|"done only at the merge · a member reads every phase"| P["PASS · the epic's goal is met"]
  C["control · finish called early · no merge"] -.-> W
  W -.->|"under the control"| F["must FAIL · never done"]
```

Leg a is the case the smaller goal skips. The control proves done comes from the merge, not
from someone saying so.

| How we verify | |
|---|---|
| **Goal check** | The closure issue's goal check ([FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316)), in Teammates packed and installed outside the workspace, against a scratch GitHub repository, on one `main` commit after every other child merges. Its clean run is the wrap condition |
| **Signal** | Leg a: exactly one workstream for the pull request; review threads reach the coding task once; after its fix, a re-review; red CI goes back to the task; green; done after the merge and not before. Leg b: a second workstream for the second pull request, and a redelivered webhook opens nothing new. A second user in the org reads the entry at each phase, and their write is refused |
| **Input** | A scripted harness that opens its pull requests itself, and a scripted reviewer whose first pass leaves threads |
| **Anti-game** | Assert on the entry as a second principal reads it and on GitHub's own record of the pull request, never on a child's return value. Don't open a workstream by hand |
| **Control that must fail** | An early finish call, and a pull request never merged: the workstream must not be done. Today's `main`: leg a has no workstream |

## What's in the box

![What's in the box: workstream config of act and judge blocks with verdicts as data; one workstream flow of routers in a sequencer; a progress entry anyone in the project reads; one workstream per key, opened by an event; the Pull Request workstream; workgroups. Composed in: keyed dispatch, the session's pull request record, task holds, subscriptions, coding tasks. Removed: today's workstreams in Workforce. Not built, below a fence: phases on the task board, a Workstreams tab, a phase language, a migration of today's entries](figures/end-state.svg)

The box is a kit an app installs: config in, one flow, one entry out ([D2](DECISIONS.md#d2)).
Everything it composes already exists. The fence holds the shapes this epic refuses.

**Docs:** the shared story is "a workstream is config of blocks; it is done when a judge says so,
and anyone in the project can read where it stands". FIX-3309 carries it in its changeset for
release; FIX-3315 documents the Pull Request workstream.

## The set · as of 2026-12-17

This table is the reviewed snapshot. Linear holds live state. The issue specs come later, as one
spec-set PR.

| Issue | What it delivers | Why the set needs it | Status |
|---|---|---|---|
| [FIX-3308](https://linear.app/fixpoint-labs/issue/FIX-3308) | `defineWorkstream`: phases in key order, `act` and `judge` blocks, verdicts as data, loops with caps, `wait` and `ask` | The one model every workstream is written in | Backlog |
| [FIX-3309](https://linear.app/fixpoint-labs/issue/FIX-3309) | The kit package: one workstream flow, the progress entry, opening by event, one per key | Makes config runnable and readable by the project | Backlog · blocked by FIX-3308, FIX-3310 |
| [FIX-3315](https://linear.app/fixpoint-labs/issue/FIX-3315) | The Pull Request workstream, opened by each pull request a coding task opens | The substance: the goal's own workstream | Backlog · blocked by FIX-3309 |
| [FIX-3310](https://linear.app/fixpoint-labs/issue/FIX-3310) | Today's workstreams removed from Workforce, entries abandoned | Two meanings of one word, and Goal 4 | Backlog |
| [FIX-3311](https://linear.app/fixpoint-labs/issue/FIX-3311) | Workgroups: members of a workstream talk through their own sessions for it | The owner's answer to teammates' sessions filling up | Backlog · blocked by FIX-3309 |
| [FIX-3312](https://linear.app/fixpoint-labs/issue/FIX-3312) | A decision, carried out: Projects move to their own package, or go | Once workstreams leave, Projects have no reason to stay in Workforce | Backlog · blocked by FIX-3310 |
| [FIX-3316](https://linear.app/fixpoint-labs/issue/FIX-3316) · closure · **required** | The QA run: the goal check, each team's journey, each child's goal check, the seams | The only child that proves the whole | Backlog · blocked by all six |

6 children with work, 1 closure. Is six really five? FIX-3311 is the one I'd cut: it is the
weakest fit to the goal, and it may need FIX-3168. Collapse trigger: if FIX-3311 can't land
without FIX-3168, it leaves the set. FIX-3308 and FIX-3309 merge into one if FIX-3308 can't be
tested without FIX-3309's flow ([D1](DECISIONS.md#d1)).

## How the issues flow into each other

```mermaid
flowchart LR
  R["FIX-3310 · remove today's workstreams"] -->|"frees the Workstream names"| K["FIX-3309 · the kit"]
  C["FIX-3308 · config and verdicts"] -->|"defineWorkstream and the verdict rules"| K
  K -->|"the flow, the entry, one per key"| P["FIX-3315 · Pull Request workstream"]
  K -->|"a workstream to open a workgroup from"| G["FIX-3311 · workgroups"]
  R -->|"workstreams out of projects"| J["FIX-3312 · Projects, decided"]
  S["FIX-2471 · subscriptions · consumed"] -.-> P
  M["FIX-3168 · several sessions per teammate · consumed"] -.-> G
  P --> Z["FIX-3316 · closure · required"]
  G --> Z
  J --> Z
  K --> Z
```

An edge is what one issue hands the next; a dashed input is consumed, not owned. FIX-3310 and
FIX-3308 start in parallel. FIX-3315, FIX-3311 and FIX-3312 are the second parallel window. The
closure issue waits on all six; the edges from FIX-3308 and FIX-3310 to it are left out of the
picture.

## What stays as it is

- **The task board.** No phase field, no change to claim or completion ([D2](DECISIONS.md#d2)).
- **Coding tasks.** The coding task owns its branch and its fixes. harness-manager's run, its
  review stop and `awaitPullRequests` stay.
- **Task `target` routing**, one of the three ideas kept from today's workstreams.
- **Subscriptions** (FIX-2471). The Pull Request workstream is a subscriber, not a second router.
- **Teammates' one session per teammate** by default. FIX-3168 owns more than one.

## What's already here, and the debt

| Already here | What the set does with it |
|---|---|
| Today's workstreams, `packages/workforce/src/projects/workstream-*.ts` (FIX-1793), with a status label the lead types | **Removed** by FIX-3310. Three ideas are kept: the owner-writes entry, task `target` routing, progress read from entries by prefix |
| [FIX-2092's epic spec](https://github.com/fixpoint-labs/flow-state-dev/blob/bc4eb1e440dde9c2200a5fb982eaf814729adf47/specs/epics/FIX-2092/SPEC.md) (#3970, closed unmerged): phases on tasks, `defineWorkflow` filing them | **Superseded** by [D2](DECISIONS.md#d2). FIX-2092 and its six children close as superseded when this epic merges |
| The five POCs and the lab, `labs/workstreams` and `docs/internal/poc/workstreams` on #6589 | **Quarried.** The config-of-blocks build is FIX-3308's and FIX-3309's starting point. B-declared beat D: no task-board change |
| The engine's keyed dispatch (`deriveDispatchRunSessionId`): the same key lands on the same session | **Builds on.** One workstream per key ([D3](DECISIONS.md#d3)) |
| The session's pull request record (`writePullRequests` and `onRecorded`, core), and harness-manager's `onPullRequestRecorded` | **Builds on.** The one "a pull request was opened" signal, whoever opened it |
| `followPullRequest` and subscriptions (FIX-2471, Workforce) | **Builds on.** A pull request's later events reach the workstream's session |
| Task holds and `suspendForUser` (orchestration) | **Builds on.** `ask`, and the question past a loop's cap |
| `router`, `sequencer`, `doWhile`, `tapIf`; `defineResourceCollection` with `ownerWrites` | **Builds on.** The one flow and the entry |
| Projects in Workforce | **Decided** by FIX-3312 |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| `defineWorkstream` and its verdict rules (FIX-3308) | FIX-2092's `defineWorkflow`, never built; a hand-written machine per type (POC B) | Composed: config is data, checked at define. No new block kind; the flow is a router over its blocks |
| The kit package (FIX-3309) | Workforce, where workstreams live today | Needs only core, engine and orchestration. A Workforce dependency stays in the Pull Request workstream |
| The progress entry | Today's workstream entry | Reuse the rule (org-scoped, only the owner writes); a new shape: phase, history, question |
| Opening by event, one per key | The lab's key-to-session map | Reuse keyed dispatch; no stored map (ER-6) |
| The Pull Request workstream (FIX-3315) | `followPullRequest` subscribing the coding session; `awaitPullRequests` | Extends: the workstream becomes the subscriber, and the coding task hears feedback through it (ER-7) |
| Workgroups (FIX-3311) | FIX-3168's several sessions; task `target` routing; FIX-2941 | Extends `target`. Whether "workgroup" earns a new noun is FIX-3311's spec to prove |

| The debt | |
|---|---|
| **Removes** | About 1,900 lines of workstreams, their id through 33 files, and `workstreamOpenedEntry`. Up to 3,800 lines of Projects, if FIX-3312 removes them |
| **Adds** | A kit package, one flow, one entry, one Pull Request workstream, workgroups |
| **Leaves** | Shift Manager's devteam host until its own removal |

**Net: down.** The lab's build of the kit and the Pull Request workstream is about 500 lines, against about 1,900 removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the pull request the
harness opens on its own, checked to its merge, and read by someone else. If wrong: a kit that
works in a test while the coding tasks we run go unwatched.

**[The set's debt](#whats-already-here-and-the-debt), net down:** a kit in, today's
workstreams out. If wrong: two workstreams with one name.

1. **[D1](DECISIONS.md#d1) · Six children and a closure, now.** If wrong: a cycle on Projects
   and workgroups that the goal didn't need.
2. **[D2](DECISIONS.md#d2) · A workstream is a session running config of blocks; the task board
   doesn't change.** If wrong: work for a later phase can't wait on a board ahead of time.
3. **[D3](DECISIONS.md#d3) · One way to reach a workstream, and one listener per pull
   request.** If wrong: the opening must come from the session that recorded the pull request.

**Open: none.** The owner settled the shape on 2026-12-16; the rules every child obeys are in
[DECISIONS.md](DECISIONS.md).

Epic · 7 issues · Teammates and plugins · Goal 2, differentiate on hard problems · Goal 4, keep
the foundation honest
