# FIX-3300 · Decisions

[Spec](SPEC.md) · **Decisions**

Three calls inside the epic's one ask ([D3](../../epics/FIX-3298/DECISIONS.md#d3), ER-2). The split
into `askUser` and `askSession` is the owner's, 2026-12-17, and is not reopened. D1 amends the
epic's wording. D3, the three kinds in D2 and the slimmed turn guard are the owner's, from his review
of #6619.

## The tree

```mermaid
flowchart TD
  I["FIX-3300"] --> D1["D1 · askSession parks on the wait gate"]
  D1 -.->|"rejected"| X1["every ask on ctx.suspendForUser · a user stop in the Inbox"]
  I --> D2["D2 · three kinds · the host decides how a question or an approval waits"]
  D2 -.->|"rejected"| X2["the model picks · four kinds with hidden mechanisms"]
  I --> D3["D3 · one two-member message board per pair, read from each side"]
  D3 -.->|"rejected"| X3["a session per asker and target · two half-duplex histories"]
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
## D2 · Three kinds; the host decides how a `question` or an `approval` waits, and a `review` always suspends

| | |
|---|---|
| **Instead of** | The model picking (today's two tools); or four kinds, where `confirm` holds the task only because its `onNo` lives on the own hold, and a mix the call accepts is refused at run time |
| **Because** | The owner, on #6619: "Collapse `confirm` into `approval` (giving `approval` optional `onReject`, defaulting to `"cancel"` on a task, and applying `onReject` in the answer handler rather than tying it to own-holds)", and "Enforce the batching rule in the schema". With `onReject` in the answer handler, an approval no longer needs one source: a host that can hold a suspension (durable execution, as by default) suspends the turn in place, so it resumes with its context; a host that can't ends the turn and holds the task, and the answer starts the next turn. The same holds for a `question`. A `review` carries the suspension's payload and actions, so it always suspends and needs durable execution, as `suspendForUser` does today. Either way the task carries one hold (ER-2) |
| **Locks in** | `question`, `approval`, `review`. A `question` and an `approval` work on every host; a `review` is refused by name on a host without durable execution. The model never picks a source. `onReject` is `"cancel"` or `"continue"`, `"cancel"` by default on a task; with no task there is nothing to cancel, so an `onReject` there is refused by name. The batching rule is in the schema ([decided](#decided-not-asked)) |

![D2 trade-off: three kinds, with the host deciding how a question or an approval waits and a review always suspending, chosen, beside the model picking or four kinds with hidden mechanisms; decided by whether the model chooses a mechanism](figures/d2-host-decides.svg)

It comes down to the model: any choice it makes about mechanism is one it can make wrong.

<a name="d3"></a>
## D3 · Two workers share one message board, each reading it from its own side (owner)

| | |
|---|---|
| **Instead of** | The spec set's first form: a DM session per asking worker, target and user, keyed as one more worker-session criterion |
| **Because** | The owner, on #6619: keying it that way "creates two separate half-duplex sessions per pair: `A → B` lands in `(worker: B, askingWorker: A)`, while `B → A` lands in `(worker: A, askingWorker: B)`. Neither side sees the other direction's history, so it isn't a real shared DM and becomes throwaway work once Workgroups (FIX-3311) land." A session belongs to one worker, so a history both read has to live outside both: a user-scoped record of attributed messages, which a workgroup is too, with more parties |
| **Locks in** | A `messageBoards` collection, user-scoped: each record holds messages with `sender`, content and time. With no `into`, `askSession` and `tell` use the pair's two-member message board, its id derived from the sorted pair, created on first use. With `into` a session whose state carries a `messageBoardId` (an N-member board, a workgroup's), they append to that one. A turn on a message board reads its history from the record by perspective (its own messages as `assistant`, everyone else's as `user`, named) and appends its final outward message. Its own session keeps tool calls, reasoning, streaming and wait-gate state, private. Retention moves to the conversation: the record is kept as the user's sessions are; what a turn reads is a window of its latest messages |

![D3 trade-off: one two-member message board per pair, read from each side, chosen, beside a session per asker and target; decided by whether both directions share one history; the price is a second read path for a turn's history](figures/d3-message-board.svg)

It comes down to the two directions: a session per asker splits them; one record holds both.

**What would change my mind:** the history has to earn its keep. In plugin testing, read the
transcripts of the first twenty `askSession` answers: if none reads an earlier exchange, a turn on a
message board reads none, and the record stays only for workgroups. If the window loses what a pair
needs, a summary fold over the record is filed.

## Decided, not asked

- **`askUser({ questions, deadline? })`, batched in the schema** (owner). `questions` is a union:
  one or more `{ kind: "question", prompt, title?, data? }`, or a one-item list holding `{ kind:
  "approval", prompt, title?, data?, onReject? }` or `{ kind: "review", prompt, title?, data }`. The
  union sits under `questions`, not at the input's root, because a tool's input must be an object
  for the model's function call. Each question is its own hold and Inbox entry, and the turn resumes
  once all are answered. Its deadline rule is today's (the call's, else the host's, else none): a
  person may take a week. No `to`, no `into`. The filing `askUser` field takes the same union.
- **`askSession({ to, prompt, into?, deadline? })`.** `to` is a worker on the roster; `into` is
  today's `{ session }` target, checked on the session's own record (BP-031). It always has a time
  limit, the call's `deadline` or the host's default; at it the call returns `no_answer` and any hold
  closes. It lands on the pair's message board, or the one `into` names ([D3](#d3)). One from a turn answering an `askSession` is refused by name, so no chain or cycle forms.
- **Hold kinds** (ER-2): `askUser` on a task writes `question` or `approval` (own hold; `approval`
  is today's `confirm`, renamed here with `onNo` → `onReject`) or the suspension's mirror
  (`approval`, `review`, and `question` when suspended, as `input`). `askSession`
  on a task writes `external`, `actor: "system"`, released by `{ by: "event", event: "answer", key:
  <message id> }`, `due` at the limit. FIX-3301 owns the kinds; this writes them through its one
  hold write.
- **A worker's session on a message board** is keyed by one more key on `WorkerSessionCriteria`, the
  board's id, listed in `CRITERIA_STATE_KEYS` so `workerConversations` leaves it out of a
  person's list. The answering turn runs there; its history comes from the record, not the session.
- **Named a message board** (owner, 2026-12-17): "Boards are resources. Boards track things. So the
  concept of Board doesn't need to be owned by tasks. It would mean though that we always say
  taskBoard or messageBoard not just board." Collection `messageBoards`, state key
  `messageBoardId`. Not `MessageChannel`, which collides with the DOM's global `MessageChannel`; not
  *thread*, which the glossary guards and which already names a routine's `internal:<topic>` thread;
  not *shared conversation*, which collides with a person's *worker conversation*
  (`workerConversations`).
- **Glossary, this PR:** coins *Message board* (a user-scoped record of attributed messages between
  workers, two members for a pair, N for a workgroup; read by each member from its own side). Makes
  *Board* a generic word: a resource that tracks things, of two kinds, task board and message
  board; a public name or doc always qualifies it (`taskBoard`, `messageBoard`), never a bare
  "board". FIX-3303 renames the bare-board public names on `main` (see its spec) and adds the sweep.
- **The answering turn** gets no tool that files, delegates or asks; its final text is the answer.
  A turn started by a tell gets `tell` and keeps its flow's `uses`, so memory's tools and capture
  (as the app composes them) can keep what it learned (owner); it gets no tool that files,
  delegates or asks.
- **One ask per turn: `turn-wait.ts` stays, slimmed** (owner, reversing the second look's
  "delete"). Its per-request map is keyed by `ctx.request.identity.id`, so a turn with no task is
  covered, and it guards `askUser` and `askSession`, which a model can call side by side in one
  step. `askedInTurn` stays on the task row, for a resume in another process.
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
- **FIX-3307 seams** (#6614): FIX-3309 calls `askUser` with no task; FIX-3311's workgroups are
  N-member message boards, reached by `into` a session carrying one; FIX-3168's
  sessions and a worker's session on a message board key on `WorkerSessionCriteria`.

## Considered and dropped

| Alternative | Why not |
|---|---|
| One `ask` whose target picks a person or a worker | The epic's D2 argument against a mode; the owner chose two tools |
| Two issues, `askUser` and `askSession` | They share the glossary entry and the goal check; two PRs give the same independent merge |
| `consult` for the worker's tool | `consultSessionHistory` already means reading a conversation without waking it, and ask beside consult reads as two unrelated verbs (owner) |
| A question to a worker in a fresh session | Rejected in the epic: a question that needs one is a task |
| A DM session per asking worker and target | Two half-duplex histories per pair, thrown away when workgroups land (owner, D3) |
| Deleting `turn-wait.ts` for the row's `askedInTurn` | A turn with no task has no row, and the two tools can race in one step (owner) |
| A flat question list refused at run time | The schema can say it (owner, D2) |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, one change folded (D1).** Run over the set.
Reuse: every form runs on a piece main has. Prior art: LangGraph's `interrupt`, CrewAI's "ask
question". Other shapes: one tool with a target, rejected by the owner. New factors: Greptile's P1
(D1). Necessity: the epic's centre. Ergonomics: the target is in the tool's name. Concerns: the message
board's growth (D3); the issue's size, met by two PRs.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. D1 settled Greptile's P1 against the code and
  amended the epic. The owner then split the one ask into `askUser` and `askSession`.
- **Owner's review of #6619 (2026-12-17).** One `askUser` call carries several questions. Message
  boards replace the DM session (D3), named so by the owner; three kinds with `onReject` and the batching union (D2);
  `turn-wait.ts` stays, slimmed.

**Open: none.**
