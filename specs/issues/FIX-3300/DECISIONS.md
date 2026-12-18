# FIX-3300 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls inside the epic's one ask ([D3](../../epics/FIX-3298/DECISIONS.md#d3), ER-2). The split
into `askUser` and `askSession` is the owner's, 2026-12-17, and is not reopened. D1 amends the
epic's wording. The three kinds in D2 and the slimmed turn guard are the owner's, from his review
of #6619. The message board an `askSession` lands on is [FIX-3318](../FIX-3318/SPEC.md)'s.

## The tree

```mermaid
flowchart TD
  I["FIX-3300"] --> D1["D1 · askSession parks on the wait gate"]
  D1 -.->|"rejected"| X1["every ask on ctx.suspendForUser · a user stop in the Inbox"]
  I --> D2["D2 · three kinds · the host decides how a question or an approval waits"]
  D2 -.->|"rejected"| X2["the model picks · four kinds with hidden mechanisms"]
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
  closes. It lands on the pair's message board, or the one `into` names ([FIX-3318](../FIX-3318/DECISIONS.md#d1)). One from a turn answering an `askSession` is refused by name, so no chain or cycle forms.
- **Hold kinds** (ER-2): `askUser` on a task writes `question` or `approval` (own hold; `approval`
  is today's `confirm`, renamed here with `onNo` → `onReject`) or the suspension's mirror
  (`approval`, `review`, and `question` when suspended, as `input`). `askSession`
  on a task writes `external`, `actor: "system"`, released by `{ by: "event", event: "answer", key:
  <message id> }`, `due` at the limit. FIX-3301 owns the kinds; this writes them through its one
  hold write.
- **The answering turn** gets no tool that files, delegates or asks; its final text is the answer.
  A turn a tell starts is FIX-3318's.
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
  FIX-3318's N-member message boards, reached by `into` a session carrying one.

## Considered and dropped

| Alternative | Why not |
|---|---|
| One `ask` whose target picks a person or a worker | The epic's D2 argument against a mode; the owner chose two tools |
| Two issues, `askUser` and `askSession` | They share the glossary entry and the goal check; two PRs give the same independent merge |
| `consult` for the worker's tool | `consultSessionHistory` already means reading a conversation without waking it, and ask beside consult reads as two unrelated verbs (owner) |
| A question to a worker in a fresh session | Rejected in the epic: a question that needs one is a task |
| Deleting `turn-wait.ts` for the row's `askedInTurn` | A turn with no task has no row, and the two tools can race in one step (owner) |
| A flat question list refused at run time | The schema can say it (owner, D2) |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, one change folded (D1).** Run over the set.
Reuse: every form runs on a piece main has. Prior art: LangGraph's `interrupt`, CrewAI's "ask
question". Other shapes: one tool with a target, rejected by the owner. New factors: Greptile's P1
(D1). Necessity: the epic's centre. Ergonomics: the target is in the tool's name. Concerns: the issue's size, met by two PRs.

## Changed in the build

What the `askUser` PR (the first of two) found that the spec didn't say, recorded so none of it is
off-spec silently. The `askSession` half follows in the second PR.

- **A task turn's questions always hold the task, on every host.** D2 had a `question` stop the turn
  in place where the host can hold a stop. A run parks on one stop at a time, so a batch of
  questions can't be one stop, and a single question taking another path than two would make the
  turn's ending depend on how many it asked. So questions on a task are the task's own holds, as the
  goal's signal already says ("a task's own hold reaches the task's next turn"). An `approval`
  follows D2 as written: a stop in place on a durable host, the task's own hold elsewhere.
- **With no task, a batch is one stop per question, in order.** Each is its own Inbox entry; the
  next opens once the last is answered, and the tool returns every answer.
- **`data` rides only on a review.** A question or an approval on a task is an own hold, which has
  no field a person reads `data` from, and the Inbox draws a hold from its prompt and title; so the
  two take none rather than dropping it unseen.
- **A review at filing is refused by name** (`review_needs_a_turn`): a filing has no turn to stop,
  and an own hold has no `review` kind. The filing field still takes the tool's one schema.
- **`onReject` on a stop is applied by the tool on a real No**, cancelling from the turn that holds
  the claim; on an own hold `updateTask`'s answer applies it, as `confirm`'s `onNo` was. A
  deadline's No is nobody's answer, so it cancels nothing.
- **The turn guard gives the wait back once a stop is answered**, so a turn with no task may ask
  again after the answer; a question that holds the task keeps it (the turn is over). Keyed by the
  request, as decided, with `askedInTurn` read for a replay. Its refusal keeps the name
  `one_wait_per_turn`, and the other new refusals avoid ask-built words, since the *Ask* entry now
  admits exactly `askUser` and `askSession`: the factory is `createUserQuestionTool`, on
  orchestration's `/internal` entry (only Workforce composes it).
- **The collection's filing field stays `TaskInit.questions`.** Only the model's field became
  `askUser`; the board's own server-side filing (`holdsFiling`, the harness manager, the board's
  tests) still writes `questions`. The epic's closure lists "filing `questions`" among the names
  gone from `packages/*/src`: renaming the collection's field is mechanical and is left to the
  `askSession` PR or the closure, whichever the owner prefers.
- **`asks-a-person-one-way` is removed, not rewritten.** Its scripted legs drove the two removed
  tools; their board behaviours are pinned by unit tests (`settles-when-its-work-is-over`,
  `questions-tools`, `follow-up-and-question-tools`, `task-board-waiting-on-a-user-report`). The
  real-model check is `one-ask-to-a-person-or-a-session`.
- **The goal's control is a scratch patch**, `GOAL_CONTROL=no-ask-user`: no turn is offered
  `askUser` and a filing drops its field, the two surfaces this change adds, so no built checkout of
  `main` is needed. The `askSession` control (`session-on-user-stop`) lands with its PR.
- **Left for the `askSession` PR:** `wait-for-reply.ts` (still with no caller), the two red Shift
  Manager goals FIX-3299 named (`workers-message-each-other` legs 10, 10b and 10c, and
  `workers-talk-together` scenes *ac* and *ed*, which wait on a tell's reply), and the blocking
  half's end-to-end tests FIX-3299 owes back. All three are a message's wait, which is
  `askSession`'s.

### The `askSession` PR (the second of two)

- **On a task, `askSession` writes no `external` hold.** An external hold ends the turn: it drops
  the lease, makes the row unclaimable, keeps the waiting turn from settling, and owes a new turn
  when it closes. The asking turn parks in place on the wait gate and goes on with the answer, as
  `getTask`'s wait does from a task turn, so the hold would have stranded the turn it belongs to.
  The time limit bounds the park.
- **The answer reaches the gate when the answering request ends.** The answering turn's final text
  is the board row FIX-3318 writes; for a question its sender waits on, that row claims the question
  (`answeredBy`) even when the turn also told the board, and the gate, bound to that request, reads
  it once the request ends. `wakeHeldWait` stays for an answer dispatched into the waiting session,
  which a board answer never is.
- **`into` names a session on a board that is `to`'s.** A session on no board is refused
  (`not_on_a_board`), so a question can't reach a long session that way; another worker's session is
  refused (`not_that_worker`).
- **The refusals' names avoid ask-built words:** `answering_turn` (from a turn on a board, where the
  tool isn't offered either), `one_wait_per_turn` (shared with `askUser`, whose text now says "already
  waits on an answer"). The tool's name is the pinned `SESSION_QUESTION_TOOL`, and the factory
  `defineSessionQuestionTool`. The tool rides `tell`'s mixin, so every flow that offers `tell` offers it.
- **Not offered where the host can't hold a wait** (`canHoldWait`: durable execution, a sweeper,
  kept wakes), the same check the call's `wait_unavailable` refusal makes, as `askUser` isn't offered
  off a task turn where no stop can happen.
- **The turns `tell` refuses refuse it too.** A board's `refuses` (an inferred turn in `observe`
  mode) reaches `askSession` as well as `tell`: a question carries what it asks to another worker as a
  message does.
- **A question to the worker that filed this session's work goes on the pair's board**, not into the
  filing conversation where a `tell` lands, so the answering turn claims it. The turn's wait is given
  back in a `finally`, so a call that throws leaves the turn free to ask again.
- **Known limit: an answer the budget refuses leaves the asker waiting to its deadline.** The
  answering turn's final text pays its place like any board answer (FIX-3318); refused by the budget,
  the per-turn limit or a paused chain, it writes nothing, and the asker gets `no_answer` at the
  deadline rather than at once. No code: the deadline bounds it.
- **The answering turn has no `tell` either.** Its final text is its one output; a `tell` besides it started another exchange (Shift Manager's `a:one-place` caught Researcher telling the asker as well as answering).
- **Its results are `answered` (with `answer`) and `no_answer`.** A late answer stays on the board
  for the next turn there. The sent line keeps the shape a waited message had (`wait.status`), so apps
  draw it unchanged.
- **Teammates' chief of staff uses `askSession` only when the user asks for a question to be put to a
  teammate.** The tool's text sends a fact, a lookup or a draft to a task. Without both, a quick-fact
  tool would pull FIX-3299's facts off the board, whose check grades each as one task and no message.
- **Shift Manager's goals:** `workers-message-each-other` legs 10 and 10c and `workers-talk-together`
  scene *ac* are rebuilt on `askSession`. Leg 10b, `10:task-call`, and scene *ed*'s parked call
  (`e:heard-while-calling`, `e:kept-once`) are removed with their controls: each held a waited
  message behind the recipient's stop for the person, and a question now lands in the recipient's
  session on the board, which never stops for a person; `askSession` names no task. The time limit
  and `no_answer` are pinned in `packages/workforce/test/worker-reply-wait.test.ts`, which also
  carries the blocking half's end-to-end tests FIX-3299 owed back.
- **The goal's `askSession` control is a scratch patch,** `GOAL_CONTROL=session-on-user-stop`, as
  the spec named it.
- **The collection's filing field stays `TaskInit.questions`,** left to the closure (FIX-3317).

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. D1 settled Greptile's P1 against the code and
  amended the epic. The owner then split the one ask into `askUser` and `askSession`.
- **Owner's review of #6619 (2026-12-17).** One `askUser` call carries several questions. Message
  boards replace the DM session, named so by the owner; three kinds with `onReject` and the batching union (D2);
  `turn-wait.ts` stays, slimmed.

- **Message boards split out (2026-12-17)** into [FIX-3318](../FIX-3318/SPEC.md), on the owner's
  question; this issue's D3 and its message-board bullets moved there, and tell's landing with them.

**Open: none.**
