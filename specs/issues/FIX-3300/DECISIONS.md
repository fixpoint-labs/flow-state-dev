# FIX-3300 · Decisions

[Spec](SPEC.md) · **Decisions**

Three calls inside the epic's one ask ([D3](../../epics/FIX-3298/DECISIONS.md#d3), ER-2). The split
into `askUser` and `askSession` is the owner's, 2026-12-17, and is not reopened. D1 amends the
epic's wording.

## The tree

```mermaid
flowchart TD
  I["FIX-3300"] --> D1["D1 · askSession parks on the wait gate"]
  D1 -.->|"rejected"| X1["every ask on ctx.suspendForUser · a user stop in the Inbox"]
  I --> D2["D2 · the host decides how askUser waits"]
  D2 -.->|"rejected"| X2["the model or the kind picks · the old choice, renamed"]
  I --> D3["D3 · the DM session keeps its history, folded"]
  D3 -.->|"rejected"| X3["expire or roll it · the pair's history is why it exists"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · `askSession` parks on the wait gate, never on a person's stop

| | |
|---|---|
| **Instead of** | The epic's first wording, "`ctx.suspendForUser`, which every ask rides". For a question to a worker with no task, that makes a user stop: the Inbox lists it as the person's question, and the worker's answer is wired to nothing (Greptile, [#6618](https://github.com/fixpoint-labs/flow-state-dev/pull/6618#discussion_r4966673523)) |
| **Because** | Verified on `b28460e0`: `ctx.suspendForUser` suspends with a user reason, which `isUserSuspension` sends to the Inbox. A message's wait parks on the wait gate (`waitOnRequest`, reason `"wait"`, not a user reason), and the answer's delivery resumes it (`wakeHeldWait`). With a task, the task also carries an `external` hold, `actor: "system"`, which the Inbox never lists |
| **Locks in** | Two blocking primitives, one per tool: a person's stop under `askUser`, the wait gate under `askSession`. Both are on `main`; no third answer route (ER-2). Amends the epic's *what stays* and ER-2 |

![D1 trade-off: the wait gate for askSession, chosen, beside ctx.suspendForUser for every ask; decided by what the Inbox shows](figures/d1-agent-wait-gate.svg)

It comes down to the Inbox: a user stop for a worker's question shows the person one that isn't theirs.

<a name="d2"></a>
## D2 · On a task, the host decides how `askUser` waits

| | |
|---|---|
| **Instead of** | The model picking (today's two tools), or the `kind` picking (a question holds, an approval suspends) |
| **Because** | Both make the model choose a mechanism: the failure the epic removes. A host that can hold a suspension (durable execution, as by default) suspends the turn in place, so it resumes with its context; a host that can't ends the turn and holds the task, and the answer starts the next turn with the answer in its brief. Either way the task carries one hold, so the Inbox and the board read the same. The holds' two sources are exactly these two ways (ER-2) |
| **Locks in** | Every `kind` works on every host. A confirm's No keeps its `onNo`. One ask per turn, across both tools; a second in the same step is refused, naming the first |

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

- **`askUser({ kind, prompt, title?, deadline?, data? })`.** `kind` is `question`, `confirm`,
  `approval` or `review`. Its deadline rule is today's (the call's, else the host's, else none): a
  person may take a week. No `to`, no `into`.
- **`askSession({ to, prompt, into?, deadline? })`.** `to` is a worker on the roster; `into` is
  today's `{ session }` target, checked on the session's own record (BP-031). It always has a time
  limit, the call's `deadline` or the host's default; at it the call returns `no_answer` and any hold
  closes. One from a turn answering an `askSession` is refused by name, so no chain or cycle forms.
- **Hold kinds** (ER-2): `askUser` on a task writes `question` or `confirm` (own hold) or the
  suspension's mirror (`approval`, `review`, and `question` when suspended, as `input`). `askSession`
  on a task writes `external`, `actor: "system"`, released by `{ by: "event", event: "answer", key:
  <message id> }`, `due` at the limit. FIX-3301 owns the kinds; this writes them through its one
  hold write.
- **The DM criterion:** one more key on `WorkerSessionCriteria`, the asking worker, listed in
  `CRITERIA_STATE_KEYS` so `workerConversations` leaves the DM session out of a person's list.
- **The answering turn** gets no tool that files, delegates or asks; its final text is the answer.
  A turn started by a tell gets `tell` only.
- **The filing field is `ask`**, shaped like `askUser`'s input.
- **Glossary:** *Ask* becomes the umbrella, "a blocking question: `askUser` to a person, `askSession`
  to a worker's session; never delivering work". Its `ask-symbol` sweep refuses `ask[A-Z]\w*`; this
  PR admits exactly `askUser` and `askSession`, as identifiers and tool names, and still refuses every
  other ask-built identifier. The exemptions for the two old tools go; `ask-prose` keeps refusing
  "asked worker", and its key names avoid `asker`.
- **FIX-3307 seams** (#6614): FIX-3309 calls `askUser` with no task; FIX-3311's workgroup session is
  an `into` target; FIX-3168's sessions and the DM session key on `WorkerSessionCriteria`.

## Considered and dropped

| Alternative | Why not |
|---|---|
| One `ask` whose target picks a person or a worker | The epic's D2 argument against a mode; the owner chose two tools |
| `consult` for the worker's tool | `consultSessionHistory` already means reading a conversation without waking it, and ask beside consult reads as two unrelated verbs (owner) |
| A question to a worker in a fresh session | Rejected in the epic: a question that needs one is a task |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, one change folded (D1).** Run over the set.
Reuse: every form runs on a piece main has. Prior art: LangGraph's `interrupt`, CrewAI's "ask
question". Other shapes: one tool with a target, rejected by the owner. New factors: Greptile's P1
(D1). Necessity: the epic's centre. Ergonomics: the target is in the tool's name. Concerns: the DM
session's growth (D3); the issue's size, met by two PRs.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. D1 settled Greptile's P1 against the code and
  amended the epic. The owner then split the one ask into `askUser` and `askSession`.

**Open: none.**
