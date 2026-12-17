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
  I --> D2["D2 · the host decides how a question waits"]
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
## D2 · The host decides how a `question` waits; the other kinds go where their actions live

| | |
|---|---|
| **Instead of** | The model picking (today's two tools), or the host deciding every kind |
| **Because** | The model picking is the failure the epic removes. For a `question`, a host that can hold a suspension (durable execution, as by default) suspends the turn in place, so it resumes with its context; a host that can't ends the turn and holds the task, and the answer starts the next turn with it in its brief. The other kinds' answers carry actions only one source has (Greptile, #6619, verified on `main`): `approval` and `review` always suspend, since their payloads and actions are the suspension's, and need durable execution as `suspendForUser` does today; `confirm` on a task is always an own hold, since its `onNo` lives there, and with no task it is a suspension `input` whose answer is yes or no. Either way the task carries one hold (ER-2) |
| **Locks in** | A `question` and a `confirm` work on every host; `approval` and `review` are refused by name on a host without durable execution. The model never picks a source. One ask per turn, across both tools, and one `askUser` call holds all of a turn's questions; a second call in the same step is refused, naming the first, by the hold write on the committed row (`askedInTurn`), so `turn-wait.ts` goes |

![D2 trade-off: the host decides for a question and each other kind goes where its actions live, chosen, beside the model or the host deciding every kind; decided by whether the model chooses a mechanism](figures/d2-host-decides.svg)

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

**What would change my mind:** the history has to earn its keep. In plugin testing, read the
transcripts of the first twenty `askSession` answers: if none reads an earlier exchange of the same
pair, the answering turn goes history-less and the DM session is dropped, keeping `into`. If folds
lose what a pair needs, or the sessions' size costs the store, a retention rule is filed against all
worker sessions, not this one.

## Decided, not asked

- **`askUser({ questions: [{ kind, prompt, title?, data? }, …], deadline? })`.** One call carries
  every question the turn has, as filing `questions` and the task holds (an array) do on main: each
  question is its own hold and Inbox entry, and the turn resumes once all are answered. `kind` is
  `question`, `confirm`, `approval` or `review`. Several `question` and `confirm` entries mix
  freely. An `approval` or `review` is one suspension, so it comes alone, and a call that mixes one
  with other questions is refused by name. Its deadline rule is today's (the call's, else the
  host's, else none): a person may take a week. No `to`, no `into`. The filing `askUser` field takes
  the same list.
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
- **The filing field is `askUser`**, named for the tool whose input it takes: the *Ask* entry's
  `ask-mark` sweep refuses a task's `ask` field (`\bask\??:`), and the field passes it unamended.
  Its schema is `askUser`'s input schema, defined once in orchestration and referenced by the tool
  and the field, so the two can't drift.
- **The answer finds its gate the way it does today.** `askSession` writes its question as a
  message-log row with `deadlineAt`; the answering turn's final text is written as a row with
  `inReplyTo` set to it, and `wakeHeldWait` resumes the gate through `answeredBy` and `waitGate`,
  unchanged. FIX-3299 keeps those fields and removes only the model-facing request, so neither PR
  passes alone with the wake unwired.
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
| Two issues, `askUser` and `askSession` | They share the glossary entry and the goal check; two PRs give the same independent merge |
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
