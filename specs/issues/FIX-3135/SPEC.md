# FIX-3135 · Kit slots fill hooks: failure reporting, the user turn and routine seeding move onto them

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **maintains Workforce's conversation board** | Reports a failed task in three places and ends its subscriptions, importing the Error Reporter and subscriptions | Settles notices. The report and the teardown are Workforce fills on `taskSettled`; the board imports neither |
| **writes to the devteam EM** while a task it filed finishes | The turn is never marked a user's turn, and the EM's door has no answer-again step, so the reply never carries the ending | Marked, like every other door, and the reply carries the ending in that turn |
| **writes a custom worker flow with a user door** | Must remember to tap `markUserTurnStep`; forgetting is silent | Declares `userTurnStarted`; a door that writes a user's line and doesn't is refused at start-up, by name |
| **installs Workforce and wants a step when a task settles, or a request ends** | Edits Workforce, or can't | Fills `workforce.slots.hooks.taskSettled` (or `requestFinished`), or drops Workforce's own fill with `.without()` |
| **talks only to a worker** | Routines are seeded through a symbol on the session config and a side table | Seeded by a `requestFinished` fill on every worker flow the kit installs; spend stays where it is |

## The goal, and how we'll know it's met

**A failed task is reported, a user's message to any worker door is a user's turn that hears finished tasks, and routines are seeded, each by a block the Workforce kit puts on a named point, with no hand wiring left behind.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ([FIX-3130](../../epics/FIX-3130/SPEC.md#the-goal-and-how-well-know-its-met)): the jobs wired by hand become fills, so the next kit (FIX-3118, FIX-3025) moves a fill, not a copy |
| **Smaller, and rejected** | "Add `<kit>.slots.hooks`." Hittable while the board still reports in three places and the EM stays unmarked: a door nobody uses |
| **Bigger, and not this issue's** | The Error Reporter as its own kit ([FIX-3118](https://linear.app/fixpoint-labs/issue/FIX-3118), on hold). This issue leaves it one fill to move |
| **Not done if** | Any file under `conversation-board/` imports `error-reporter/` or `subscriptions/` · one notice path settles without raising `taskSettled` · the EM is marked but its reply still lacks the ending · the seed side table or the seed on `SESSION_REQUEST_END_HOOK` survives · removing a fill doesn't stop its job |

```mermaid
flowchart LR
  A["Teammates and the devteam on one main commit · real model"] --> B["leg b · a task told to throw, filed from a conversation"]
  A --> C["leg c · the EM files a task, it finishes, a user writes to the EM"]
  B -->|"the reporter holds it · no board import"| P["PASS"]
  C -->|"the reply carries the ending"| P
  X["controls · the report fill dropped · today's main"] -.->|"must FAIL"| A
```

The check reads what the reporter holds and what the EM says, never a fill's own output.

| How we verify | |
|---|---|
| **Goal check** | Legs b and c of the closure, [FIX-3136](https://linear.app/fixpoint-labs/issue/FIX-3136), run by this issue's implementer first, `fsdev run`, real model; verdict in the implementation PR |
| **Signal** | b: the Error Reporter holds exactly one task occurrence for the failure; a source check finds no import of `error-reporter/` or `subscriptions/` under `conversation-board/`. c: the EM's reply to the user's next message names the finished task's ending |
| **Input** | A task told to throw, with a random marker in its error; an EM task whose result carries a random marker |
| **Anti-game** | Assert on the reporter's rows and the EM's reply text, never on a fill having run. Leg c fails if only the mark lands: the reply must carry the marker |
| **Control that must fail** | b: `workforce(...).without(workforce.slots.hooks.taskSettled, "workforce-report-task-failure")`, FAILs *holds one occurrence*. c: today's `main`, FAILs *reply carries the marker* |

## What changes

![Before: the board calls the reporter in three places, imports subscriptions, the EM's door runs its turn bare, and the seed rides the session's request-end symbol. After: orchestration and the board raise taskSettled; Workforce fills it with the report and the teardown; every user door declares userTurnStarted, filled by the mark; the EM's door adds the answer-again step; requestFinished is filled by the seed](figures/what-changes.svg)

Left is today, right is after. Every arrow into Workforce's fills crosses one line: the kit's hooks slot.

**What an app writes:**

```diff
  createFlowState({
    kits: [workforce({ agent: { model } })],
+   fill: { [workforce.slots.hooks.taskSettled]: [notifyOnCall] },
+   // or drop one of Workforce's own fills:
+   // kits: [workforce({ agent: { model } }).without(workforce.slots.hooks.taskSettled, "workforce-report-task-failure")]
  });
```

**The devteam EM's door:**

```diff
  [MESSAGE_ENTRY]: {
-   block: turn,
+   block: sequencer({ name: "devforce-em-user-turn", inputSchema })
+     .hook(userTurnStarted)
+     .step(factory.board.planned(turn, finishedTasksAnswerAgain())),
```

Both pieces are the agent flow's own: its door's mark (`agent-worker-flow.ts:1475`) and its answer-again step (`:1387-1388`). No new mechanism.

**Docs:** update the Workforce kit README and the kits reference page with the `hooks` slot (the points, `.at()`, `.without()`), in this issue's changeset, beside FIX-3133's hooks story; `docs/architecture/kits.md` links FIX-3133's hooks section. No new page.

## How a settled notice reaches the fill

```mermaid
flowchart LR
  E["orchestration entry · heard"] --> H["taskSettled"]
  T["a running turn's take · heard"] --> H
  P["the pass · aged out"] --> H
  R["a refused turn"] --> H
  W["the ending's write · filer gone or unknown"] -.->|"open · FIX-3133"| H
  H --> F1["report the failure"]
  H --> F2["end the task's subscriptions"]
```

Five sites settle a notice; each raises the one point, and its declaration keeps today's failure mode ([D1](DECISIONS.md#d1)). The dashed site is the open seam.

## What stays as it is

- **Spend** on `SESSION_REQUEST_END_HOOK`: it decides the terminal status (epic D3).
- **The board's own handling**: freeing the session, the chain count, dedupe, the line, the woken turn.
- **The roster's seed** at its request start (FIX-3133 moves request observers); the kit's seed fill skips non-worker sessions.
- **Answer points**: a kit that wants one uses `workforce.slots.uses` (epic ER-5).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Report copies: `task-settled.ts:250`, `delivery.ts:74`, `refused-session.ts:155`, through `report-owed.ts` | **Replaced** by one fill; `report-owed.ts` moves under `error-reporter/` |
| Subscription teardown in the board (`task-settled.ts:51-52,270`, `take-finished.ts:59`) | **Replaced** by one fill under `subscriptions/` |
| `markUserTurnStep` tapped per door (`agent-worker-flow.ts:1475`, `error-reporter/flow.ts:785`), called in `coordinator-flow.ts:739` | **Replaced**: each door declares `userTurnStarted`; Workforce fills it once |
| `finishedTasksAnswerAgain` + `board.planned` (FIX-2159) | **Reused** on the EM's door |
| The seed side table (`routines-options.ts:28-38`, set `register.ts:109`) and its call in `workerRequestEnd` (`installation.ts:1082`) | **Removed**; a `requestFinished` fill. Amends [FIX-2624](../FIX-2624/DECISIONS.md) (where the seed runs) and keeps [FIX-2145](../FIX-2145/DECISIONS.md#decided-not-asked)'s reach for spend |
| Kit slots and `.without()` ([FIX-2626](../FIX-2626/DECISIONS.md)) | **Extended** with a `hooks` slot per kit |
| `DeclaredDelivery.onUndeliverable` | **Kept** for the line it says; it no longer reports |
| Anything else that marks a user turn or reports a task | **None.** Searched `markUserTurn`, `sendTaskReport`, `INTAKE_ENTRY`, `endTaskSubscriptions` across `packages/` and `labs/` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `<kit>.slots.hooks` | `slot.list`, `.without()`, `workforce.slots.uses` | **Extends** the list slot's order and `.without()`, adding a key per fill; narrowed by ER-5 |
| A kit's own fills | `contributes` (fills only required kits) | **Extends** the install's return; the kit's own fills sit in its install position (ER-2) |
| The user-door check | `checkWorkerFlows` (`register.ts`) | **Extends** the existing start-up check |

| The debt | |
|---|---|
| **Removes** | Three report copies, two cross-area imports, the seed side table and its request-end call, three per-door marks, the EM bug |
| **Adds** | One slot kind and one start-up check. Permanent by design |
| **Leaves** | The write-time report seam if FIX-3133 can't raise there (Open, [DECISIONS](DECISIONS.md#open)); plan-board failures stay unreported, as today |

**Net: down.** Three copies, a side table and three marks go; one slot and one check come in.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** report, user turn with its ending, and seed, all fills. If wrong: the board keeps its imports and FIX-3118 copies again.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: a hooks slot beside copies it didn't remove.

**Not put to you.** D1 to D3 are engineering calls inside the epic's direction (epic-em): [D1](DECISIONS.md#d1) `taskSettled` on every settle site · [D2](DECISIONS.md#d2) a user door that doesn't declare is refused · [D3](DECISIONS.md#d3) `.at()` before the point name, `.without()` by fill name.

**Open: one, for FIX-3133** at cross-spec review: raising `taskSettled` at the ending's write ([Decisions → Open](DECISIONS.md#open)).

Feature · `workforce` + `orchestration` + `core` (kit) + `engine` (kits) + `shift-manager` · medium · epic [FIX-3130](../../epics/FIX-3130/SPEC.md)
