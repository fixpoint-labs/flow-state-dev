# FIX-3135 · Kit slots fill hooks: failure reporting, the user turn and routine seeding move onto them

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **maintains Workforce's conversation board** | Reports a failed task in three places and ends its subscriptions, importing the Error Reporter and subscriptions | Settles notices. The report and the teardown are Workforce fills on `taskSettled`, and the undeliverable report stays in the board's own `onUndeliverable`: the board imports no subscriptions, and the reporter only there (debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`; owner, Dec 7) |
| **writes to the devteam EM** while a task it filed finishes | The turn is never marked a user's turn, and the EM's door has no answer-again step | Marked, like every other door: a task it files carries the user's links, and an owed ending is taken in that request |
| **writes a custom worker flow** | Must remember to tap `markUserTurnStep` at its door; forgetting is silent | Writes nothing: its `respond` door is marked by Workforce's `requestStarted` fill, keyed on the door contract hire already checks |
| **installs Workforce and wants a step when a task settles, or a request ends** | Edits Workforce, or can't | Fills `workforce.slots.hooks.taskSettled` (or `requestFinished`) |
| **talks only to a worker** | Routines are seeded through a symbol on the session config and a side table | Seeded by a `requestFinished` fill on every worker flow the kit installs; spend stays where it is |

## The goal, and how we'll know it's met

**A failed task is reported, a user's message to any worker's `respond` door is a user's turn that takes finished tasks, and routines are seeded, each by a block the Workforce kit puts on a named point, with no hand wiring left in the board.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ([FIX-3130](../../epics/FIX-3130/SPEC.md#the-goal-and-how-well-know-its-met)): the jobs wired by hand become fills, so the next kit (FIX-3118, FIX-3025) moves a fill, not a copy |
| **Smaller, and rejected** | "Add `<kit>.slots.hooks`." Hittable while the board still reports in three places and the EM stays unmarked: a door nobody uses |
| **Bigger, and not this issue's** | The Error Reporter as its own kit ([FIX-3118](https://linear.app/fixpoint-labs/issue/FIX-3118), on hold). This issue leaves it one fill and one `onUndeliverable` to move |
| **Not done if** | The board's own settle paths do `taskSettled` work, or call the Error Reporter or subscriptions (its `onUndeliverable` still imports the report: debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`) · a heard settle doesn't raise `taskSettled` · a refused turn's failure isn't reported once · an undeliverable ending is reported anywhere but the board's `onUndeliverable` · the EM's filed row lacks the user's links, or the owed ending isn't taken in that request · the seed side table or the seed on `SESSION_REQUEST_END_HOOK` survives · removing a fill doesn't stop its job |

```mermaid
flowchart LR
  A["the devteam on one main commit · real model"] --> B["leg b · a task told to throw, at each settle site"]
  A --> C["leg c · a user's line to the EM links a PR · a filed task ends while owed · the user writes again"]
  B -->|"one report each · no board import"| P["PASS"]
  C -->|"links stamped · the owed ending taken in that request"| P
  X["controls · the report fill dropped · the mark fill dropped · today's main"] -.->|"must FAIL"| A
```

The check reads what the reporter holds, the stored row and the request's items, never a fill's own output.

| How we verify | |
|---|---|
| **Goal check** | Legs b and c of the closure, [FIX-3136](https://linear.app/fixpoint-labs/issue/FIX-3136), on the devteam, on the goal DSL, run by this issue's implementer first, `fsdev run`, real model; verdict in the implementation PR |
| **Signal** | b: for a failure settled at each of the five sites (the entry, a running turn's take, a refused turn, the pass's age-out, the write whose filer is gone while its board remains), the Error Reporter holds exactly one occurrence; no file under `conversation-board/` imports `subscriptions/`, and the only `error-reporter/` import there is the board's `onUndeliverable`. c: the row the EM files from a user's line that links a pull request carries that link (`OPERATOR_LINKS`, `operator-links.ts:51`); a task the EM filed ends while its notice is owed, and the user's next line's request holds the ending's line and its `getTask` read |
| **Input** | A task told to throw, with a random marker in its error; a pull-request link with a random number; an EM task whose result carries a random marker |
| **Anti-game** | Assert on the reporter's rows, the stored row and the request's items. A reply that mentions the ending doesn't count: a notice turn already carries it on today's `main` |
| **Control that must fail** | Load-time patches (`goals/lib/module-patch`). b: the report fill removed FAILs *one occurrence* at the three hook sites. c: the mark fill removed FAILs *links stamped* and *ending taken*. Today's `main` FAILs *no board import* and *links stamped* |

## What changes

![Before: the board calls the reporter in three places, imports subscriptions, the EM's door runs its turn bare, and the seed rides the session's request-end symbol. After: three settle sites raise taskSettled; Workforce fills it with the report and the teardown; a requestStarted fill marks every respond door; the EM's door adds the answer-again step; requestFinished is filled by the seed](figures/what-changes.svg)

Left is today, right is after. Every arrow into Workforce's fills crosses one line: the kit's hooks slot. Undeliverable endings stay with the board's `onUndeliverable`, its one remaining import of the report (debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`).

**What an app writes:**

```diff
  createFlowState({
    kits: [workforce({ agent: { model } })],
+   fill: { [workforce.slots.hooks.taskSettled]: [notifyOnCall] },
  });
```

**The devteam EM's door:**

```diff
  [MESSAGE_ENTRY]: {
-   block: turn,
+   block: factory.board.planned(turn, finishedTasksAnswerAgain()),
```

The answer-again step is the agent flow's own (`agent-worker-flow.ts:1387-1388`). The mark needs no line: `respond` is the EM's door, so the kit's fill marks it.

**The mark.** Workforce's `requestStarted` fill runs `markUserTurn` when the request's `actionName` is the flow's door under the worker-door contract. `doorProblem` (`worker-door.ts:80`) exports the test it applies, and the fill calls it on the running flow's actions. Not `userMessage`: the task entry sets it too (`task-entry.ts:417-427`). Hire already refuses a worker flow whose door isn't `respond`, so no door can be missed.

**Docs:** update the Workforce kit README and the kits reference page with the `hooks` slot (the points, `.at()`), in this issue's changeset, beside FIX-3133's hooks story. In the PR: `taskSettled`'s row and the kit door in `docs/architecture/hooks.md`, and a link to it from `docs/architecture/kits.md`. No new page.

## How a settled notice reaches its report

```mermaid
flowchart LR
  E["orchestration entry · heard"] --> H["taskSettled"]
  T["a running turn's take · heard"] --> H
  R["a refused turn · unheard"] --> RR["Workforce's refused-turn report · outside the board"]
  RR --> F1
  H --> F1["report the failure"]
  H --> F2["end the task's subscriptions"]
  P["the pass · aged out"] --> U["the board's onUndeliverable"]
  W["the ending's write · filer gone or unknown"] --> U
  U --> F3["report the failure · the one remaining copy"]
```

Five sites settle a notice. The two that hear it raise the point ([D1](DECISIONS.md#d1)). A refused turn runs inside whichever block loads the worker, so it reports through the same report function from outside the board and raises nothing; its notices are settled undeliverable. The two undeliverable ones already call one `onUndeliverable` (`task-settled-entry.ts:213`, `pass.ts:167`, `delivery.ts:173`), which reports. The filer-gone site covers a filer whose session refuses delivery while its board remains. Deleting a conversation deletes its board and the tasks on it, so a task that fails after the delete is not reported (owner decision, Dec 8, FIX-3145).

## What stays as it is

- **Spend** on `SESSION_REQUEST_END_HOOK`: it decides the terminal status (epic D3).
- **The board's own handling**: freeing the session, the chain count, dedupe, the line, the woken turn.
- **The roster's seed** at its request start (FIX-3133 moves request observers); the kit's seed fill skips non-worker sessions.
- **Answer points**: a kit that wants one uses `workforce.slots.uses`, which reaches the built-in agent and coordinator flows (epic ER-5).
- **`DeclaredDelivery.onUndeliverable`** in orchestration, still the report for an ending no conversation hears.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Report copies: `task-settled.ts:250`, `refused-session.ts:155`, through `report-owed.ts` | **Replaced** by one fill; `report-owed.ts` moves under `error-reporter/` |
| The board's `onUndeliverable` (`conversation-board/delivery.ts:67-81`), the third copy | **Stays** in the board's delivery: the ledger is declared statically, so a wiring file outside the board only moved the import one hop. The one remaining copy, and the board's one remaining import of the report, debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`; the closure names it |
| Subscription teardown in the board (`task-settled.ts:51-52,270`, `take-finished.ts:59`) | **Replaced** by one fill under `subscriptions/` |
| `markUserTurnStep` tapped per door (`agent-worker-flow.ts:1475`, `error-reporter/flow.ts:785`), called in `coordinator-flow.ts:739` | **Replaced** by one `requestStarted` fill keyed on the door contract |
| `finishedTasksAnswerAgain` + `board.planned` (FIX-2159) | **Reused** on the EM's door |
| The seed side table (`routines-options.ts:28-38`, set `register.ts:109`) and its call in `workerRequestEnd` (`installation.ts:1082`) | **Removed**; a `requestFinished` fill. Amends [FIX-2624](../FIX-2624/DECISIONS.md) (where the seed runs) and keeps [FIX-2145](../FIX-2145/DECISIONS.md#decided-not-asked)'s reach for spend |
| `installation.session()`, which every worker flow spreads ([FIX-2145](../FIX-2145/DECISIONS.md#decided-not-asked)) | **Extended**: carries the kit's resolved fills, which FIX-3133's resolver reads |
| Kit slots ([FIX-2626](../FIX-2626/DECISIONS.md)) | **Extended** with a `hooks` slot per kit |
| Anything else that marks a user turn or reports a task | **None.** Searched `markUserTurn`, `sendTaskReport`, `INTAKE_ENTRY`, `endTaskSubscriptions` across `packages/` and `labs/` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `<kit>.slots.hooks` | `slot.list`, `workforce.slots.uses` | **Extends** the list slot's order; narrowed by ER-5 |
| A kit's own fills | `contributes` (fills only required kits) | **Extends** the install's return; the kit's own fills sit in its install position (ER-2) |
| The kit-fill channel | `installation.session()` and its `SESSION_REQUEST_END_HOOK` | **Extended**: the session config carries the fills into worker flows the kit didn't define |
| The door test | `doorProblem` (`worker-door.ts:80`) | **Extended**: exports the test it applies, so the mark keys on what hire checks |

| The debt | |
|---|---|
| **Removes** | Two of the board's three report copies, two cross-area imports, the seed side table and its request-end call, three per-door marks, the EM bug |
| **Adds** | One slot kind, and the fills on the session config. Permanent by design |
| **Leaves** | One report copy, the board's `onUndeliverable`, for endings no conversation hears, named in the closure, and its import of the report (debt since paid by FIX-3143, which made the report Workforce's fill of `orchestration.taskUndeliverable`). Plan-board failures stay unreported, as today |

**Net: down.** Two copies, a side table and three marks go; one slot comes in, and the third copy leaves the board.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** report, user turn with its ending, and seed, all fills. If wrong: the board keeps its imports and FIX-3118 copies again.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: a hooks slot beside copies it didn't remove.

**Not put to you.** D1 and D2 are engineering calls inside the epic's direction (epic-em): [D1](DECISIONS.md#d1) `taskSettled` on every heard settle, and a refused turn reports and raises nothing (EM ruling, Dec 7) · [D2](DECISIONS.md#d2) `.at()` before the point name. Owner decision (Dec 7): keep `.at()`; an `.at(name)` that names more than one declaring block in a flow, or none, is refused as the flow is built.

**Open: none.**

Feature · `workforce` + `orchestration` + `core` (kit) + `engine` (kits) + `shift-manager` · medium · epic [FIX-3130](../../epics/FIX-3130/SPEC.md)
