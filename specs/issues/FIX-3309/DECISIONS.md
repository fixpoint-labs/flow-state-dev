# FIX-3309 · Decisions

[Spec](SPEC.md) · **Decisions**

Where the kit lives, what a repeat open does, and how the entry is keyed. The epic fixed open by
key, the entry's rules and one way to ask (ER-3 to ER-6).

```mermaid
flowchart TD
  I["FIX-3309"] --> D1["D1 · its own package"]
  D1 -.->|"a workstream under the task substrate"| X1["an orchestration subpath"]
  I --> D2["D2 · a repeat open does nothing · ended stays ended"]
  D2 -.->|"an event can undo a checked done"| X2["reopen an ended one"]
  I --> D3["D3 · entry by owner and session"]
  D3 -.->|"a key segment Teammates can't fill"| X3["by project, owner and id"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Its own package, `@flow-state-dev/workstreams`

| | |
|---|---|
| **Instead of** | A subpath of orchestration, `@flow-state-dev/orchestration/workstreams` |
| **Because** | Orchestration is the task substrate, and epic D2 holds that a workstream is a session, not a task: under the task board's package it reads as phases on tasks again, the shape FIX-2092 took and the owner dropped. The kit needs core and engine, and orchestration only where it is used. Workforce is ruled out by the epic (seams: where each piece lives) |
| **Locks in** | The package name, and that Workforce and the Pull Request workstream depend on it, never the reverse. FIX-3308 creates it |

![D1 trade-off: its own package, chosen, beside an orchestration subpath; decided by what a workstream sits next to; the price is one more package to build and release](figures/d1-own-package.svg)

It comes down to what a workstream sits next to: inside orchestration, it is filed under tasks.

**What would change my mind:** orchestration gaining a second session-shaped kit of the same
kind. Then one subpath for both.

<a name="d2"></a>
## D2 · A repeat open does nothing; an ended workstream stays ended

| | |
|---|---|
| **Instead of** | Reopening an ended workstream when its key is opened again |
| **Because** | A key is opened again often and for no reason: a redelivered event, and `refollowSessionPullRequests` re-sending every open pull request on each run of a task. If that could revive an ended workstream, a checked done could be undone by noise. The engine doesn't give the no-op: keyed dispatch adopts the existing session and still submits the open into it (`create-request-host.ts`), so the flow's `open` makes it one |
| **Locks in** | One workstream per key per recording session, for that session's life. An open of one whose opening turn already ran, live or ended, runs no judge turn and returns where it stands. The check reads a mark that opening turn writes, not the birth state, so a session born by an open whose enqueue failed runs its opening turn on the retry. The engine's default policy is `allow`, so `open` declares `concurrency: "queue"` on its session: two concurrent opens run one after the other, and the second sees the first's mark. A reopened pull request gets no second workstream; the task's own follow still hears it |

![D2 trade-off: a repeat open does nothing and ended stays ended, chosen, beside reopening an ended one; decided by what a redelivered event does; the price is that a reopened pull request isn't watched again](figures/d2-ended-stays-ended.svg)

It comes down to a redelivered event: with reopen, it can undo a done.

**What would change my mind:** pull requests closed and reopened often in practice. Then reopen
becomes a judged event on the ended workstream, not a second open.

<a name="d3"></a>
## D3 · The entry is keyed by owner and workstream session, org-wide, with no project

| | |
|---|---|
| **Instead of** | The lab's and FIX-1793's `[project]/[owner]/[id]` |
| **Because** | Teammates, the epic's host, has no projects, and FIX-3312 decides whether Projects stay at all. A project segment would make every opener invent one. The owner segment is what `ownerWrites` checks, and the session is the workstream |
| **Locks in** | One storage pattern for every app, `workstream-progress/[owner]/[session]`, org-scoped. A grouping an app wants (a project, a repository) is a field on the entry, read by filtering, not a key |

![D3 trade-off: the entry keyed by owner and session, chosen, beside by project, owner and id; decided by whether Teammates can fill the key; the price is that one project's workstreams are read by filtering](figures/d3-entry-key.svg)

It comes down to Teammates: it has no project to put in the key.

**What would change my mind:** an app with enough workstreams that filtering the org's is slow.

### Who owns the entry

| Question | Answer |
|---|---|
| **Who owns the value?** | The user whose session runs the workstream |
| **Where is it persisted?** | One org-scoped record per workstream, `workstream-progress/[owner]/[session]` |
| **Who can change it?** | Only the owner's workstream session, after each turn and at each stop (`ownerWrites`) |
| **Which apps read it?** | Any flow in the org (`flowIsolation: false`); Teammates' members, and the closure |
| **What happens to values that exist today?** | Today's `workstreams/…` entries are abandoned by FIX-3310 (ER-8); none is read or moved |

## Decided, not asked

- **Live from the moment open returns.** Open is a keyed dispatch whose session is born holding the
  open state; the first turn runs after. FIX-3315's guard reads that state, so it never sees a gap.
- **Done is a verdict (ER-3).** Only a judge's `done`, `next` from the last milestone, or the
  person's answer ends a workstream done. `end` ends it not done with a reason, and an ended
  workstream takes no event, answer or step. `finish` runs a turn and is refused unless that turn ends it.
- **An event while asked is kept**, in the session's state, and judged after the answer.
- **A delivered message is an event.** The flow answers `onMessageReceived` by running an `event`
  turn, so a subscription aimed at a workstream's session reaches its judge. Who subscribes is the
  opener's (FIX-3315).
- **Published at each stop.** The entry is written before the flow stops for the person, so a
  second reader sees the question while it waits, not only after the answer.
- **The convergence point for the cap** is the flow's apply step: every move, the person's answer
  excepted, passes the round count there.
- **No `askSession`** in a workstream (ER-4): no workstream needs one.
- **Names coined here (ER-9):** the kit `workstreams`, `openWorkstream`, the actions above; the
  glossary's `Workstream` rewritten and Milestone, Verdict, Judge coined. `waitingOn`, `.ask`, `row`
  and `work` as a verb stay out of the lab's names.

## Considered and dropped

| Alternative | Why not |
|---|---|
| The lab's `WorkstreamHost`, a key-to-session map | A second record of what keyed dispatch derives (ER-6) |
| One workstream per key per org | It would run as someone other than its recorder (epic, Decided in review) |
| Reopen an ended-not-done workstream on a repeat open, keep a done one ended | `end` also records the person's *stop* and a failed or cancelled task, and the next refollow would undo either. A pull request reopened after an unmerged close is the gap D2 prices; its remedy is the judged event in D2's *what would change my mind* |

## Analysis

**2026-12-20 · verdict: right approach.** Run inline by the epic agent with `reuse-review` over
the set. Reuse: [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt); open reuses keyed
dispatch and its birth state. New since the epic: FIX-3300 merged, so ER-4's rename is moot (an
epic amendment in this PR); FIX-3312 may remove Projects, which is D3. Concern: none open.

## Notes from review

Recorded for the implementer, not folded into the design.

- **cursor[bot], #6685:** "Unbounded entry `history` after each turn (ER-5) | Consider
  pagination/cap when implementer hits FIX-3309 entry writes — spec does not forbid it."
- **cursor[bot], #6685:** "`refollowSessionPullRequests` × idempotent `openWorkstream` | Fast path
  when key already live/ended — behavior is locked (no second turn), cost is not."

## How it got here

- **2026-12-20** — drafted in the epic's spec set from the lab's `flow.ts` and the epic's seeds.
- **2026-12-20** — review round 2 of #6685 (Greptile, confirmed against `create-request-host.ts`): an adopted child is still submitted the open, so D2's no-op moved from the engine into the flow's `open`, keyed on the opening turn's mark. The decision is unchanged.
