# FIX-3135 · Decisions

[Spec](SPEC.md) · **Decisions**

Two engineering calls inside the epic's direction (epic-em). None goes to the owner.

## The tree

```mermaid
flowchart TD
  I["FIX-3135"] --> D1["D1 · taskSettled on every heard settle; a refused turn reports and raises nothing"]
  D1 -.->|"rejected · the board keeps a copy and both imports"| X1["only orchestration's entry"]
  I --> D2["D2 · hooks.at before the point"]
  D2 -.->|"rejected · String.prototype.at takes the call"| X2["at on the slot key"]
```

<a name="d1"></a>
## D1 · `taskSettled` is raised on every site that settles a heard notice, and each keeps today's failure mode; a refused turn reports and raises nothing

| | |
|---|---|
| **Instead of** | Declaring it only on orchestration's task-settled entry, as the issue's scope line reads · raising it at the refused turn too |
| **Because** | The report rides five settle sites today: the entry, a running turn's take (`take-finished.ts`), a refused turn (`refused-session.ts`), the pass's age-out (`pass.ts:167`) and the write whose filer is gone, with its board still there, or unknown (`delivery.ts:279,293`). Deleting a conversation deletes its board and the tasks on it, so a task that fails after the delete is not reported (owner decision, Dec 8, FIX-3145). The entry alone leaves the refused turn's copy and both imports in the board. The last two already call one `onUndeliverable` (`task-settled-entry.ts:213` hands it to the pass), so a raise there would report twice; and only a declaring block raises a point, which the write is not (epic ER-2). The refused turn runs inside whichever block loads the session's worker (`installation.resolveWorker`), in an app's own flow as often as in Workforce's, and `ctx.hook` refuses a point its handler doesn't declare: raising there would put a forgettable rule on every block that loads a worker |
| **Locks in** | One input for the two raising sites: the notice, the task, the board (`boardId`, `session`), built by one builder (`taskSettledValue`). They wait and fail the step, so an unreported failure keeps the notice owed. In the entry the point runs after admit and before the board's block, because the board acknowledges inside its block: a `.hook()` step (`task-settled.ts:490-498`). The take raises it mid-handler with `ctx.hook()`. The refused turn reports through the shared report function (`reportTaskFailure`), from outside the board (`error-reporter/refused-failures.ts`, called before the board settles anything), and raises nothing: its notices are settled undeliverable, the same family as the two endings that already raise nothing. Undeliverable endings report through the board's `onUndeliverable`, which keeps the board's one import of the report (debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`); teardown keeps today's reach. Spend and the board's own handling do not move |

![D1: every heard settle, chosen, beside the entry only; a refused turn reports and raises nothing. Decides it: the board's settle paths call neither; one import of the reporter stays, for onUndeliverable, as debt. Tie: undeliverable endings are reported once by onUndeliverable either way. Price: two declarations and one copy kept outside the board. Flips if onUndeliverable must also tear down, or a kit must act on refused settles](figures/d1-every-settle-site.svg)

It comes down to the imports: the entry alone keeps a copy in the board.

**What would change my mind:** an undeliverable ending that must also end its subscriptions. Then
the pass, which runs in its own block, declares the point, and `onUndeliverable` stops reporting.
Or a kit that must act on refused settles (FIX-3118 may be one). Then the worker is loaded inside
a block Workforce owns, which declares the point, and the refused turn raises it there.

<a name="d2"></a>
## D2 · `workforce.slots.hooks.<point>` is a slot key; targeting reads `hooks.at("<block>").<point>`

| | |
|---|---|
| **Instead of** | `workforce.slots.hooks.taskSettled.at("<block>")`, the issue's wording |
| **Because** | A slot key is a string so it can be a computed `fill` key, and `String.prototype.at` already answers `.at()` there, silently. `.without(slot, fillName)` is deferred: no app removes a Workforce fill, controls are load-time patches, and FIX-3118 moves the report fill into a new kit, removing nothing by name |
| **Locks in** | Public names `slots.hooks` and `hooks.at()`. **Owner decision (Dec 7): keep `.at()`.** Block names can repeat, so an `.at(name)` that matches more than one declaring block in a flow is refused as the flow is built, naming them, and one that matches none is refused too. Unregistered names are refused as the flow is built (ER-1). Order is ER-2's: Workforce's own fills at its install position, the app's last |

![D2: at before the point name, chosen, beside at on the key. Decides it: String.prototype.at. Price: reads differently from the epic. Tie: no fill in the set targets one block. Owner decision: keep .at(). Flips if slot keys stop being strings](figures/d2-at-before-point.svg)

It comes down to `String.prototype.at`: on the key, `.at("x")` returns a character.

## Decided, not asked

- **Where the fills live.** The report in `error-reporter/` (with `report-owed.ts`), the teardown in `subscriptions/`, the mark in `standing-rules/`, the seed in `routines/`; `kit/workforce-kit.ts` returns them from install. The board's `onUndeliverable` stays in its delivery: the ledger is declared statically, so moving it out only moved the import one hop (EM ruling, Dec 7, debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`). **The FIX-3118 seam:** the report is one fill, `workforce-report-task-failure`, plus that `onUndeliverable`. FIX-3118 moves both into its kit. Nothing is extracted here.
- **How the fills reach worker flows.** `installation.session()` carries the kit's resolved fills, every worker flow already spreads it, and FIX-3133's resolver reads them as the kit source, refusing as the flow is built (ER-1). Not hire's copy: FIX-3099 limits a copy to `id`, `config` and `resources` (epic, *Decided in review*).
- **The mark** is the fill `workforce-mark-user-turn` on `requestStarted`, keyed on `actionName` and the door test. Its failure fails the request, as `requestStarted`'s fills do (FIX-3133 D1), where today's tap fails the step. That is acceptable: the mark writes request and session state (`startTurnAtHop`, `messages/hop.ts:220`) and, in a task session, reads whether the task has ended, and a worker whose turn can't be marked must not answer it as a user's turn. Today's tap is the door's first step, so its failure already ends the request with nothing answered. Internal entries are never the door, so they stay unmarked.
- **Same reach as today.** The report fill reports conversation-ledger failures only, as the copies do.
- **The seed fill** skips a request outside a worker session, so the roster (which seeds at its own request start) and service flows see no change. It runs after the terminal status (epic D3); a routines read in the same instant may miss a first seed. A failure is rescued and written to the request's log (FIX-3133 D1), never sent to the Error Reporter.
- **The EM's door** takes finished tasks with the agent flow's `board.planned(turn, finishedTasksAnswerAgain())`, not a new step. It needs the mark (`takeFinishedTasks` runs only on a user's turn), which the kit's fill gives it. Leg c proves both: the filed row carries the user's links, and the owed ending is taken in the user's own request. The mark alone may ship early as a quick fix (epic D1); leg c still runs on the kit fill. It reuses an existing exported step and adds no option (ER-6).
- **The legs run on the devteam only**: it has the Error Reporter and the EM.
- **Convergence points** (tenet 5). Every heard settle passes one of D1's two raising sites; every refused one passes Workforce's refused-turn report; every undeliverable one passes the board's `onUndeliverable`; every worker door is `respond` (hire's check), and the mark keys on it.
- **Resources** (`subscriptionResources`, the intake's) move to the fill blocks and bubble up through them (FIX-3133's walk).

## Considered and dropped

| Alternative | Why not |
|---|---|
| A `userTurnStarted` point declared on each door, with a start-up check refusing a door that writes a user's line and doesn't declare | The first draft's D2. A `requestStarted` fill keyed on the door contract can't miss a door and needs no point; the epic dropped the point |
| Marking when the action sets `userMessage` | The task entry sets it too (`task-entry.ts:417-427`) |
| Raising `taskSettled` at the write, under the flow's declaration | The first draft's open question; refused, since it would widen ER-2 (FIX-3133) |
| Raising `taskSettled` at the pass's age-out too | The pass already reports through `onUndeliverable`; both would report |
| An injected report callback on the board | A second attach mechanism, which ER-6 forbids |
| Absorbing FIX-3118 | Out of scope by the epic; the fill is the seam |

## Analysis

Not run here: as a spec-set member, `epic-agent` runs `analysis` and `reuse-review` over the set.

## How it got here

- **Draft** — framed as three hand-wired jobs moved onto kit fills, on `main` at 9745fb55; anchors re-read. Five settle sites found where the issue named one (D1); `.at()` on a string key found to collide (D2).
- **Coordinator call (Dec 7)** — from the closure's finding, the EM's door also takes finished tasks, reusing the agent flow's answer-again step.
- **Spec set (Dec 7)** — the EM's rulings over the set: no user-turn point, the mark a `requestStarted` fill on the door; the write-time raise refused, so undeliverable endings keep one copy outside the board; the closure's leg c checks adopted; kit fills carried by `installation.session()`; the seed's failure to the request's log.
- **Review round 1 (Dec 7)** — `.without()` by name deferred; the entry raises with `.hook()`; `.at()` held for the owner.
- **Implementation (Dec 7)** — the owner keeps `.at()`; an `.at(name)` matching two declaring blocks, or none, is refused at build.
- **EM ruling (Dec 7), implementation** — D1 amended: the refused turn runs inside whichever block loads the worker, so it reports through the shared report function from outside the board and raises nothing.
- **Owner decision (Dec 8), FIX-3145** — the filer-gone site covers a filer whose board remains. Deleting a conversation deletes its board and tasks, so a task that fails after the delete has no row to end and is not reported. Found by the closure's live run; locked by `filer-gone-report.test.ts`.

**Open: none.**
