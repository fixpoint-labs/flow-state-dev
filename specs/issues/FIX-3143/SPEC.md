# FIX-3143 · Conversation board stops importing the Error Reporter: Workforce fills the board's two delivery moments through the session carrier

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **maintains Workforce's conversation board** | The board's delivery imports the Error Reporter's report, and reads a midway-question sender off the running flow's message entry | The board imports neither. Its two moments are hook points; Workforce fills them from outside `conversation-board/` |
| **runs an app whose task fails for good after its conversation record vanished, the board still there** | One report, from the board's own code. No test pins the failure case, only the completed one | One report from `conversation-board-undeliverable`, through Workforce's fill. A test pins exactly one |
| **runs an app whose failed task's notice ages out unheard (24 h by default)** | No report: the board looks for its session in birth state that a conversation never has | One report, naming the board orchestration read the row from |
| **files a task whose worker asks a question midway** (a worker turn or a coding run) | The filer hears it as one message, sent by a sender stored on the running flow's message entry | The same message, sent by Workforce's fill on `orchestration.midwayQuestionAsked`. Nothing the filer sees changes |
| **adds hook fills from a plugin's `hooks/` folder (FIX-3166)** | One carrier, `SESSION_HOOK_FILLS` | Still one carrier. Nothing new rides beside it |

Deleting a conversation through the engine still deletes its board and the tasks on it, so a task
that fails after that is still not reported (FIX-3145, unchanged).

## The goal, and how we'll know it's met

**No file of the conversation board imports the Error Reporter. Workforce's failure report and
its midway-question message reach the board's two delivery moments as ordinary hook fills on
the one session carrier, and a failure no conversation hears is reported once. That report
is best effort, as today: one the Error Reporter does not take is logged and lost ([D2](DECISIONS.md#d2)).**

| Is it the right goal? | |
|---|---|
| **The real need** | The issue: "no import under `packages/workforce/src/conversation-board/` resolves into `error-reporter/`, and the FIX-3130 / FIX-3136 debt lines are removed." Jake, Dec 10: carry the reporter through `SESSION_HOOK_FILLS`, no per-installation ledger, keep that carrier the only one; move the midway teller onto `orchestration.midwayQuestionAsked`; add the filer-gone, board-remains failure test |
| **Smaller, and rejected** | Move the import into a helper file the board still calls, or hand the board a reporter function on session config. The import count reads zero while the board still decides reporting, or a second carrier appears beside `SESSION_HOOK_FILLS` |
| **Bigger, and not this issue's** | The Error Reporter as its own kit (FIX-3118, on hold). Opening the two new points to apps through `workforce.slots.hooks` |
| **Not done if** | A file under `conversation-board/` reaches `error-reporter/` by any path · a carrier other than `SESSION_HOOK_FILLS` brings a fill · a coding run's question stops reaching its filer · an undeliverable failure is reported twice, or not at all while its board remains and the Error Reporter takes the report · a deleted conversation's task gets reported · the FIX-3130, FIX-3136 or `hooks.md` lines still say "until the ledger is built per installation" |

```mermaid
flowchart LR
  T["a task that fails for good"] --> G["filer record gone · board kept"]
  T --> A["notice aged out"]
  G --> R["the Error Reporter store"]
  A --> R
  R -->|"one report each · from conversation-board-undeliverable"| P["PASS"]
  Q["a worker and a coding run ask midway"] -->|"one received message each"| P
  C["control · Workforce's two fills left out"] -.-> F["must FAIL · zero reports · no message"]
```

The check reads the reporter's store and the filer's received items, never whether a fill ran.

| How we verify | |
|---|---|
| **Goal check** | `goals/shift-manager/every-stop-is-one-inbox-item/` (j1) and `goals/shift-manager/workers-talk-together/` (scene ed) · real model · run by the implementer at completion · verdict in the implementation PR. The undeliverable legs run deterministically in Workforce's suite, beside `filer-gone-report.test.ts`. The import leg is FIX-3135's test "the conversation board's imports", which `goals/closure-hooks/` b:no-board-import already runs |
| **Signal** | **import:** the list of `conversation-board/*.ts` imports into `error-reporter/` or `subscriptions/` is empty. **gone:** the filer's record deleted at store level, board kept, a task fails for good: the reporter holds exactly one report, `from` `conversation-board-undeliverable`, with the board's session. **aged:** the same failure's notice aged out in the filer's own pass: exactly one report. **deleted:** the engine's DELETE, then the failure: zero (unchanged). **asked:** `j1:filer-hears`, `j1b:coder-heard`, `e:filer-hears` pass |
| **Input** | The board harness host with the real Workforce installation. Another valid input: a failure on attempt 2 of 2, which must report once too |
| **Anti-game** | Assert on the reporter's store and the received items, never on a spy of the fill. The import check follows every relative import, not one path string |
| **Control that must fail** | Workforce's own fills without the two new ones: **gone** and **aged** report zero. `GOAL_CONTROL=no-question-message`, re-pointed at the fill: `j1:filer-hears`, `j1b:coder-heard` and `e:filer-hears` fail. Today's `main` fails **import** and **aged** |

## What changes

![Today the conversation board's delivery imports the Error Reporter's report and reads a midway-question sender off the running flow's message entry. After, the ledger carries two hook points that orchestration raises, and Workforce's fills reach them on the session carrier with its other fills](figures/what-changes.svg)

Left, the board reaches into two Workforce neighbours. Right, it reaches into none, and both
moments arrive on the carrier that already brings `taskSettled`'s fills.

No code a flow author writes changes. Workforce's own fill list grows by two:

```diff
  // packages/workforce/src/workers/own-fills.ts
    { hook: WORKFORCE_HOOK_POINTS.taskSettled, block: reportTaskFailureFill },
    { hook: WORKFORCE_HOOK_POINTS.taskSettled, block: endTaskSubscriptionsFill },
+   { hook: taskUndeliverableHook, block: reportUndeliverableFill },
+   { hook: midwayQuestionAskedHook, block: midwayQuestionFill(installation) },
```

A ledger author who declared `delivery.onMidwayQuestion` loses that field (a changeset says so).

**Docs:** no user-docs impact: both points are internal, and the kit's hooks slot does not change.
Contributor docs change in the implementation PR: `docs/architecture/hooks.md` (the points table
and the undeliverable paragraph), the task-board facts sheet's `onMidwayQuestion` line, and a
glossary exemption for `midwayQuestionAsked` under the ask rules.

## How it gets there

```mermaid
flowchart LR
  L["the ledger · carries two hook blocks"] -->|"found by the flow's walk"| W["every flow that declares it"]
  S["installation.session · SESSION_HOOK_FILLS"] -->|"Workforce's fills"| W
  E["an ending's write · filer gone"] -->|"raise taskUndeliverable"| W
  P["the filer's pass · notice too old"] -->|"raise taskUndeliverable"| W
  K["askMidway · after the question is written"] -->|"raise midwayQuestionAsked"| W
  W --> R["report · message"]
```

Orchestration raises both points where it runs today's callbacks, with the board it read the row
from. The fills are Workforce's, on the carrier every worker flow already spreads.

## What stays as it is

- The ledger stays one shared module-level definition. No installation state enters it.
- `SESSION_HOOK_FILLS` stays the one carrier; `installation.session()` stays its one writer.
- The board's `onUndeliverable` keeps its line to the conversation ("couldn't be told it …").
- `orchestration.taskSettled`, its two placements and its retry-on-throw contract.
- The kit's `hooks` slot keys, and the attach count (`goals/closure-hooks/count.mts`) at 8.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to tell an installation's code about a board moment from orchestration's delivery: `hook` (`orchestration.taskSettled`, filled on `SESSION_HOOK_FILLS`), `task-notice`'s `DeclaredDelivery.onUndeliverable` and `.onMidwayQuestion`, and `worker-messages`' sender on the message entry's mark (`midwayQuestionTellerOf`). Searched `onUndeliverable`, `onMidwayQuestion`, `tellMidway`, `Teller`, `SESSION_HOOK_FILLS`, `kitFillsOf`, `defineHook(` across `packages/` | **Replaces** the midway callback and the mark's sender with the closest entry, `hook`. Four ways become three, then two once FIX-3118 moves the line |
| `hook` · `SESSION_HOOK_FILLS`, `kitFillsOf`, `installation.session()` | **Builds on:** the two fills ride it, beside `taskSettled`'s |
| `hook` · the flow walk (`walkBlockGraph`, `resolveHookFills`); a hook block nothing places gets kit fills only | **Extends:** the walk also finds the hook blocks a task collection carries ([D1](DECISIONS.md#d1)) |
| `error-reporter` · `reportTaskFailure`, `sendTaskReport` | **Builds on:** the undeliverable fill reports through them, with its own `from` |
| `worker-messages` · `sendQuestionToFiler` | **Builds on:** the midway fill sends through it, as the mark's sender does today |
| FIX-3130 epic, [the debt's *Leaves* row](../../epics/FIX-3130/SPEC.md#whats-already-here-and-the-debt) and [Decided in review: owner, Dec 7, option 2](../../epics/FIX-3130/DECISIONS.md#decided-in-review-recorded-so-no-child-reopens-them) | **Amends** the "known debt until the ledger is built per installation" lines: paid here, by the carrier route Jake chose on Dec 10, which replaces Dec 7's per-installation ledger |
| FIX-3130, the same section: *No raise outside a declaring block* | **Amends in part:** a hook block the ledger carries is raised by whichever block writes the ending. ER-2's source order is not widened: these points take kit fills only ([D1](DECISIONS.md#d1)) |
| [FIX-3136 `SPEC.md` signal b](../FIX-3136/SPEC.md#the-goal-and-how-well-know-its-met) | **Amends** "exactly one resolves into `error-reporter/`" to none |
| FIX-3145 (DELETE removes the board first) | **Keeps:** a deleted conversation's failure is not reported |
| PR #6484, closed unmerged on Dec 15 | **Not approved direction.** Its findings are used; where this spec differs is in [DECISIONS.md](DECISIONS.md#considered-and-dropped) |

| Adds | Existing piece considered | Why that doesn't fit, or how this is composed from it |
|---|---|---|
| The walk finds hook blocks a task collection carries, and one core helper runs such a block as a traced child of the calling block | `hook` · a hook block placed as a child of the block that raises it | An ending is written from any block that holds the ledger: claim gate, result recorder, a cancel tool, the pass. Only the ledger is common to them all ([D1](DECISIONS.md#d1)) |
| `orchestration.taskUndeliverable` | `hook` · `orchestration.taskSettled` | Its fills throw to keep a notice owed and resent; an undeliverable notice is settled and never resent ([D2](DECISIONS.md#d2)) |
| `orchestration.midwayQuestionAsked` | `task-notice` · `onMidwayQuestion` | Replaces it: the owner named the point (Dec 10) |
| Workforce's two fills | `error-reporter` · `reportTaskFailureFill`; `worker-messages` · the mark's sender | Composed from `reportTaskFailure` and `sendQuestionToFiler`; the sender's body moves, unchanged |

| The debt | |
|---|---|
| **Removes** | The board's import of the Error Reporter (and of the message mark). `DeclaredDelivery.onMidwayQuestion`, `DeliveryHooks.tellMidwayQuestions`, the collection's `tellMidwayQuestions`, the mark's `tellMidwayQuestion`, `MidwayQuestionTeller`, `midwayQuestionTellerOf`. The board's guess at its own session from birth state on an undeliverable notice |
| **Adds** | One placement rule in core: a task collection's hook blocks are found by the walk. Permanent by design, as the convergence point for every writer. Two internal points, permanent by design |
| **Leaves** | The board's `onUndeliverable` line beside the undeliverable point: one moment, a callback and a point. The callback is the board's own text to its conversation; FIX-3118 moves the report's last owner into its kit |

**Net: down.** Two one-off attach paths and the board's last cross-feature import go; one core
placement rule and two points come in, on the carrier the epic already had.

## Need your sign-off

**[The goal](#the-goal-and-how-well-know-its-met), with the aged-out report in it.** If wrong: the
import goes, and failures whose notice ages out stay unreported, as today. A report the Error
Reporter does not take is still lost, as today ([D2](DECISIONS.md#d2)).

**[The debt](#whats-already-here-and-the-debt): down.** Two callbacks and the import out; one walk
rule and two points in. If wrong: a placement rule only task collections use.

1. **[The ledger carries its two points, and the flow's walk finds them](DECISIONS.md#d1)** ·
   the one to weigh. If wrong: a later writer of endings has to know to place a point.
2. **[A failure no conversation hears gets its own point, not `taskSettled` again](DECISIONS.md#d2).**
   If wrong: one more point name that a later `taskSettled` change could have covered.

**Open: none.**

Feature (debt pay-off) · `core` (walk), `orchestration` (two points, two removals), `workforce`
(two fills, board), `harness-manager` (no code; its run's question rides the same fill) · small
· follows epic [FIX-3130](https://linear.app/fixpoint-labs/issue/FIX-3130)
