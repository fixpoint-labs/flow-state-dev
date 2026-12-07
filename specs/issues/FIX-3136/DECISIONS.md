# FIX-3136 · Decisions

[Spec](SPEC.md) · **Decisions**

No call here needs a sign-off. These are recorded so the closure worker doesn't re-derive them.

## The tree

```mermaid
flowchart TD
  I["FIX-3136"] --> A["the count reads declarations in the source tree"]
  A -.->|"rejected · a spec can call a row deleted that the code still has"| X1["the epic's table, ticked off"]
  I --> B["each leg: a structural half and a behavioural half"]
  B -.->|"rejected · today's hand wiring passes it too"| X2["behaviour alone"]
  I --> C["leg c grades the operator-links stamp and the take"]
  C -.->|"rejected · a notice turn already carries it today"| X3["the next reply mentions the ending"]
  I --> D["findings are bugs under the epic"]
```

Solid edges are what the closure does. Dashed edges lost, and the label says why.

## Decided, not asked

- **The count is a declaration probe per row, run on the source tree.** Fourteen probes, one per
  inventory row, and one for hooks (`defineHook` exported from core). The after-check grades the
  pattern (rows 1–7 absent, 8–14 present, hooks present), not only the number, so 8 reached
  another way fails. Re-derived on the base: 14 ([Settled](#settled)).
- **ER-6's totality half is a baseline of callback-shaped fields.** `baseline.json` holds every
  `on…`, `before…` and `after…` field declared on the attach surfaces (core's `types/`,
  `capability/`, `kit/`, `hooks/`; Workforce's `agent-worker-flow.ts` and `kit/`; orchestration's
  `tasks/notice/`) on the base: 33. A field not in it fails the count until someone classifies it
  there by hand, so a child cannot add a single-owner callback quietly. It runs in the closure
  run only, not in CI afterwards.
- **Each leg has a structural half the base fails and a behavioural half its control fails.** On
  the base, memory is recalled and a failure is reported through the hand wiring, so behaviour
  alone would pass there. The structural halves (no `captureFromItems` under the apps; no board
  import of `error-reporter/` or `subscriptions/`; the stamp on the EM's filed row) are what the
  base fails. The fill-removed controls show the hook is what carries the job after.
- **Leg a recalls in a new session.** The same session's history would carry the fact, and the
  check would pass with capture off.
- **Leg c, as the epic defines it, read against the code.** Marking a user's turn changes two
  things the EM can show: the row a marked turn files carries the links the user typed
  (`operatorLinksStamp`, `conversation-board/operator-links.ts:51`), and a marked turn may take
  an owed ending (`takeFinishedTasks`, `take-finished.ts:101`). The epic's wording, "the user's
  next message gets a reply that carries its ending", passes on the base: an ending that lands
  between turns wakes the EM's turn through the board's notice entry, and the next reply sees it
  in history. So the leg grades the stamp, and for the ending, the line and `getTask` read in the
  user's own request. The Linear issue's "offered its rule tools" doesn't apply: the EM lists no
  rules capability (`devteam/host.mts:1054-1062`).
- **The take needs a step the EM didn't have; settled in the spec set.** `takeFinishedTasks`
  runs only through an answer-again step (`agent-worker-flow.ts` `answerAgain`), and the EM's
  `respond` action ran its generator directly (`em.mts:376-381`). A mark alone stamps links but
  takes no ending. FIX-3135 gives the EM's door `finishedTasksAnswerAgain()`, and the mark comes
  from Workforce's `requestStarted` fill, since `respond` is the EM's door. FIX-3135 and the epic
  adopt this leg's two checks.
- **Legs b and c run in the devteam.** It is the app with the Error Reporter installed and the
  only one with the EM. Leg a runs in all three apps.
- **Findings are bugs under the epic**, blocking this issue, never fixed in the closure PR.
- **One commit.** Every check runs on the same `main` commit after the last child merges. The
  base control is `9745fb55fb`, main when this spec was written; the inventory was read at
  `c66a33f0` and counts the same 14 here.
- **CI runs the model-free parts.** The count's row probes, the refusals, the source checks and
  the journey need no model, and the closure PR commits them where CI can run them. The ER-6
  baseline is not among them.
- **The goal DSL's closure gap.** FIX-3132 lists closure goals as not yet on the DSL (the ready
  host answers 401). If `startHost` still lacks that option when this goal is written, the goal
  adds it there, not a hand-rolled start.

## Settled

**The count POC, 2026-12-07, on `9745fb55fb`.** `node specs/issues/FIX-3136/poc/attach-count/count.mjs`:

| Run | Result |
|---|---|
| `--expect before` on the base | PASS, count 14, every row at its declaration, hooks absent, 33 callback fields |
| `--expect after` on the base (the control) | FAIL, exit 1: rows 1–7 present, hooks absent, count 14 |
| `--expect after` on a copy with rows 1–7 deleted and `defineHook` added | PASS, count 8, 25 callback fields |
| the same copy, plus a planted `onAnswered?: BlockDefinition` on the agent options | FAIL, exit 1: ER-6 names `workforce:onAnswered` |
| the same copy, with `setRoutineSeed` exported again | FAIL, exit 1: row 7 present, count 9 |

The first draft read 12 on the base: two probes missed type bodies whose generics carry a
default. Fixed in the probe; the POC is what caught it.

## Analysis

Skipped in this spec-set: `epic-agent` runs `analysis` and `reuse-review` over the whole set.

## How it got here

- **Filed (Dec 7)** with the epic. **Drafted (Dec 7)** in the epic's spec set: the epic's legs,
  the count as a source-tree probe with a POC, and leg c's signal re-read against the EM's code.
- **Spec set (Dec 7)** — the EM's rulings over the set: the flow-author journey dropped, the
  baseline kept to the closure run, leg b across all five settle sites, the action options
  narrowed to two, the mark a `requestStarted` fill, and leg c's take settled.

**Open: none.**
