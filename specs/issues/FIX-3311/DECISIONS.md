# FIX-3311 · Decisions

[Spec](SPEC.md) · **Decisions**

The issue's open question, answered, and who makes a workgroup. FIX-3318 and FIX-3300 fixed the
board and `into` (epic seams: workgroup sessions).

```mermaid
flowchart TD
  I["FIX-3311"] --> D1["D1 · askSession inside a workgroup"]
  D1 -.->|"a task row for a one-line answer"| X1["always a task"]
  I --> D2["D2 · a workstream opens it · fixed at open"]
  D2 -.->|"membership to govern"| X2["a noun of its own · members added later"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Between members, `askSession` into the member's workgroup session is right; long work is still a task

| | |
|---|---|
| **Instead of** | Every request between members as a task |
| **Because** | The owner's worry was asks landing in long sessions: "asks might be appropriate, but if they are then it requires some sort of workgroup concept". FIX-3318's board makes the answer land where every member reads it, scoped to the work. A task for a one-line answer costs a row, a lease and a settle, and its answer sits in one task session. Work that runs long, or that a person must see, still has a task's holds and status |
| **Locks in** | Inside a workgroup, `askSession` goes `into` the asked member's workgroup session and is answered on the board. A turn in a workgroup session may ask unless it is answering a waited question, so no wait chains; on a pair's board nothing changes. A task for a member goes there by a `target` naming the workgroup. Outside one, nothing changes |

![D1 trade-off: askSession inside a workgroup, chosen, beside always a task; decided by where the answer lands; the price is that a quick answer has no task status](figures/d1-asksession-ok.svg)

It comes down to where the answer lands: on the board, every member reads it.

**What would change my mind:** asks in workgroups running long enough to need a task's holds
and deadlines. Then they become tasks by default.

<a name="d2"></a>
## D2 · A workstream opens it, naming the owner's workers, fixed at open; one per workstream

| | |
|---|---|
| **Instead of** | A workgroup as a noun of its own, with members added and removed later |
| **Because** | The epic's case is a workstream's members, and a workstream already has an owner and a life. Its session id gives the board a stable id, so a repeat open reaches the same board, with no key to own. Fixed membership needs no rule for who may add whom. Members are the owner's workers only, as sessions reach each other within one owner (FIX-2941) |
| **Locks in** | One workgroup per workstream, its board id from the workstream's session. Its members are fixed when it opens; a member who joins later is a new workgroup. It ends when its workstream ends; its board and rows stay as the log keeps them |

![D2 trade-off: a workstream opens it with members fixed at open, chosen, beside a noun of its own with members added later; decided by who governs membership; the price is a new workgroup for a new member](figures/d2-opened-by-workstream.svg)

It comes down to membership: fixed at open, nobody governs it.

**What would change my mind:** a workgroup that must outlive its workstream, or take a member
mid-run.

## Decided, not asked

- **`openWorkgroup` is a block**, so an act composes it in a sequencer, never a handler calling it
  (BP-011).
- **Inside a workgroup session, a tell or `askSession` to another member by id goes on the
  workgroup's board**, not the pair's. Outside one, a pair's board, as FIX-3318 has it.
- **A workgroup starts with a task**, filed by the act for one member with `target` naming the
  workgroup; the filing resolves that member's workgroup session, server-side. No one posts on the board who isn't a member, so no `system` sender is added.
- **The worker sessions view lists no workgroup session**, as it lists no board session (FIX-3318).
- **A member who isn't a worker of the owner is refused by name**, at open.
- **Names:** *Workgroup* coined in the glossary here; never `workGroupId` in a contract (ER-9).

## Considered and dropped

| Alternative | Why not |
|---|---|
| A workgroup key on `WorkerSessionCriteria` | FIX-3318's `messageBoardId` already keys a member's session there (epic seams) |
| Cutting this issue, as the epic weighed | FIX-3318 and FIX-3300 are done, so the collapse trigger didn't fire, and the cost is one block |

## Analysis

**2026-12-20 · verdict: right approach, small.** Run inline by the epic agent with `reuse-review`.
Reuse: it composes FIX-3318 and FIX-3300 and adds one block. Should it exist: the weakest fit to
the epic's goal (epic D1); kept because its dependencies landed and it is small.

## How it got here

- **2026-12-20** — drafted in the epic's spec set, answering the issue's open question.
- **2026-12-20** — review of #6685: D1 couldn't run as drafted, since a board-session turn may not ask and `target` resolves only a workstream. D1 now narrows the first rule to an answering turn, and `target` gains a workgroup meaning.
