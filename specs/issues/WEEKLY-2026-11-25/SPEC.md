# WEEKLY-2026-11-25 · A finished task shows its report once

**Spec** · [Decisions](DECISIONS.md)

## Three people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens a finished coding task whose stored answer is a cut or a rewrite of the run's last message** | Sees the report on top, and the same message again in the steps, because the first and last 80 characters do not match | Sees the report on top. That message is not in the steps |
| **opens a finished task whose answer is that message, unchanged** | Sees the report once. The match is what hid the second copy | Sees the report once. Position is what hid the second copy |
| **opens a task that is still waiting on review** | The round's message is already left out of the steps, with no text match | The same |

The run-report decision this week said the last assistant message before a review stop is that round's report, and it is left out of the steps when the popup already shows it on top. The feed that shipped beside that decision still decides "is this the answer?" by matching text. A repeat can be hidden only when the text matches, which is the test that decision said must not pass.

## The goal, and how we'll know it's met

**A person opening a finished coding task sees the run's report once, and the message it was read from is not also in the steps, even when the stored answer is not that message's text.**

| Is it the right goal? | |
|---|---|
| **The real need** | The report shows once. [FIX-3019](../FIX-3019/DECISIONS.md) rejected a prefix match for that, because a match misses a cut answer and a run whose last message is not the stored answer |
| **Smaller, and rejected** | "Delete the helper and keep dropping the message only when the text matches." The case this week got wrong still shows the message twice |
| **Bigger, and not this issue's** | Retitling untitled tasks, lineage beside named reach, and the closure checks of the week's epics. Each already has an owner. See the report |
| **Not done if** | The message is hidden only when its text matches the answer · the steps lose the message because the whole feed was removed · the check grades the result card and never the steps |

```mermaid
flowchart LR
  I["finished task · answer is not the message text"] --> P["popup · result on top"]
  P --> S["steps"]
  S -->|"report message absent"| OK["PASS"]
  C["control · hide only on a text match"] -.-> P
  S -.->|"under the control"| F["must FAIL · message still in the steps"]
```

The check reads the steps, not the result card. The dashed path is today's match, and it must fail.

| How we verify | |
|---|---|
| **Goal check** | Extend `goals/teammates-lab/a-run-report-shows-once/`. No model. The implementer runs it at completion. Verdict in the implementation PR |
| **Signal** | **once:** with the result on top, the last assistant message of the latest round is not in the steps, and the result still shows the answer. **matched:** the same when the answer equals that message. **waiting:** a review still waiting drops that message, as today |
| **Input** | A stored answer that shares neither the first nor the last 80 characters with the message, and a second fixture where they are equal. A third message, or a cut in the middle, must pass too |
| **Anti-game** | Don't assert that a match function returned false. A green assertion there passes while the steps still draw the message |
| **Control that must fail** | `GOAL_CONTROL=text-match` keeps today's match and must FAIL **once**. Today's `main` must FAIL **once**. The PR shows that FAIL before the PASS |

## What changes

![Two task popups. Today the result is on top and the report message stays in the steps when the text does not match. After, that message is not in the steps.](figures/feed.svg)

Same popup. The left stack is today: the message stays because the text does not match. The right stack leaves it out because it is the round's last message.

The feed drops that message by the round rule [FIX-3019](../FIX-3019/DECISIONS.md) already states: the last assistant message before the stop is the report, and it is left out when the result or the review is on top. Nothing new is drawn.

**Docs:** no documentation impact. This restores a decision that already shipped. No page describes the text match.

## What stays as it is

- The result on top, the review on top, and earlier rounds as one line each.
- `reviewRounds` as the split between rounds. The feed keeps calling it.
- A task whose last item is not an assistant message. There is no report message to drop.
- Every other finding in the week's review. They are named in the report and are not this change.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **Whatever hides a repeated report** — searched `echoes`, `withoutEchoed`, `ECHO_WINDOW` across `labs/` and `packages/`. One function, `echoes`, in the Teammates task feed. `withoutEchoedAnswer` is already gone | **Removes** the match. The drop stays, keyed by the round |
| [FIX-3019](../FIX-3019/DECISIONS.md) → the last assistant message before the stop is the report; a prefix match was considered and dropped | **Kept.** This change is that decision, at the one call site that did not follow it |
| `reviewRounds` (`harness-manager`, mechanism `harness-manager`) | **Builds on.** The feed already splits rounds there |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| None. Searched for a second report reader (`wholeReport`, `answerBlocks`, `reviewPromptParts`): none remain | `runReport` · `reviewRounds` | The feed already has both. The match is not a reader |

| The debt | |
|---|---|
| **Removes** | The text match, and the rule that a differing answer keeps the message in the steps |
| **Adds** | Nothing |
| **Leaves** | The week's other candidates, with their owners, in [the report](assets/weekly-review.md). An untitled task's notice in the refused-session path still uses the raw title or the whole brief; that is one line, and it is not this issue |

**Net: down.** One match goes. No new surface.

## Sign off

**The goal, at that size.** If wrong: we delete a match the screen still needs, and a finished task hides a message that was never the report.

**The debt: net down.** The match goes. Nothing is added. If wrong: the steps and the result can disagree, and we put the match back.

**Open: none.**

## The facts line

Improvement · `labs/teammates` · small · no epic. The full week is [the report](assets/weekly-review.md).
