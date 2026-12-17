# FIX-3300 · Decisions

[Spec](SPEC.md) · **Decisions**

Three calls inside the epic's one ask ([D3](../../epics/FIX-3298/DECISIONS.md#d3), ER-2), which is
not reopened. D1 amends the epic's wording.

## The tree

```mermaid
flowchart TD
  I["FIX-3300"] --> D1["D1 · an agent's ask parks on the wait gate"]
  D1 -.->|"rejected"| X1["every ask on ctx.suspendForUser · a user stop in the Inbox"]
  I --> D2["D2 · the host decides how a person's ask waits"]
  D2 -.->|"rejected"| X2["the model or the kind picks · the old choice, renamed"]
  I --> D3["D3 · the DM session keeps its history, folded"]
  D3 -.->|"rejected"| X3["expire or roll it · the pair's history is why it exists"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · An ask to an agent parks on the wait gate, never on a person's stop

| | |
|---|---|
| **Instead of** | The epic's first wording, "`ctx.suspendForUser`, which every ask rides". For an ask with no task, that makes a user stop: the Inbox lists it as the person's question, and the agent's answer is wired to nothing (Greptile, [#6618](https://github.com/fixpoint-labs/flow-state-dev/pull/6618#discussion_r4966673523)) |
| **Because** | Verified on `b28460e0`: `ctx.suspendForUser` suspends with a user reason, which `isUserSuspension` sends to the Inbox. A message's wait parks on the wait gate (`waitOnRequest`, reason `"wait"`, not a user reason), and the answer's delivery resumes it (`wakeHeldWait`). With a task, the task also carries an `external` hold, `actor: "system"`, which the Inbox never lists |
| **Locks in** | Two blocking primitives under one tool: a person's stop for the person, the wait gate for an agent. Both are on `main`; no third answer route (ER-2). Amends the epic's *what stays* and ER-2 ([Epic amendments](../../epics/FIX-3298/DECISIONS.md#decided-in-review)) |

![D1 trade-off: the wait gate, chosen, beside ctx.suspendForUser for every ask; decided by what the Inbox shows](figures/d1-agent-wait-gate.svg)

It comes down to the Inbox: a user stop for an agent shows the person a question that isn't theirs.

<a name="d2"></a>
## D2 · On a task, the host decides how a person's ask waits

| | |
|---|---|
| **Instead of** | The model picking (today's two tools), or the `kind` picking (a question holds, an approval suspends) |
| **Because** | Both make the model choose a mechanism: the failure the epic removes. A host that can hold a suspension (durable execution, as by default) suspends the turn in place, so it resumes with its context; a host that can't ends the turn and holds the task, and the answer starts the next turn with the answer in its brief. Either way the task carries one hold, so the Inbox and the board read the same. The holds' two sources are exactly these two ways (ER-2) |
| **Locks in** | Every `kind` works on every host. A confirm's No keeps its `onNo`. One `ask` per turn; a second in the same step is refused, naming the first |

![D2 trade-off: the host decides, chosen, beside the model or the kind; decided by whether the model chooses a mechanism](figures/d2-host-decides.svg)

It comes down to the model: any choice it makes about mechanism is one it can make wrong.

<a name="d3"></a>
## D3 · The DM session keeps its history, folded like any worker session

| | |
|---|---|
| **Instead of** | A DM session that expires, or rolls over after a set age |
| **Because** | The owner's reason for it is "a history of working together that is useful" ([epic D3](../../epics/FIX-3298/DECISIONS.md#d3)); expiry throws that away. The history window and summary fold (FIX-1613) already bound what a turn reads |
| **Locks in** | One DM session per asking worker, target and user, kept for as long as the user's sessions are. Its retention is the store's, like every worker session. Nothing prunes it |

![D3 trade-off: keep and fold the DM session, chosen, beside expiring it; decided by whether the pair keeps its history](figures/d3-dm-history.svg)

It comes down to the history: the DM session exists to keep it.

**What would change my mind:** plugin testing shows DM sessions whose folds lose what a pair needs, or
whose size costs the store. Then a retention rule is filed against all worker sessions, not this one.

## Decided, not asked

- **The tool:** `ask({ to?, kind?, prompt, title?, into?, deadline? })`. `to` omitted is the person.
  To an agent, `kind` is `question` only; another kind is refused by name. `into` is today's
  `{ session }` target, checked on the session's own record (BP-031).
- **Hold kinds** (ER-2): a person's ask on a task writes `question` or `confirm` (own hold) or the
  suspension's mirror (`approval`, `review`, and `question` when suspended, as `input`). An agent's
  ask on a task writes `external`, `actor: "system"`, released by `{ by: "event", event: "answer", key:
  <message id> }`. FIX-3301 owns the kinds; this writes them through its one hold write.
- **The DM criterion:** one more key on `WorkerSessionCriteria`, the asking worker, listed in
  `CRITERIA_STATE_KEYS` so `workerConversations` leaves the DM session out of a person's list. Its
  name avoids `asker`, which the *Ask* entry's `ask-prose` sweep refuses.
- **The answering turn** gets no tool that files, delegates or asks; its final text is the answer.
  A turn started by a tell gets `tell` only.
- **The time limit:** an ask to an agent always has one, the call's `deadline` or the host's default.
  At it the ask returns `no_answer` and the hold closes. An ask to a person keeps today's rule (the
  call's, else the host's, else none): a person may take a week.
- **The filing field is `ask`**, shaped like the tool's input with no `to`.
- **Glossary:** *Ask* widens to "a blocking question to a person or an agent; never delivering
  work". `ask-mark` and `ask-prose` narrow to the old marks and "asked worker"; the exemptions
  for the two tools go.
- **FIX-3307 seams** (#6614): FIX-3309 calls `ask` with no task; FIX-3311's workgroup session is an
  `into` target; FIX-3168's sessions and the DM session key on `WorkerSessionCriteria`.

## Considered and dropped

| Alternative | Why not |
|---|---|
| `askAgent` beside `ask` | The *Ask* entry's `ask-symbol` sweep refuses it, and a target is not a second tool ([epic D2](../../epics/FIX-3298/DECISIONS.md#d2)) |
| An ask to an agent in a fresh session | Rejected in the epic: a question that needs one is a task |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, one change folded (D1).** Run over the set.
Reuse: every form runs on a piece main has. Prior art: LangGraph's `interrupt`, CrewAI's "ask
question". Other shapes: a routing tool, rejected by the epic. New factors: Greptile's P1 (D1).
Necessity: the epic's centre. Ergonomics: `to` omitted is the person. Concerns: the DM session's
growth (D3).

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. D1 settled Greptile's P1 against the code and
  amended the epic.

**Open: none.**
