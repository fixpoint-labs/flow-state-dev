# FIX-3310 · Decisions

[Spec](SPEC.md) · **Decisions**

When the removal happens, and what goes with it. The epic fixed that nothing is migrated (ER-8)
and that orchestration's `target` stays.

```mermaid
flowchart TD
  I["FIX-3310"] --> D1["D1 · now, with Shift Manager still running"]
  D1 -.->|"the kit's names wait on an unfiled removal"| X1["with Shift Manager's removal"]
  I --> D2["D2 · the coordinator's workstream half goes"]
  D2 -.->|"decides Projects one issue early"| X2["the coordinator removed whole"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Shift Manager keeps running and loses its workstream surfaces now

| | |
|---|---|
| **Instead of** | Removing workstreams together with Shift Manager, as the teardown plan's step 1 put it |
| **Because** | The kit can't coin its names until this merges (epic D1), and Shift Manager's own removal is not filed. Waiting would hold the whole epic on it. Shift Manager is the only production caller, and the workstream part is a section of its devteam host and its Project surface, not the app |
| **Locks in** | Shift Manager's devteam projects show no workstreams, and its workstream goals are deleted, before Shift Manager goes. Its other surfaces are untouched |

![D1 trade-off: now with Shift Manager still running, chosen, beside waiting for Shift Manager's removal; decided by when the kit can coin its names; the price is screens Shift Manager loses early](figures/d1-shift-manager-stays.svg)

It comes down to the kit's names: they wait on this, and this would wait on an unfiled removal.

**What would change my mind:** Shift Manager's removal filed and ready to land first. Then this
shrinks to Workforce alone.

<a name="d2"></a>
## D2 · Only the coordinator's workstream half goes; the coordinator stays for FIX-3312

| | |
|---|---|
| **Instead of** | Removing `project-coordinator.ts` whole, as the teardown plan put it |
| **Because** | The coordinator is two things. Its delegates are its user's open workstreams in the project, and those go. It is also the user's conversation for a project (Shift Manager's *Stream*), and `project-writes.ts` and `project-tools.ts` read its linked project and setup view. That half is Projects, and FIX-3312 decides Projects |
| **Locks in** | The coordinator lists no workstream delegates, and `WORKSTREAM_DELEGATE_ACTION`, the delegate seed and lead-fit go. Its session, linked project and setup view stay until FIX-3312 |

![D2 trade-off: only the coordinator's workstream half goes, chosen, beside removing it whole; decided by what else reads it; the price is a coordinator left for FIX-3312 to decide](figures/d2-coordinator-goes.svg)

It comes down to what else reads it: Projects do, so removing it whole decides FIX-3312 here.

**What would change my mind:** a decision on Projects that could land in this PR. It can't: FIX-3312
follows this one. If FIX-3312 removes Projects, the coordinator goes there.

## Decided, not asked

- **Order of the work is the teardown plan's**, steps 1 to 3, with step 4 answered: orchestration's `target`
  stays, and Workforce's workstream resolver for it goes (FIX-3311 gives `target` its next meaning).
  The riskiest step is unthreading the id from filing and delivery; their existing tests cover the
  path without it and keep their assertions.
- **Stored entries and lead sessions are abandoned** (BP-034): no reader for `workstreams/…`, no
  migration, no error. A lead session's leftover `workstreamId` stays in its state, never read.
- **Saved workstream delegates are abandoned too** (BP-034). A coordinator session's `delegates` state
  can hold `{ worker, target }` records the removed entry wrote, and `currentDelegates` reads that
  list over the seed. Nothing strips them: handing one work files a `target`, refused by name here,
  and after FIX-3311 a stale target names no workgroup, so it stays refused. Ordinary delegates
  carry no `target` and are untouched. The person removes a stale one like any delegate.
- **Merge order:** before FIX-3308 and FIX-3309 (an epic amendment in this PR), and FIX-3312.
- **No changeset beyond Workforce's:** a downstream user of `openWorkstream` must know it is gone.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Rename today's to free the name, keep the code | Two mechanisms for one idea; nothing on the roadmap uses today's |

## Analysis

**2026-12-20 · verdict: right approach.** Run inline by the epic agent over the set. Should it
exist: yes, ER-8 and D1. New since the plan: the coordinator is also Projects' conversation, so only its workstream half goes (D2).

## How it got here

- **2026-12-20** — drafted in the epic's spec set from the teardown plan.
- **2026-12-20** — review round 2 of #6685 (Greptile, confirmed against `project-coordinator.ts` and `delegate-list.ts`): saved workstream delegate records named as abandoned, no shim.
