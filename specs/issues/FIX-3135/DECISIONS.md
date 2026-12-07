# FIX-3135 · Decisions

[Spec](SPEC.md) · **Decisions**

Three engineering calls inside the epic's direction (epic-em), and one seam left open for
FIX-3133. None goes to the owner.

## The tree

```mermaid
flowchart TD
  I["FIX-3135"] --> D1["D1 · taskSettled on every site that settles a notice"]
  D1 -.->|"rejected · two copies would stay"| X1["only orchestration's entry"]
  I --> D2["D2 · a user door that does not declare userTurnStarted is refused"]
  D2 -.->|"rejected · the EM bug returns as a missing declaration"| X2["trust each flow"]
  I --> D3["D3 · hooks.at before the point · without by fill name"]
  D3 -.->|"rejected · String.prototype.at takes the call"| X3["at on the slot key"]
```

<a name="d1"></a>
## D1 · `taskSettled` is raised on every site that settles a notice, and each keeps today's failure mode

| | |
|---|---|
| **Instead of** | Declaring it only on orchestration's task-settled entry, as the issue's scope line reads |
| **Because** | The report rides five settle sites today: the entry, a running turn's take (`take-finished.ts`), the pass's age-out (`pass.ts:167`), a refused turn (`refused-session.ts`) and the write whose filer is gone or unknown (`delivery.ts:279,293`). The last covers every screen- and routine-filed task. The entry alone leaves two copies and both imports |
| **Locks in** | One input for all five: the notice, the row, the board (`boardId`, `session`) and whether it was heard. Heard sites and the refused turn wait and fail the step, so an unreported failure keeps the notice owed; the pass and the write rescue and report, since nothing fails a committed write. In the entry the point runs after admit and before the board's block, because the board acknowledges inside its block. Spend and the board's own handling do not move |

![D1: every settle site, chosen, beside the entry only. Decides it: the board imports neither. Price: five declarations and one open seam. Flips if FIX-3133 cannot raise at the write](figures/d1-every-settle-site.svg)

It comes down to the imports: the entry alone keeps two copies in the board.

**What would change my mind:** FIX-3133 refusing a raise at the write. Then see *Open*.

<a name="d2"></a>
## D2 · A Workforce flow action that writes a user's line and does not declare `userTurnStarted` is refused at start-up

| | |
|---|---|
| **Instead of** | Each door declaring the point and nobody checking |
| **Because** | The EM bug is a forgotten tap; a forgotten declaration is the same bug. Every user door already says it is one: its action sets `userMessage` (agent `run`, coordinator round 0, the reporter's door, the EM's `respond`). The check runs where `checkWorkerFlows` already runs (tenet 5) |
| **Locks in** | A custom worker flow with a user door must declare the point or the app does not start, the flow and action named. Internal entries never set `userMessage`, so they stay unmarked by default |

![D2: refuse a user door without the declaration, chosen, beside trusting each flow. Decides it: the EM bug class. Price: a custom flow fails to start until it declares. Flips if a user door legitimately must not mark](figures/d2-user-door-check.svg)

It comes down to the EM: under trust, its bug comes back as a missing line.

<a name="d3"></a>
## D3 · `workforce.slots.hooks.<point>` is a slot key; targeting reads `hooks.at("<block>").<point>`; `.without(key, fillName)` drops one fill

| | |
|---|---|
| **Instead of** | `workforce.slots.hooks.taskSettled.at("<block>")`, the issue's wording |
| **Because** | A slot key is a string so it can be a computed `fill` key, and `String.prototype.at` already answers `.at()` there, silently. A kit's own fills are its contribution to its own slot, so the existing `.without()` drops them; keyed by the fill's block name it drops one, which is leg b's control and FIX-3118's later move |
| **Locks in** | Public names `slots.hooks`, `hooks.at()`, and `.without(slot, name)` on a hooks slot. A point named `at` is refused. Unregistered names are refused at start-up (ER-1). Order is ER-2's: Workforce's own fills at its install position, the app's last |

![D3: at before the point name, chosen, beside at on the key. Decides it: String.prototype.at. Price: reads differently from the epic. Flips if slot keys stop being strings](figures/d3-at-before-point.svg)

It comes down to `String.prototype.at`: on the key, `.at("x")` returns a character.

## Decided, not asked

- **Where the fills live.** The report in `error-reporter/` (with `report-owed.ts`), the teardown in `subscriptions/`, the mark in `standing-rules/`, the seed in `routines/`; `kit/workforce-kit.ts` returns them from install. **The FIX-3118 seam:** the report is one fill, `workforce-report-task-failure`. FIX-3118 moves it into its kit and Workforce drops its own. Nothing is extracted here.
- **Same reach as today.** The report fill reports conversation-ledger failures only, as the copies do. Teardown now also runs on undeliverable errored or cancelled tasks, where nobody is left to hear them.
- **The seed fill** skips a request outside a worker session, so the roster (which seeds at its own request start) and service flows see no change. It runs after the terminal status (epic D3); a routines read in the same instant may miss a first seed. Failures are rescued and reported.
- **The EM's door** takes finished tasks with the agent flow's `board.planned(turn, finishedTasksAnswerAgain())`, not a new step. It needs the mark: `takeFinishedTasks` runs only on a user's turn. Leg c proves both. The mark alone may ship early as a quick fix; leg c still runs on the kit fill. Checked against ER-1 to ER-6: it reuses an existing exported step and adds no option (ER-6).
- **Convergence points** (tenet 5). Every notice settle passes one of the five sites in D1; every user door is caught by D2's check, at `checkWorkerFlows`.
- **Resources** (`subscriptionResources`, the intake's) move to the fill blocks and bubble up through them (FIX-3133's walk).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Fill `requestStarted` and mark when the action sets `userMessage` | Removes the `userTurnStarted` point and every declaration. Better, but it changes the epic's point list (ER-4, ER-5, D4): returned to the epic, not decided here |
| An injected report callback on the board | A second attach mechanism, which ER-6 forbids |
| Absorbing FIX-3118 | Out of scope by the epic; the fill is the seam |

<a name="open"></a>
## Open

**Raising `taskSettled` at the ending's write.** `createDelivery`'s write-time settle runs inside whichever block writes the ending: the claim gate, a cancel tool, the request end. None declares the point, and ER-2 lets only a declaring block raise one. **Recommended for FIX-3133:** a point may be raised by package code under any block of a flow that declares it, with the run mode taken from a declaration on orchestration's notice entry marked for that use. **If FIX-3133 refuses:** the write-time report stays one copy, moved out of `conversation-board/` into Workforce's delivery wiring, and is named in the closure as the one remaining copy. Owner: cross-spec review, before FIX-3133's gate.

![Open: raise at the write under the flow's declaration, recommended, beside leaving one copy. Decides it: the closure's copy count. Price: FIX-3133 widens ctx.hook](figures/open-write-time.svg)

It comes down to the closure's count: refusing leaves one report copy, outside the board.

## Analysis

Not run here: as a spec-set member, `epic-agent` runs `analysis` and `reuse-review` over the set.

## How it got here

- **Draft** — framed as three hand-wired jobs moved onto kit fills, on `main` at 9745fb55; anchors re-read. Five settle sites found where the issue named one (D1); `.at()` on a string key found to collide (D3).
- **Coordinator call (Dec 7)** — from the closure's finding, the EM's door also takes finished tasks, reusing the agent flow's answer-again step.

**Open: one, above.**
