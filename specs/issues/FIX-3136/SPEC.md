# FIX-3136 · Closure: hooks replace the one-off attach points, proven in three apps

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **signs off epic FIX-3130 at wrap** | Would read three children's goal verdicts, each on its own commit, and an attach count taken from the specs | Reads one verdict per leg on one `main` commit, each control seen failing first, and the count re-derived from the source tree: 14 on the pinned base, 8 after |
| **ships memory in Teammates, the devteam or Kitchen Sink** | Is leg a's user | Gets proof, in all three apps, that a fact told in one session is recalled in the next with memory only listed in `uses`, and is not with `capture: false` |
| **maintains Workforce's conversation board** | Is leg b's user | Gets proof that a failed task still reaches the Error Reporter once, from every way an ending is taken, with the board importing no subscriptions, and the reporter only in its `onUndeliverable` in `delivery.ts` (paid by FIX-3143: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries, and the board imports no reporter) |
| **runs the devteam EM** | Is leg c's user | Gets proof that a user's line to the EM is a marked turn: the task it files carries the links the user typed, and an ending owed when the line arrives is taken in that turn |
| **owns a child issue** | Finds a gap between children after the wrap, if anyone does | Gets a bug under the epic naming the leg, the control and the commit; the epic doesn't wrap until it is fixed |

The closure builds no feature. It is the epic's goal check, written while the children build and
run once they have all merged.

## The goal, and how we'll know it's met

**On one `main` commit after every child merges, the three hand-wired jobs work as fills in the
apps that had them (memory recalled, a failure reported, a user's turn to the EM marked), each
one stops when its fill is removed, and the attach mechanisms counted from the code are 8, not 14.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's goal and its legs ([FIX-3130](../../epics/FIX-3130/SPEC.md#the-goal-and-how-well-know-its-met)), the count, every child's goal re-run, and a sweep of the [coordination seams](../../epics/FIX-3130/DECISIONS.md#coordination-seams) |
| **Smaller, and rejected** | "Every child's goal passes." FIX-3134's capability fills and FIX-3135's kit fills meet only in the fill resolver's order and on `agent-worker-flow.ts`, so only one commit with both shows they compose. "Count from the specs" is rejected too: a row a spec calls deleted can still be in the code |
| **Bigger, and not this issue's** | Fixing what it finds: each finding is a bug under the epic ([decided](DECISIONS.md#decided-not-asked)) |
| **Not done if** | A leg ran on another commit · a control was never seen to FAIL · a leg passed on the pinned base · the count was read from a spec, or came to 8 by another pattern than rows 1–7 out, 8–14 in, hooks in · a deleted option still builds · an app wires capture beside the capability · the board imports subscriptions, or the reporter anywhere but its `onUndeliverable` in `delivery.ts` · a recall came from the session's own history · a child's goal was not re-run · a finding is open |

```mermaid
flowchart LR
  M["one main commit · every child merged"] --> N["count · from the source tree"]
  M --> A["leg a · FIX-3134's goal, re-run"]
  M --> B["leg b · a task fails on a board"]
  M --> C["leg c · a user's line to the devteam EM"]
  N -->|"rows 1–7 out, 8–14 in, hooks in = 8"| P["PASS · children re-run · seams swept"]
  A -->|"recalled · memory only in uses"| P
  B -->|"one report · no board import but onUndeliverable's"| P
  C -->|"links stamped · owed ending taken"| P
  K["controls · the pinned base · each fill removed"] -.->|"each must FAIL first"| M
```

Every leg has a structural half the pinned base fails and a behavioural half its control fails, so
a PASS means the hook carried the job, not the old wiring.

| How we verify | |
|---|---|
| **Goal check** | `goals/closure-hooks/`, on the goal DSL · `GOAL_LEG=count\|a\|b\|c`, all by default · leg a is FIX-3134's goal (`goals/memory/capture-rides-the-capability/`), re-run · legs b and c on the devteam (`packages/shift-manager/teams/devteam`), served by `fsdev serve` through `goals/lib`'s `server` helpers, since a one-shot `fsdev run` exits before the board's notice entry runs; Teammates (`labs/teammates`) and Kitchen Sink (`apps/kitchen-sink`) run in leg a · real model · run by the closure worker on the commit after the last child merges · verdict in the closure PR |
| **Signal** | **count:** [`poc/attach-count/count.mjs`](poc/attach-count/count.mjs), ported to `count.mts`. `goals/closure-hooks/count.mts` is the canonical count; the POC is historical, and its row-10 probe is weaker: each of the fourteen inventory rows and hooks is present only if its declaration is in the source tree; `--expect after` passes only on rows 1–7 absent, 8–14 present, `defineHook` exported from core, count 8. Beside it, each deleted option (request `onStarted`/`onCompleted`/`onErrored`/`onFinished`, action `onCompleted`/`onErrored`, block `onCompleted`/`onErrored`, `onToolStarted`/`Completed`/`Errored`, `afterAnswer`, `beforeAnswer`) given to a builder throws an error naming it. **a:** FIX-3134's signals: in each app, a second session recalls the first's code, and a source check finds memory once in each app's `uses` and no `captureFromItems`. **b:** in the devteam, a task told to throw ends errored; the Error Reporter's store holds exactly one report for it, settled live at two sites, the queued notice at the entry and the take in a user's turn. The other three (a refused session, the pass's age-out, the write whose filer is gone, the last two through the board's `onUndeliverable`) are covered by FIX-3135's deterministic tests, which the sweep runs; no import under `packages/workforce/src/conversation-board/` resolves into `subscriptions/`, and none resolves into `error-reporter/` (amended by FIX-3143, which removed the one this leg allowed, `delivery.ts`'s for its `onUndeliverable`: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries). **c:** a user's line to the EM's `respond` action that links a pull request and asks for a coder task files a row whose stamp carries that link (`OPERATOR_LINKS`); a task the EM filed ends while its notice is still owed, the user's next line is sent, and that request's items hold the ending's line and its `getTask` read |
| **Input** | Leg a's, FIX-3134's; a pull-request link with a random number; a task whose coder stub throws a drawn message |
| **Anti-game** | Never a fill's own output or a child's return value. Leg a's recall is a second session, so history can't carry the fact. Leg b reads the reporter's rows and counts them, and reads imports from the source tree: a second import of the reporter under `conversation-board/` fails it. Leg c reads the stored row and the request's items. The count reads declarations, never a spec or a list someone kept |
| **Control that must fail** | `GOAL_COMMIT=9745fb55fb` (main as this spec was written, count 14) must FAIL count's *after-pattern*, a's *listed-once*, b's *no-board-import* and c's *links-stamped*. FIX-3134's `GOAL_CONTROL=no-capture` must FAIL a's *recalled* in each app. Load-time patches (`goals/lib/module-patch`): `GOAL_CONTROL=no-report-fill` (the report fill removed) must FAIL b's *one-report*; `GOAL_CONTROL=no-mark` (Workforce's mark fill removed) must FAIL c's *links-stamped* and *ending-taken*. Count's own plant, a kept row 7, must FAIL it (seen in the [POC](DECISIONS.md#settled)) |

## What else runs on the same commit

1. **Every child's goal check**, re-run: FIX-3133's, FIX-3134's (leg a) and FIX-3135's (legs b
   and c), each from its spec's *how we verify*, each with its own control.
2. **A gap sweep**:
   - Each [coordination seam](../../epics/FIX-3130/DECISIONS.md#coordination-seams) from both
     sides. One point filled from all four sources runs in ER-2's order (block config,
     capabilities in `uses` order, kit fills in install order, the app's last).
     `agent-worker-flow.ts` declares the answer points, and Workforce's `requestStarted` mark
     runs, on one built flow. The one remaining report copy is the board's `onUndeliverable`,
     in `conversation-board/delivery.ts` (paid by FIX-3143: the report is Workforce's fill of `orchestration.taskUndeliverable`, a point the conversation ledger carries, and the board imports no reporter); any other copy is a finding.
     Spend stays the one request-end verdict on `SESSION_REQUEST_END_HOOK`: its hook records
     the request's spend, and fails the request only when the spend collection is missing. A
     routine is seeded after a request with no side table. An intake that doesn't take a
     report keeps the notice owed.
   - The refusals: a second `defineHook` of one name, a fill of an unregistered hook, a fill for a
     hook the block doesn't declare, a capability on a block that doesn't list it
     ([D2](../../epics/FIX-3130/DECISIONS.md#d2)), and selecting at runtime a preset whose `hooks`
     are on (FIX-3134's), each refused by name.
   - The docs: the hooks section in `docs/architecture/` exists and `capabilities.md` and
     `kits.md` link to it, `internal-execution-seams.md` is gone, and each child's changeset
     carries its part of the epic's docs line.
   - Every *not done if* state, here and in the epic, checked absent.

## What changes

```mermaid
flowchart LR
  G["goals/closure-hooks/"] --> R["run.mts · GOAL_LEG · GOAL_CONTROL · GOAL_COMMIT"]
  R --> N["count.mts"]
  R --> L["legs b, c · the devteam"]
  R --> C["rerun.mts · the children's goals · leg a"]
  R --> W["sweep.mts · seams, refusals, docs, not-done-if"]
```

All under `goals/`. No package, app or lab file changes. Controls are load-time patches
(`goals/lib/module-patch`), never written to the checkout.

**Docs:** no documentation impact; the closure is a goal check. The sweep checks each child's
changeset carries its part of the epic's docs line.

## What stays as it is

- Every child's own goal check, which the closure re-runs and doesn't replace.
- The apps and labs, which the closure drives and doesn't change.
- The epic's inventory: the closure counts against it as written and never edits it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The epic's goal check, legs and numbered inventory | **Builds on.** Each leg is written down here; the count reads the inventory's fourteen rows from the code. Leg c gains the operator-links signal, which the pinned base fails (see [Decided, not asked](DECISIONS.md#decided-not-asked)) |
| `goals/lib/` (`runFsdev`, `server`, `module-patch`, `verdict`, `shift-manager`, `kitchen-sink`) | **Builds on.** Drivers, controls and the verdict printer |
| `goals/error-reporter/files-a-reproducible-issue/` | **Builds on** its devteam Lab with the Error Reporter on and its planted throwing harness, for leg b |
| The closure shape of [FIX-2996](../FIX-2996/SPEC.md) and the multi-app runner of `goals/closure-smarter-agents/` | **Builds on**: legs, re-runs, sweep, findings as bugs; one runner per app |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The closure goal | The children's goals | Re-runs them; adds only what crosses children |
| The attach count | Reading the epic's table | Reads the source tree; the table is what it counts against, not what it counts |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | One goal check, kept so it runs after the wrap |
| **Leaves** | Legs a–c need a real model, so CI can run only the count's row probes, the refusals and the source checks. The count's probes are declarations by name, so a mechanism renamed out from under its probe reads as absent. ER-6's "no new single-owner callback" is held by spec review, not by a check |

**Net: flat.**

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the three legs and the count on
one commit, every child re-run, the seams swept. If wrong: the epic wraps with a gap between two children.

**[The debt](#whats-already-here-and-the-debt), flat.** If wrong: a goal nobody runs again.

No decisions to sign: the calls are engineering ones, in [DECISIONS.md](DECISIONS.md).

**Open: none.**

Improvement · `goals/` · medium · epic FIX-3130 · closure
