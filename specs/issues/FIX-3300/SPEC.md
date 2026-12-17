# FIX-3300 · One ask, two tools: `askUser` and `askSession`

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **answers a worker's question in the Inbox** | Gets it three ways (a held task, a stopped turn, a question at filing), each with its own card rules | Gets one card per question, whichever way the worker waited |
| **writes a worker's prompt** | Picks `holdTaskForUser`, the `suspendForUser` tool or filing `questions`; two in one turn are refused | Calls `askUser` for a person and `askSession` for a teammate. The runtime decides how the turn waits |
| **has a teammate that needs a quick fact from another** | Since FIX-3299, files a task for it; before, a message whose reply landed in both long sessions | `askSession({ to: "researcher", … })` into the pair's DM session; the answer returns to the asking turn; neither long session gains the exchange, and the Inbox never sees it |
| **runs a workstream** (FIX-3307) | Asks the person with `suspendForUser`, which this epic removes | Calls `askUser` with no task. The Inbox lists it with no task, and the answer returns to the turn |

## The goal, and how we'll know it's met

**A worker asks the person with one tool and a teammate with another: the person gets exactly one
Inbox card for each question, and a teammate's quick answer comes back to the asking turn through
the pair's DM session, without touching either long session or the Inbox.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ER-2 ([epic](../../epics/FIX-3298/DECISIONS.md#who-owns-what)): three ways to ask a person and a message's wait become one ask with two tools, for this epic and FIX-3307 |
| **Smaller, and rejected** | "`askUser` only." A quick fact stays a task for good |
| **Bigger, and not this issue's** | Workgroup sessions as `into` targets (FIX-3311). A tell that reaches the target's long session ([epic D2](../../epics/FIX-3298/DECISIONS.md#d2)'s mind-change test) |
| **Not done if** | An `askSession` shows in the Inbox · an `askUser` with no task stops reaching the Inbox or resuming its turn · the answering turn can file, delegate or ask · an `askSession` has no time limit · the exchange reaches either long session as a message or a turn · FIX-3299's check goes red |

```mermaid
flowchart LR
  F["a fixture worker · real model · packed Teammates"] --> Q["askUser · in a task · with no task · at filing"]
  F --> A["askSession of researcher · a fact drawn per run"]
  Q --> I["the Inbox and the board"]
  A --> D["the DM session and both long sessions"]
  I -->|"one card per question · the answer reaches a turn"| P["PASS"]
  D -->|"answer in the turn · no message or turn in a long session · Inbox unchanged"| P
  C["control · today's main"] -.-> F
  I -.->|"under the control"| X["must FAIL · no askUser tool"]
```

The check reads the Inbox, the board and each session's history as a person would.

| How we verify | |
|---|---|
| **Goal check** | `goals/task-board/one-ask-to-a-person-or-a-session/`, which replaces `asks-a-person-one-way` · a real model · the implementer runs it at completion · the verdict lands in the implementation PR. FIX-3299's check re-runs with it |
| **Signal** | Each of the three `askUser` forms opens exactly one Inbox card, and its answer reaches a turn that states it: a stop resumes the asking turn in place; a task's own hold reaches the task's next turn; a filing `askUser` reaches the new task's first turn. The `askSession`: the asking turn states the drawn fact; the DM session holds one exchange; the caller's long session gains no delivered message and the callee's no turn for it; the Inbox gains nothing |
| **Input** | A fact drawn per run, which only researcher's working folder holds; the person's answers drawn per run |
| **Anti-game** | Assert on the Inbox, the board and session histories, never on a tool's return |
| **Control that must fail** | Today's `main`: neither tool exists, so every step fails; and `GOAL_CONTROL=session-on-user-stop` (`askSession` parks on `ctx.suspendForUser`) FAILS *the Inbox gains nothing* |

## What changes

![Five rows: three person tools become askUser; a message's wait becomes askSession on the wait gate, landing in the DM session; the answering turn loses its work tools](figures/what-changes.svg)

Each row is a way of waiting that goes, and the tool that replaces it.

```diff
- holdTaskForUser({ prompt: "Which region?" })
- suspendForUser({ kind: "approval", prompt: "Ship it?" })
- createTask({ …, questions: [{ prompt: "Which region?" }] })
+ askUser({ questions: [{ kind: "question", prompt: "Which region?" }, { kind: "confirm", prompt: "Keep the old domain?" }] })
+ askUser({ questions: [{ kind: "approval", prompt: "Ship it?" }] })
+ createTask({ …, askUser: [{ kind: "question", prompt: "Which region?" }, { kind: "question", prompt: "Which tier?" }] })
+ askSession({ to: "researcher", prompt: "What's the launch date?" })
+ askSession({ to: "researcher", prompt: "…", into: "<a session the asking worker can reach>" })
```

**How each waits.** The tool picks by what the turn holds, never by the model:

```mermaid
flowchart LR
  U["askUser"] -->|"task turn"| H["hold the task · suspend in place, else end"]
  U -->|"no task"| N["ctx.suspendForUser · the Inbox lists it"]
  S["askSession"] --> G["the wait gate · reason wait, never in the Inbox"]
  G -->|"a task turn also writes"| E["an external hold · due at the limit"]
```

**Docs:** this changeset carries the epic's shared story ("tell, task, ask"); the task-board,
workers and messages pages change at release.

**One issue, two PRs.** `askUser` (orchestration's holds and the Inbox) and `askSession`
(Workforce's messages, the DM session, tell's landing) share the one-ask-per-turn rule, the glossary
entry and this goal check, so they stay one issue. The implementer ships them as two PRs, `askUser`
first. Its PR merges on the goal check's person steps, so a review of `askSession` never holds it;
the issue closes when the second PR passes the whole check.

## What stays as it is

- **`ctx.suspendForUser`** and its Inbox route, under `askUser`.
- **The wait gate** (`waitOnRequest`, `parkOnWait`, `RequestHost.resumeWait`), which a message's
  wait parks on today, under `askSession`.
- **The holds' two sources**, a suspension's mirror and a task's own hold (ER-2). Not reopened.
- **The derived worker session id.** The DM session is one more criterion on it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `holdTaskForUser`, the `suspendForUser` tool, filing `questions` | **Replaces** all three with `askUser` |
| The one-wait-per-turn rule (`turn-wait.ts`, `takeTurnWait`) | **Removes** the module. With one tool there is no race between two; a second ask in the turn is refused by the hold write, from the row's `askedInTurn` |
| `ctx.suspendForUser`, `kind: "input"` | **Builds on**; a no-task `question` maps to `input` |
| `wait-for-reply.ts`, the wait gate, `wakeHeldWait` | **Reshaped** into `askSession`: the gate, the wake and the log fields it reads stay. FIX-3299 removed only the model-facing request; this owns the answer-to-gate link ([decided](DECISIONS.md#decided-not-asked)) |
| `messages/message-target.ts`, its `{ session }` check | **Reused** as `into`, checked on the session's own record (BP-031) |
| `WorkerSessionCriteria`, `CRITERIA_STATE_KEYS` | **Extends** with the asking worker |
| FIX-1876 D3: *Ask* is a question to a person | **Amended**: the umbrella for a blocking question, with two tools; still never delivering work |
| FIX-2131, FIX-2133 (the person tools); FIX-2239, FIX-2318 (a reply by message) | **Superseded** by the two tools; the holds are kept |
| FIX-3307 ER-4 (#6614): a workstream asks with `suspendForUser` | **Amended by agreement**: the same call is `askUser` with no task |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `askUser` | `ctx.suspendForUser`, `holdTaskForUser`, filing `questions` | **Replaces three with one**, on the pieces main has |
| `askSession` | `wait-gate` · `waitOnRequest`, `sendMessage({ wait })` | **Replaces** a message's wait, on the same gate |
| A DM-session criterion | `WorkerSessionCriteria` | **Extends** it; no stored map |
| A filing `askUser` field | filing `questions` | **Replaces** it; still a list, so a filing can carry several questions, as `questions` does today |

| The debt | |
|---|---|
| **Removes** | Three tools and the `questions` field; `turn-wait.ts`; `asks-a-person-one-way`, rewritten |
| **Adds** | One DM session per asking worker, target and user, which grows ([D3](DECISIONS.md#d3)) |
| **Leaves** | FIX-3259's demo, moved to `askSession` by whichever merges second |

**Net: down.** Four ways to wait become two tools; one criterion is added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one card per question, and a
teammate's fact through the DM session. If wrong: a renamed tool that still sends quick facts
through task sessions.

**[The debt](#whats-already-here-and-the-debt), net down:** four ways become two tools; a DM
session per pair is added. If wrong: a second session per pair nobody prunes.

1. **[D1](DECISIONS.md#d1) · `askSession` parks on the wait gate, never on a person's stop.** If
   wrong: a teammate's question in the person's Inbox, with nothing wired to answer it.
2. **[D2](DECISIONS.md#d2) · The host decides how a `question` waits; the other kinds go where their
   actions live.** If wrong: a model that can't tell why a question sometimes loses its turn.
3. **[D3](DECISIONS.md#d3) · The DM session keeps its history, folded like any worker session.**
   If wrong: a pair's session that grows for months.

**Open: none.** D1 is the one to weigh; it amends the epic. The split into two tools is the
owner's ([epic D3](../../epics/FIX-3298/DECISIONS.md#d3)).

Improvement · `orchestration`, `workforce` · large · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
