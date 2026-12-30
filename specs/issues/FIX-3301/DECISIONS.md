# FIX-3301 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls. That the stored status takes the Inbox's words, and that the `wait` slot stays, are the
epic's (ER-3, ER-4) and are not reopened.

## The tree

```mermaid
flowchart TD
  I["FIX-3301"] --> D1["D1 · about to run again is queued"]
  D1 -.->|"rejected"| X1["waiting on a steer hold · a hold nobody answers"]
  I --> D2["D2 · on you is read from the holds"]
  D2 -.->|"rejected"| X2["two stored words · waiting on you and waiting"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A task about to run again is `queued`, not `waiting`

| | |
|---|---|
| **Instead of** | Giving `keptOpenBy: "steer"` a hold of its own, so the task reads `waiting` until its next turn |
| **Because** | A steer's turn is on its way: nothing outside the board has to happen, so there is nothing for a hold to name, and a hold nobody answers is FIX-2860's shape again. `queued` is what the claim takes, so the next turn runs. The other two values have real releasers: `"suspended"` is the suspension's hold, and `"filed"` is a `children` hold that the last child's ending releases |
| **Locks in** | A started task can go back to `queued` between turns, as a retry already does (`in_progress → pending`). The board shows it there. Every `waiting` row has at least one open hold, and the one hold write refuses a `waiting` with none: the convergence point for ER-3 |

![D1 trade-off: queued for a task about to run again, chosen, beside waiting on a steer hold; decided by whether something moves the row; the price is a started task back in the queue between turns](figures/d1-steer-is-queued.svg)

It comes down to what moves the row: the claim takes `queued`; nothing answers a steer hold.

<a name="d2"></a>
## D2 · "On you" is read from the holds, not stored

| | |
|---|---|
| **Instead of** | Two stored words, one for a task waiting on the person and one for anything else |
| **Because** | The stored `waiting` is wider than the Inbox's: it covers a teammate's answer, an outside event and open children. Who it waits on is the hold's `actor`, already stored, and the task view already sets its `hold` exactly when a `"user"` hold is open. A second word would be a second place saying why, which is the disagreement this issue ends |
| **Locks in** | An app that shows "waiting on you" reads the task view's `hold`, or `openUserHolds`. The status says *whether*; the holds say *on whom* |

![D2 trade-off: on you read from the holds, chosen, beside two stored waiting words; decided by how many places say why; the price is an app reading the holds to say on you](figures/d2-on-you-from-holds.svg)

It comes down to one place saying why: a second stored word is a second answer.

## Decided, not asked

- **The stored words:** `queued`, `running`, `waiting`, `done`, `failed`, `cancelled`. Transitions:
  `queued → running | waiting | cancelled`; `running → done | failed | queued | waiting | cancelled`;
  `waiting → queued | running | cancelled`. A `waiting` task resumes `running` when its parked turn
  resumes (a suspension, or FIX-3300's wait gate under an `external` hold), and `queued` when an own
  hold closes with no turn parked.
- **A task whose `deps` are unmet is `queued`**, as it is `pending` today: the board moves it when
  they end, so nothing outside the board has to happen and no hold names it. The claim takes it once
  they are met. FIX-3302's `"self"` steps rely on this.
- **A release follows the filing rule for its assignee** (ER-3): released to `queued` only when the
  assignee's flow takes tasks; otherwise refused, `no_taker`, and the task stays `waiting`.
- **The `children` kind** is defined and written here, `actor: "system"`, released by the last open
  child's ending. The turn-end check that records `keptOpenBy: "filed"` today (`task-request.ts`,
  `holdingWork`) writes the hold instead, finding children as it does today. FIX-3302 owns no writer:
  it changes only how the check finds the children, by `parent`. So `main` never holds a parent with
  open children and nothing holding it, between the two merges or after.
- **Glossary:** *Hold* says a task that isn't moving is `waiting`, and its holds say on what.
  `held` and `keptOpenBy` are refused by name.
- **Stored rows under the old words are refused by name**, never read twice (BP-034).

## Found while building

Settled by the code, recorded here so the spec says what shipped.

- **The board's own holds.** `children` is one of three board holds, beside `release` (a task
  filed held) and `suspended` (a request's stop with no person to mirror). Each is
  `source: { kind: "board" }`, `actor: "system"`, id `board:<kind>`; a `suspended` one also names
  the request whose stop it is (`source.requestId`). None is in the Inbox: it lists `"user"` holds
  only, and a board hold never is one.
- **`held` stays as the filing flag** (`createTask({ held: true })`, `updateTask` with
  `status: "waiting"` and `"queued"`). Only the status word `held` is retired: a held filing is
  `waiting` on its `release` hold, and a release is `queued`. The change kinds (`held`, `released`,
  `completed`, `errored`, …) and a notice's endings keep their words; they name events, not statuses.
- **`setKeptOpenBy` is `parkTurn(id, on)`**, `on` being `suspended`, `children` or `steer`, and
  `parkedOn(row)` reads which one a row is parked on. A steer's turn that stops on a request of its
  own (a plan step) parks `suspended` on that request, not `queued`: queued, the claim would start a
  second turn beside the one still parked. When that request resumes, its admission takes the turn
  up as the steer's.
- **A held row's settle is declined** `open-question`, like any row with an open own hold.
- **The `children` hold is released** by the request the last child's notice admits, which takes
  the turn up again; nothing writes the release on its own.
- **Old stored words are refused through the existing `unknown-status` decline**, which names the
  word: a claim never takes such a row, and every write declines `unknown-status` with it.
- **`TaskBoardCounts`' keys are the new words** (`queued`, `running`, `waiting`, `done`, `failed`,
  `cancelled`); a board's own meta status (`active`, `completed`) and a request's statuses are not
  a task's and keep theirs.
- **Apps read the stored status:** the coding board and the task-signal view drop their `state`
  for `status`. The ui `TaskActions` takes a `held` prop, since `waiting` alone doesn't say a row
  waits on its release; Shift Manager's `columnFor` reads the holds for the same reason.
- **The plan-and-execute pattern keeps its own output words.** Its plan's vocabulary is the
  pattern's, read by its own callers, and maps from the task statuses where it reads them.
- **FIX-3111's rule is the model's `updateTask` only.** An action caller (a person, an app)
  releases as before and names the owner itself, as at filing.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep `in_progress` while a suspension waits | It is the disagreement: running with nobody running it |
| A `paused` status for the steer case | A fourth "not moving" word for a task that is about to move |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach.** Run over the set.

1. **Reuse:** `holds` and its one write; no new list.
2. **Prior art:** A2A's `input-required` is one waiting state with a reason.
3. **Other shapes:** a status per reason, dropped (D2).
4. **New factors:** none since the epic merged.
5. **Necessity:** two open bugs are this disagreement.
6. **Ergonomics:** the stored word is the shown word.
7. **Concerns:** FIX-3111 may land first; this keeps its rule.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. The epic's seed, a home for `"steer"`, became D1.

**Open: none.**
