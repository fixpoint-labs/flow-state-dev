# FIX-2946 · Decisions

[Spec](SPEC.md) · **Decisions**

The board's door is the owner's ([Q2](../../epics/FIX-2941/DECISIONS.md#q2)): `ctx.cap.<name>.at({ session })`
and `.acrossSessions()`, no `boards()` helper. The owner asked this spec to say which boards offer
them. That is D1. D2 is how the rows already stored get to their new home.

## The tree

```mermaid
flowchart TD
  I["FIX-2946"] --> D1["D1 · only a durable session-scoped board offers at and acrossSessions"]
  D1 -.->|"rejected"| X1["a factory board offers them through its factory"]
  I --> D2["D2 · no mover: old rows are abandoned, hosts reset"]
  D2 -.->|"withdrawn"| X2["move old rows at each start"]
  I --> D3["D3 · a read across sessions can name one session"]
  D3 -.->|"rejected"| X3["a view uses ctx.resources.at"]
```

Solid edges are what you sign. Dashed edges lost.

<a name="d1"></a>
## D1 · Only a board on a durable, session-scoped collection offers `.at` and `.acrossSessions`; a factory-, request- or sequencer-backed board doesn't, by its type

| | |
|---|---|
| **Instead of** | A factory-backed board offering them by calling its factory with the named session |
| **Because** | A factory is caller-opaque (`TaskBoardBacking`'s `"factory"`): the board doesn't know where it keeps rows, so it can't promise that another session's copy is where the factory would look, or that the owner check guarded it. Request and sequencer boards live in one run and have no other copy. A board on a declared session-scoped collection has its copies where FIX-2942 and FIX-2945 read them |
| **Locks in** | Reach is a property of the board's backing, checked when the app is built. An app with a factory board that wants reach moves its storage into a declared collection |

![D1: reach only on a durable session-scoped board, chosen, beside a factory board offering it through its factory. Decides it: whether the owner check guards the rows reached. Price: a factory board has no reach. Locks in reach by backing, at build time; flips if a factory board in real use needs reach](figures/d1-which-boards.svg)

It comes down to the owner check: through a factory, nothing proves the rows reached are the owner's.

**What would change my mind:** a factory board in real use that needs reach. Then the factory
grows a session argument, and the owner check runs before it is called.

<a name="d2"></a>
## D2 · No mover: rows stored by the partitioned ledgers are abandoned, and hosts reset that data before launch

*Amended by the owner after approval (2026-11-28). The approved D2, a resumable mover run at each
start with a start check after it, is withdrawn.*

| | |
|---|---|
| **Instead of** | A one-time mover run at start, before the first request, with a start check that refuses to serve while a partitioned row remains · reading old partitions on every board read |
| **Because** | The owner's words: "No migration required, we can just refuse. I'm fine to reset data where necessary. I'm trying to prevent migration bloat that isn't necessary yet until we fully launch and have users." Nothing is launched, so no user's data is at stake, and a mover is code that only serves data a reset removes |
| **Locks in** | The partition code goes, as the epic's D2 needs. A ledger declared with `partitionBy`, and a task dispatch that names a partition, are refused by name (BP-030), never read as something else. The upgrade backfill that read partitioned rows (`backfillBoardWakes`) goes with them. FIX-2947's and FIX-2948's stored rows follow the same rule: nothing moves them. FIX-2950 (remove the mover) is cancelled: there is no mover to remove |

**What would change my mind:** a launched deployment with users' boards. Then a mover comes back,
as the approved D2 described it.

<a name="d3"></a>
## D3 · A read across sessions can name one session: `acrossSessions().<name>.list({ where: { session } })`

*Added after approval (2026-11-28), on the implementer's escalation.*

| | |
|---|---|
| **Instead of** | Letting a view use `ctx.resources.at` to read · keeping these screens on user scope |
| **Because** | Three screens show one conversation, not all of them: the coding board, the worker sessions view and the Inbox's per-conversation rows. `ctx.resources.at` refuses a view (FIX-2942's rule), and reading every session's board to keep one is a list-then-discard read, which BP-033 rules out |
| **Locks in** | The filter is a narrowing of FIX-2945's owner join, in the store's query, in every store; each row is still admitted per session, so a session the caller can't reach answers an empty page, never an error. It combines with `key` and `index`, and the sealed cursor binds it (Superseded Dec 2 ([FIX-3060](https://linear.app/fixpoint-labs/issue/FIX-3060)): the cursor is plain and binds no filter). A board reads it as `ctx.cap.<name>.acrossSessions().list({ where: { session } })` |

**What would change my mind:** the predicate needing a query shape other than the join.

## Decided, not asked

- **`ctx.cap.<name>.task()` is set by the claim gate from the claimed row**, server-side, with
  the task's id and the session whose board it sits on. Never from the envelope's input (BP-031).
  It is the one convergence point for "which board is my task on" in a claimed turn. *Amended
  after approval:* it lives on the board's capability, not as an engine-level `ctx.task`, because
  orchestration can't add fields to the engine's context and the engine doesn't know what a task
  is. A turn that holds no claim (a notice of a piece's ending, a steer, a held-task lookup, a
  cascade, delivery, progress) reads the session's birth state through
  `boardSessionFromBirthState`, which FIX-2947 deletes together with the state it reads:
  stamping every unclaimed turn here would build half of FIX-2947 inside this issue.
- **The claim gate and the settle reach the parent task's board through
  `ctx.cap.<name>.at({ session: ctx.cap.<name>.task().session })`**, admitted by owner
  (FIX-2942's owner-only reach). *Amended after approval:* a task session that runs as a machine
  (a routed task, a dispatch, a Lab worker) reaches its conversation's board the same way a
  person's does; nothing here widens who may reach a session.
- **A deleted conversation deletes its board.** Its tasks go with it, so a task still running for
  it elsewhere (a routed task in a workstream) ends its run with nothing to record its result on:
  no write lands on the deleted session, and nothing is left running. Before, one user's ledger
  outlived the conversation and recorded the failure; nothing reads that record once the
  conversation is gone.
- **The task tools take no `board` argument.** Searched the workers and kits for a turn that files
  on two boards: none. Filing writes the session's own copy; working and settling reach the task's
  board. A second board in one turn gets its argument when a real case appears (the epic's default).
- **The task-id lookup filters at the store by the row's key**, through FIX-2945's read. Without
  partitions a row's key is its task id, so the primary key and the owner join answer it, and the
  `byTaskId` index has no reader left. It never loads every copy and discards.
- **The plan ledger moves with the conversation board** and keeps its shape (epic D2).
- **Shift Manager's board read moves after FIX-2777** deletes `reads.ts`; nothing in it is rebuilt.
- **The filer's turn** starts once per ending through FIX-2942's wake, which coalesces.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A `boards(ctx, name, { session })` helper | The owner held it back (Q2): a second door to a board that has one |
| Keep the `byTaskId` index to find a task's session | A second record of where a row is; the read across sessions answers it |

## Analysis

2026-11-26 · watermark 2026-11-25 · **Right approach.** Run over the whole set in the epic agent's
own context.

1. **Reuse:** the capability, FIX-2942's reach and FIX-2945's read; the Adds table has three rows,
   each extending a piece. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art:** the concept doc's walkthrough composes this end state on paper.
3. **Other shapes:** a tracer that moves the conversation board first and the plan ledger later;
   rejected by epic D2, since `partition.ts` stays until both move.
4. **New factors:** FIX-2777 is in review, and this issue waits for it.
5. **Necessity:** the epic's long pole.
6. **Ergonomics:** one door per board, typed; `ctx.task.session` replaces two state keys.
7. **Concerns:** moving stored rows. D2's mover is resumable, loses nothing, reports what it can't
   place, and catches a rolling deploy's late rows at the next start.

## Notes from review

- "Perf contract: "filters at the store by the row's key" should explicitly mean a **point lookup** (key filter + limit 1), not a paged `acrossSessions` walk—otherwise task resolution can inherit FIX-2945's worst-case join cost." — Cursor bot, round 1
- "Strong seam: one workforce mover with 2947/2948 only adding rows avoids the classic "three migrations drift" smell. Implementer should resist a second mover script even if 2948 lands in a later PR." — Cursor bot, round 1

These are inputs, not instructions.

## How it got here

- **Draft (Nov 26)** in the epic's spec set, after the owner decided Q2 and asked which boards
  offer the reach (D1).
- **Review round 1 (Nov 26)** said what D2 does on a crash mid-pass and on a rolling deploy, and
  answered the lazy move with a sweep. The direction held: move before serving, no dual read.
- **Set review round 2 (Nov 26):** D2 gained a placement rule and a start check. The Cursor
  security review showed a session id is reusable after a delete, by another user of the tenant
  (`tenant:sessionId` storage keys) or by a recreate with a new lineage, so a row now moves only
  into the session, owner and lineage that filed it. Codex showed a late row from an old instance
  could stay unseen if no later start came, and a host skipping the mover's release would lose
  every row; FIX-2950 now leaves a start check behind.

**Open: none.**
