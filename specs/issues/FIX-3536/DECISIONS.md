# FIX-3536 · Decisions

[Spec](SPEC.md) · **Decisions**

The epic settled one shared flow for every type, a small board per person, one session per item and
person, and a number that goes up at each start
([its Decisions 3, 4, 6 and 10](../../epics/FIX-3435/DECISIONS.md)).

## The tree

```mermaid
flowchart TD
  I["FIX-3536"] --> D1["D1 · a question waits on the item"]
  D1 -.->|"rejected"| X1["stop the turn until you answer<br/>a merge would wait behind your answer"]
  I --> D2["D2 · a new task after 20 messages"]
  D2 -.->|"rejected"| X2["lift the task's limit<br/>for every task, or for one odd board"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A question waits on the item, and the orchestrator keeps listening

| | |
|---|---|
| **Instead of** | Stopping the turn until you answer, as the Workstream Kit does and `askUser` does for a task |
| **Because** | A stopped turn holds its conversation. A merge or a cancel would queue behind your answer, and a takeover would leave the question with a run that's gone. On the item, whoever runs it next still has it |
| **Locks in** | *Ask* means nothing new starts until you answer, and never that it stops hearing. Each question has a number, and an answer to an older one is refused. Only the person the item is for can answer |

![Where an orchestrator's question waits: on the item, chosen, beside inside its stopped turn. Decides it: a merge that arrives before the answer. Price: the question can go out of date](figures/d1-question.svg)

It comes down to a merge that arrives first: the item closes at once, and the question goes with it.

**What would change my mind:** answers often landing on questions that had changed.

<a name="d2"></a>
## D2 · After 20 messages a task ends, and the next one carries on in the same conversation

| | |
|---|---|
| **Instead of** | Lifting the limit of 20 messages for orchestrators' tasks |
| **Because** | The limit protects every task, and each later turn reads all the messages before it. An item can hear hundreds of events. Its place is on the item, so a new task loses nothing |
| **Locks in** | One item can have several orchestrator tasks over its life, never two open at once. They share one conversation and one start |

![What happens when an orchestrator's task is full: it ends and the next one carries on, chosen, beside lifting the limit. Decides it: what a busy item costs as it goes on. Price: finished tasks add up](figures/d2-twenty.svg)

It comes down to what a busy item costs as it goes on. [FIX-3539](../FIX-3539/SPEC.md) shows only the current one.

**What would change my mind:** a finished task reading as a finished item.

## Decided, not asked

**Running**

- **Work reaches it through the item's listening session,** which files the task, wakes it or cancels it. So
  the orchestrator's session is that session's child, and the same one every time. Handing a task straight to
  a session with a reserved id is refused by the engine ([proof](poc/one-session/README.md)).
- **A start writes the holder and the number first,** then files the task. If filing fails, the next event or
  Start files it, since the item says it's held and no task is open.
- **The task has no parent,** so the coding task never waits for its orchestrator to finish.
- **A takeover cleans up.** A refused write ends that run's task, and the old listener stops following. A start
  replaces an open task that carries an older number, so you can take an item back.
- **One turn at a time.** What arrives meanwhile is read by the next turn.
- **Cancelling or failing lets go of the item.** A failure says why on the item. It never runs again by itself.
- **The step that runs is chosen by the item's own milestone,** read fresh at each turn, so a crash repeats at
  most one act. An act that posts or files has to be safe to repeat.
- **`accept` runs first in every turn.** With nobody holding the item, the flow runs it, as today.

**Verdicts**

- **Three answers from a judge:** *met*, *not yet*, *can't be met*. The last one asks you here, and lets Issue
  change its criteria in FIX-3537. A judge can't ask you by itself any more. Running out of rounds can.
- **Out of rounds with *move on*** is written on the item with what was still open. It never reads as a pass.
- **If a judge or an `afterRounds` block fails,** you're asked, with the reason.

**Filing a hired worker's task**

- **The lead's own conversation files it,** and tells the item what came of it: filed, or refused and why. Today
  the caller only learns that the request was sent.
- **The tasks say what's filed,** and the plan keeps no copy of their state. A line that was never filed gets one. Filing looks
  first for a task with the same item and line, one request at a time, so sending it again files nothing twice.
  The item saves two things about a line: where its task is, or that it was refused and why. A refused line isn't
  filed again until the plan changes or you start the item again.
- **Messaging and cancelling** go the same way, to the task for that line.
- **Its ending is a line in the lead's conversation** and a turn for the item. The lead's model isn't called.
- **An ending nobody hears** is caught the next time anything wakes the item or somebody opens its page. Both
  read the tasks again.
- **Deleting a conversation deletes its tasks.** Since the item knows where each task was, a missing one reads as
  lost, and never as not filed yet. You're asked whether to file it again.

**Talking**

- **Your message is a turn of its own.** One generator per type reads it, with the base instructions, then the
  type's, then the item. It's the only model call the shared flow makes.
- **A type's tools bring their own storage.** Each type gets its own copy of that generator, and the flow picks
  one, as it picks an act. Storage declared on a block already reaches the flow that way, so nothing collects it. It works for a plain
  list of tools, and not for a function that returns one, which is refused at startup.
- **Base tools:** the four item tools, limited to its own item and those right under it, then file a task,
  message one, go to a milestone, and ask you.
- **Writing when nobody runs the item** answers that it isn't running, with a way to start it.
- **Messaging another orchestrator** goes to that item's listening session, as a request. With nobody there, it
  goes to the chief of staff, as one teammate's message to another.

<a name="the-move"></a>
**The move**

| The old package's | Becomes |
|---|---|
| `workstreams`, the kit, and `WORKSTREAM_FLOW` | The work-items kit, and its `orchestrator` flow |
| `defineWorkstream`, and the schemas for an act, a judge and an event | `defineWorkItemType`, and the same schemas beside it |
| `openWorkstream`, `workstreamDispatchKey` | `openWorkItem`, and an item's type and key |
| `workstreamProgress` with its key, pattern and history | The item itself |
| `rollupWorkstreams`, `QUIET_AFTER_MS` | Nothing. [FIX-3539](../FIX-3539/SPEC.md)'s list takes over |


- **The old kit's saved entries are left unread.** The released app never turned it on.
- **Nothing forwards the old names.** The package was never published.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Run it in the listening session | That session belongs to another flow, and your conversation would share it with every event |
| A task for each event | A cancel would have to find them all, and two could run at once |
| Keep it alive with a timer | A timer costs a turn each time, and every event already arrives through one door |

## Settled

- **One session per item and person can run, wait with nothing held open, wake, be cancelled and start
  again**, **CONFIRMED** by [`poc/one-session`](poc/one-session/README.md).
- **A run whose item was taken over can't write**, **CONFIRMED**, same proof. Without the number, its write lands.
- **25 events all run, past a task's limit of 20**, **CONFIRMED**, same proof.

## Analysis

A fresh-eyes review, once over all five phase 2 specs together: 2027-01-01, against main `90334df9e`.
It read the code and ran only FIX-3536's proof, which passed. **Sound, after three corrections made here.**

| Objective | Verdict |
|---|---|
| Reuse | The task board, its limits and the old kit's loop. Filing extends what a schedule uses |
| Prior art | Not searched on the web. The comparison is the Workstream Kit this replaces |
| Other shapes | Running it in the listening session, dropped above |
| New factors | The proof shows every task for an item has to come through one session, so the listening session now matters more |
| Necessity | The plan step, a *not yet* on the finished work, and filing a hired worker's task had no owner. They're here |
| Ergonomics | A type stays one object, and only `accept` is required |
| Concerns | Nothing cleaned up after a takeover, so you couldn't take an item back. Both are decided above, and are in signal *e* |

**Open: none.**
