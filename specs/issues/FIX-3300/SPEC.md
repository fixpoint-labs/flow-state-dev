# FIX-3300 · One `ask`, to a person or an agent

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **answers a worker's question in the Inbox** | Gets it three ways (a held task, a stopped turn, a question at filing), each with its own card rules | Gets one ask per question, on one card, whichever way the worker waited |
| **writes a worker's prompt** | Picks `holdTaskForUser`, the `suspendForUser` tool or filing `questions`; two in one turn are refused | Calls `ask`. The runtime decides how the turn waits |
| **has a teammate that needs a quick fact from another** | Since FIX-3299, files a task for it; before, a message whose reply landed in both long sessions | `ask({ to: "researcher", … })` into the pair's DM session; the answer returns to the asking turn; neither long session gains the exchange |
| **runs a workstream** (FIX-3307) | Asks the person with `suspendForUser`, which this epic removes | Calls the same `ask`, with no task. The Inbox lists it with no task, and the answer returns to the turn |

## The goal, and how we'll know it's met

**A worker asks with one tool, whatever it waits on: the person gets exactly one Inbox ask for each
question, and a teammate's quick answer comes back to the asking turn through the pair's DM session,
without touching either long session.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ER-2 ([epic](../../epics/FIX-3298/DECISIONS.md#who-owns-what)): three ways to ask a person and a message's wait become one, for this epic and FIX-3307 |
| **Smaller, and rejected** | "One tool, person only." A quick fact stays a task for good |
| **Bigger, and not this issue's** | Workgroup sessions as `into` targets (FIX-3311). A tell that reaches the target's long session ([epic D2](../../epics/FIX-3298/DECISIONS.md#d2)'s mind-change test) |
| **Not done if** | An agent's ask shows in the Inbox · an ask with no task stops reaching the Inbox or resuming its turn · the answering turn can file, delegate or ask · an ask to an agent has no time limit · either long session gains the exchange · FIX-3299's check goes red |

```mermaid
flowchart LR
  F["a fixture worker · real model · packed Teammates"] --> Q["asks the person · in a task · with no task · at filing"]
  F --> A["asks researcher a fact drawn per run"]
  Q --> I["the Inbox and the board"]
  A --> D["the DM session and both long sessions"]
  I -->|"one card per question · the turn resumes"| P["PASS"]
  D -->|"answer in the turn · long sessions unchanged"| P
  C["control · today's main"] -.-> F
  I -.->|"under the control"| X["must FAIL · no ask tool"]
```

The check reads the Inbox, the board and each session's history as a person would.

| How we verify | |
|---|---|
| **Goal check** | `goals/task-board/one-ask-to-a-person-or-an-agent/`, which replaces `asks-a-person-one-way` · a real model · the implementer runs it at completion · the verdict lands in the implementation PR. FIX-3299's check re-runs with it |
| **Signal** | Each of the three person asks opens exactly one Inbox card, and answering it resumes the asking turn, which states the answer. The agent ask: the asking turn states the drawn fact; the DM session holds one exchange; neither long session's history grows; the Inbox gains nothing |
| **Input** | A fact drawn per run, which only researcher's working folder holds; the person's answers drawn per run |
| **Anti-game** | Assert on the Inbox, the board and session histories, never on `ask`'s return |
| **Control that must fail** | Today's `main`: no `ask` tool, so every step fails, and `GOAL_CONTROL=agent-on-user-stop` (the agent form parks on `ctx.suspendForUser`) FAILS *the Inbox gains nothing* |

## What changes

![Five rows: three person tools become one ask; a message's wait becomes an ask to an agent on the wait gate, landing in the DM session; the answering turn loses its work tools](figures/what-changes.svg)

Each row is a way of waiting that goes, and the one `ask` that replaces it.

```diff
- holdTaskForUser({ prompt: "Which region?" })
- suspendForUser({ kind: "approval", prompt: "Ship it?" })
- createTask({ …, questions: [{ prompt: "Which region?" }] })
+ ask({ kind: "question", prompt: "Which region?" })
+ ask({ kind: "approval", prompt: "Ship it?" })
+ createTask({ …, ask: { kind: "question", prompt: "Which region?" } })
+ ask({ to: "researcher", prompt: "What's the launch date?" })
+ ask({ to: "researcher", prompt: "…", into: "<a session the asker can reach>" })
```

**How it waits.** The tool picks by target and by what the turn holds, never by the model:

```mermaid
flowchart LR
  K["ask"] -->|"to the person · task turn"| H["hold the task · suspend in place, else end"]
  K -->|"to the person · no task"| U["ctx.suspendForUser · the Inbox lists it"]
  K -->|"to an agent"| G["the wait gate · reason wait, never in the Inbox"]
  G -->|"a task turn also writes"| E["an external hold · due at the limit"]
```

**Docs:** this changeset carries the epic's shared story ("tell, task, ask"); the task-board,
workers and messages pages change at release.

## What stays as it is

- **`ctx.suspendForUser`** and its Inbox route, for the person's forms.
- **The wait gate** (`waitOnRequest`, `parkOnWait`, `RequestHost.resumeWait`), which a message's
  wait parks on today. An agent's ask parks on it, as before.
- **The holds' two sources**, a suspension's mirror and a task's own hold (ER-2). Not reopened.
- **The derived worker session id.** The DM session is one more criterion on it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `holdTaskForUser`, the `suspendForUser` tool, filing `questions` | **Replaces** all three with `ask` |
| The one-wait-per-turn rule (`turn-wait.ts`) | **Narrowed** to one `ask` per turn |
| `ctx.suspendForUser`, `kind: "input"` | **Builds on**; a no-task `question` maps to `input` |
| `wait-for-reply.ts`, the wait gate, `wakeHeldWait` | **Reshaped** into the agent form: the gate and the wake stay; the reply pairing went in FIX-3299 |
| `messages/message-target.ts`, its `{ session }` check | **Reused** as `into`, checked on the session's own record (BP-031) |
| `WorkerSessionCriteria`, `CRITERIA_STATE_KEYS` | **Extends** with the asking worker |
| FIX-1876 D3: *Ask* is a question to a person | **Amended**: a blocking question to a person or an agent, still never delivering work |
| FIX-2131, FIX-2133 (the person tools); FIX-2239, FIX-2318 (a reply by message) | **Superseded** by one tool; the holds are kept |
| FIX-3307 ER-4 (#6614): a workstream asks with `suspendForUser` | **Amended by agreement**: the same call is `ask` with no task |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The `ask` tool | `wait-gate` · `ctx.suspendForUser`, `holdTaskForUser`, `waitOnRequest` | **Replaces four with one**; each form runs on a piece main has |
| A DM-session criterion | `WorkerSessionCriteria` | **Extends** it; no stored map |
| A filing `ask` field | filing `questions` | **Replaces** it, one question per filing |

| The debt | |
|---|---|
| **Removes** | Three tools and the `questions` field; `takeTurnWait`'s two-tool race; `asks-a-person-one-way`, rewritten |
| **Adds** | One DM session per asking worker, target and user, which grows ([D3](DECISIONS.md#d3)) |
| **Leaves** | FIX-3259's demo, moved to an ask by whichever merges second |

**Net: down.** Four ways to wait become one tool; one criterion is added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one tool, one card per question,
and a teammate's fact through the DM session. If wrong: a renamed tool that still sends quick facts
through task sessions.

**[The debt](#whats-already-here-and-the-debt), net down:** four ways become one; a DM session per
pair is added. If wrong: a second session per pair nobody prunes.

1. **[D1](DECISIONS.md#d1) · An ask to an agent parks on the wait gate, never on a person's stop.**
   If wrong: agents' asks in the person's Inbox, with nothing wired to answer them.
2. **[D2](DECISIONS.md#d2) · On a task, the host decides how a person's ask waits.** If wrong: a
   model that can't tell why a question sometimes loses its turn.
3. **[D3](DECISIONS.md#d3) · The DM session keeps its history, folded like any worker session.**
   If wrong: a pair's session that grows for months.

**Open: none.** D1 is the one to weigh; it amends the epic.

Improvement · `orchestration`, `workforce` · large · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
